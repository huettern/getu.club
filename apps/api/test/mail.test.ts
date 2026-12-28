import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { buildApp } from "../src/app.js";
import { assertMailGuard, processOutbox, purgeMail, queueMail, setTransport, smtpTransport, wrapHtml } from "../src/mail.js";
import { as, setup, keepData } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
let on: ReturnType<typeof buildApp>; // the same database with mail switched on
let cfg: typeof s.cfg;
const sent: any[] = [];
let fail = false;
beforeAll(async () => {
  s = await setup();
  cfg = { ...s.cfg, mailEnabled: true, smtpHost: "mailpit" };
  on = buildApp(s.db, cfg);
  await on.ready();
});
beforeEach(keepData(() => s.db));
// The transport and what it saw live outside the database.
beforeEach(() => {
  sent.length = 0;
  fail = false;
  setTransport({ sendMail: async (m) => { if (fail) throw new Error("connect ECONNREFUSED"); sent.push(m); } });
});
afterAll(async () => {
  setTransport(null);
  await on.close();
  await s.close();
});
const mail = (subject = "Hallo", text = "Link: https://getu.example/einladung/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg Ende") =>
  ({ kind: "invite", to: "x@getu.test", replyTo: "r@getu.test", subject, text, html: `<a href="${text.split(" ")[1]}">Link</a>` });
const row = async (id: number) => (await s.db.query("SELECT * FROM mail_outbox WHERE id = $1", [id])).rows[0];
const due = (id: number) => s.db.query("UPDATE mail_outbox SET next_at = now() - interval '1 second' WHERE id = $1", [id]);
const get = async (u: string, path: string) => (await as(on, u).then((r) => r("GET", path)));

describe("outbox", () => {
  it("with mail off, queueMail stores nothing and the status says off", async () => {
    setTransport(null);
    expect(await queueMail(s.db, mail())).toBe(false);
    expect((await s.db.query("SELECT count(*)::int AS n FROM mail_outbox")).rows[0].n).toBe(0);
    const r = await (await as(s.app, "lea"))("GET", "/system/mail");
    expect(r.json()).toMatchObject({ state: "off", host: null, sentToday: 0, dailyLimit: 300, lastError: null });
  });

  it("sends a pending mail and keeps a redacted body without the link", async () => {
    expect(await queueMail(s.db, mail())).toBe(true);
    const id = (await s.db.query("SELECT max(id)::int AS id FROM mail_outbox")).rows[0].id;
    expect((await row(id)).status).toBe("pending");
    await processOutbox(s.db, cfg);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: '"GeTu.club" <noreply@getu.test>', to: "x@getu.test", replyTo: "r@getu.test", subject: "Hallo" });
    expect(sent[0].text).toContain("/einladung/AbCd"); // the real mail had the link
    expect(sent[0].attachments).toBeUndefined(); // a body without the header image, such as one queued with its old URL, goes out as stored
    const r = await row(id);
    expect(r).toMatchObject({ status: "sent", last_error: null });
    expect(r.sent_at).toBeInstanceOf(Date);
    expect(r.text_body + r.html_body).not.toContain("AbCdEfGh");
    expect(r.text_body).toBe("Link: [Link entfernt] Ende");
    expect((await get("lea", "/system/mail")).json()).toMatchObject({ state: "ready", host: "mailpit", from: "GeTu <noreply@getu.test>", sentToday: 1, lastError: null });
  });

  it("retries a failing mail three times, then fails it with an audit row and no link in it", async () => {
    fail = true;
    await queueMail(s.db, mail("Kaputt"));
    const id = (await s.db.query("SELECT max(id)::int AS id FROM mail_outbox")).rows[0].id;
    await processOutbox(s.db, cfg);
    let r = await row(id);
    expect(r).toMatchObject({ status: "pending", attempts: 1, last_error: "connect ECONNREFUSED" });
    expect(Math.round((r.next_at - Date.now()) / 60_000)).toBe(1);
    const status = (await get("lea", "/system/mail")).json();
    expect(status.state).toBe("error");
    expect(status.lastError).toMatchObject({ text: "connect ECONNREFUSED" });
    expect(Date.parse(status.lastError.at)).toBeGreaterThan(Date.now() - 60_000);

    await processOutbox(s.db, cfg); // not due yet: nothing happens
    expect((await row(id)).attempts).toBe(1);
    for (const [attempts, minutes] of [[2, 5], [3, 30]]) {
      await due(id);
      await processOutbox(s.db, cfg);
      r = await row(id);
      expect(r).toMatchObject({ status: "pending", attempts });
      expect(Math.round((r.next_at - Date.now()) / 60_000)).toBe(minutes);
    }
    await due(id);
    await processOutbox(s.db, cfg);
    expect(await row(id)).toMatchObject({ status: "failed", attempts: 4 });
    expect(JSON.stringify((await s.db.query("SELECT text_body, html_body FROM mail_outbox WHERE id = $1", [id])).rows)).not.toContain("AbCdEfGh"); // no usable link in a mail that will not be retried
    const a = (await s.db.query("SELECT area, action, detail FROM audit_log WHERE area = 'mail'")).rows;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ action: "mail.failed", detail: { by: "system", attempts: 4, kind: expect.any(String) } });
    expect(JSON.stringify(a[0])).not.toMatch(/einladung|AbCdEfGh|Kaputt/);
    const log = (await as(on, "lea").then((f) => f("GET", "/audit?area=mail"))).json();
    expect(log.items).toHaveLength(1);
  });

  it("recovers: the next mail goes out and the state is ready again", async () => {
    fail = true;
    await queueMail(s.db, mail("Kaputt"));
    await processOutbox(s.db, cfg);
    expect((await get("lea", "/system/mail")).json().state).toBe("error");
    fail = false;
    await queueMail(s.db, mail("Wieder da"));
    await processOutbox(s.db, cfg);
    expect(sent.map((m) => m.subject)).toEqual(["Wieder da"]);
    expect((await get("lea", "/system/mail")).json()).toMatchObject({ state: "ready", sentToday: 1 });
  });
});

