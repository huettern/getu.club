import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootstrap } from "../src/bootstrap-cli.js";
import { prepareDatabase } from "../src/db.js";
import { setup } from "./helpers.js";

let s: Awaited<ReturnType<typeof setup>>;
// An empty database for each test: bootstrap only runs on one without people.
beforeEach(async () => (s = await setup({ seed: false })));
afterEach(() => s.close());
const count = async (t: string) => (await s.db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;

describe("bootstrap", () => {
  it("unknown name: error, nothing written", async () => {
    await expect(bootstrap(s.db, "Niemand", "x@getu.test")).rejects.toThrow(/Unknown name/);
    expect(await count("person")).toBe(0);
    expect(await count("training")).toBe(0);
  });

  it("loads the sheet without logins; the admin's invite works through the API", async () => {
    const token = await bootstrap(s.db, "Lea", "Lea@GeTu.test");
    expect(await count("person")).toBeGreaterThan(10);
    expect(await count("session")).toBeGreaterThan(0);
    expect((await s.db.query("SELECT count(*)::int AS n FROM account WHERE username IS NOT NULL OR password_hash IS NOT NULL")).rows[0].n).toBe(0);
    expect((await s.db.query("SELECT roles FROM person WHERE name = 'Lea'")).rows[0].roles).toEqual(["coach", "head_coach", "club_admin"]);
    expect(await count("invite")).toBe(1);
    expect((await s.db.query("SELECT a.email, a.email_verified_at IS NOT NULL AS v FROM person p JOIN account a ON a.id = p.account_id WHERE p.name = 'Lea'")).rows[0]).toEqual({ email: "lea@getu.test", v: true });

    expect((await s.app.inject({ url: `/api/v1/auth/invites/${token}` })).statusCode).toBe(200);
    const set = await s.app.inject({ method: "POST", url: `/api/v1/auth/invites/${token}`, payload: { password: "ein-langes-passwort-123" } });
    expect(set.statusCode).toBe(200);
    const me = await s.app.inject({ url: "/api/v1/me", cookies: { getu_session: set.cookies[0].value } });
    expect(me.json()).toMatchObject({ roles: expect.arrayContaining(["club_admin"]), platformAdmin: true, club: { slug: "tv-musterdorf", name: "TV Musterdorf", hasLogo: false } });
  });

  it("requires a plausible e-mail", async () => {
    await expect(bootstrap(s.db, "Lea", "kein-mail")).rejects.toThrow(/Invalid e-mail/);
  });

  it("refuses a database that already has people", async () => {
    await bootstrap(s.db, "Lea", "lea@getu.test");
    await expect(bootstrap(s.db, "Lea", "lea@getu.test")).rejects.toThrow(/already has people/);
  });

  it("refuses a database of another environment", async () => {
    await expect(prepareDatabase(s.db, "prod")).rejects.toThrow(/Refusing to run/);
  });
});