describe("test mail", () => {
  it("queues a mail to the admin's verified address", async () => {
    const lea = await as(on, "lea");
    expect((await lea("POST", "/system/mail/test")).statusCode).toBe(202);
    await processOutbox(s.db, cfg);
    expect(sent.at(-1)).toMatchObject({ to: "lea@getu.test", subject: "Test-E-Mail von GeTu.club" });
  });

  it("is 400 without a verified e-mail and when mail is off", async () => {
    const lea = await as(on, "lea"); // the e-mail is the only login, so the session is made while it is verified
    await s.db.query("UPDATE account SET email_verified_at = NULL WHERE username = 'lea'");
    expect((await lea("POST", "/system/mail/test")).json().code).toBe("validation");
    await s.db.query("UPDATE account SET email_verified_at = now() WHERE username = 'lea'");
    expect((await (await as(s.app, "lea"))("POST", "/system/mail/test")).statusCode).toBe(400);
  });

  it("both endpoints are admin only", async () => {
    const marco = await as(on, "marco");
    expect((await marco("GET", "/system/mail")).statusCode).toBe(403);
    expect((await marco("POST", "/system/mail/test")).statusCode).toBe(403);
  });
});

describe("SMTP transport", () => {
  it("sends the header image inside the mail and tells Mailjet to track neither opens nor clicks", async () => {
    let received = "";
    const sockets: Socket[] = [];
    const server = createServer((socket) => {
      sockets.push(socket);
      let data = false;
      socket.write("220 test\r\n");
      socket.on("data", (chunk) => {
        const line = String(chunk);
        if (data) {
          received += line;
          if (!received.endsWith("\r\n.\r\n")) return;
          data = false;
          socket.write("250 ok\r\n");
        } else if (line.startsWith("DATA")) {
          data = true;
          socket.write("354 go\r\n");
        } else socket.write(line.startsWith("QUIT") ? "221 bye\r\n" : "250 ok\r\n");
      });
    }).listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      await s.db.query("DELETE FROM mail_outbox");
      setTransport(smtpTransport({ ...cfg, smtpHost: "127.0.0.1", smtpPort: (server.address() as AddressInfo).port, smtpUser: "" }));
      await queueMail(s.db, { kind: "test", to: "x@getu.test", subject: "s", text: "t", html: wrapHtml("<p>t</p>") });
      await processOutbox(s.db, cfg);
    } finally {
      setTransport(null);
      for (const socket of sockets) socket.destroy();
      server.close();
    }
    // Header names ignore case (RFC 5322), and nodemailer writes "Trackopen".
    expect(received).toMatch(/^X-Mailjet-TrackOpen: 0\r$/im);
    expect(received).toMatch(/^X-Mailjet-TrackClick: 0\r$/im);
    expect(received).toMatch(/^Content-Type: multipart\/related;/im);
    const image = received.split(/^--\S+\r$/m).find((p) => /^Content-ID: <email-header>\r$/im.test(p));
    expect(image).toMatch(/^Content-Type: image\/png/im);
    expect(image).toMatch(/^Content-Disposition: inline/im);
    const body = received.replace(/=\r\n/g, "").replace(/=3D/g, "=");
    expect(body).toContain('<img src="cid:email-header" width="600" height="120" alt="GeTu.club">');
    expect(body).not.toMatch(/<img[^>]+src="https?:/);
  });
});

describe("without a club", () => {
  it("sends the test mail at once for a platform admin without a club, and 502 when it is refused", async () => {
    await s.db.query("UPDATE account SET platform_admin = true WHERE username = 'lea'");
    const lea = await as(on, "lea");
    await s.db.query("UPDATE login_session SET club_id = NULL");
    expect((await lea("POST", "/system/mail/test")).statusCode).toBe(202);
    expect(sent.at(-1)).toMatchObject({ to: "lea@getu.test", subject: "Test-E-Mail von GeTu.club", attachments: [{ cid: "email-header" }] });
    fail = true;
    expect((await lea("POST", "/system/mail/test")).json().code).toBe("mail_failed");
    fail = false;
  });

  it("goes on with the other mails when one club's run fails", async () => {
    await queueMail(s.db, mail("kaputt"));
    await s.db.query("INSERT INTO mail_outbox (club_id, kind, to_addr, subject, text_body, html_body) VALUES (NULL, 'invite', 'x@getu.test', 'ohne Verein', 't', 'h')");
    await s.db.query("CREATE FUNCTION boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$");
    await s.db.query("CREATE TRIGGER boom BEFORE UPDATE ON mail_outbox FOR EACH ROW WHEN (OLD.subject = 'kaputt') EXECUTE FUNCTION boom()");
    await processOutbox(s.appDb, cfg);
    expect(sent.at(-1)).toMatchObject({ subject: "ohne Verein" });
  });
});

describe("startup guard", () => {
  it("dev and test refuse an external SMTP host; mailpit, localhost and a disabled mail pass", () => {
    for (const appEnv of ["dev", "test"]) {
      expect(() => assertMailGuard({ appEnv, mailEnabled: true, smtpHost: "smtp-relay.brevo.com" })).toThrow(/Refusing to start/);
      for (const smtpHost of ["mailpit", "localhost", "127.0.0.1"]) expect(() => assertMailGuard({ appEnv, mailEnabled: true, smtpHost })).not.toThrow();
      expect(() => assertMailGuard({ appEnv, mailEnabled: false, smtpHost: "smtp-relay.brevo.com" })).not.toThrow();
    }
    expect(() => assertMailGuard({ appEnv: "prod", mailEnabled: true, smtpHost: "smtp-relay.brevo.com" })).not.toThrow();
  });

  it("deletes a sent and a failed mail 7 days after the last attempt, never a pending one", async () => {
    await s.db.query("DELETE FROM mail_outbox");
    const at = new Date("2026-11-14T12:00:00Z");
    const put = (status: string, age: string) => s.db.query("INSERT INTO mail_outbox (kind, to_addr, subject, text_body, html_body, status, last_attempt_at) VALUES ($1, 'x@getu.test', 's', 't', 'h', $2, $3::timestamptz - $4::interval)", [`${status} ${age}`, status, at, age]);
    for (const status of ["sent", "failed", "pending"]) for (const age of ["6 days", "8 days"]) await put(status, age);
    await purgeMail(s.db, at);
    expect((await s.db.query("SELECT kind FROM mail_outbox ORDER BY kind")).rows.map((r) => r.kind)).toEqual(["failed 6 days", "pending 6 days", "pending 8 days", "sent 6 days"]);
  });
});
