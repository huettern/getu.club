import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setFeedFetch, syncDueFeeds } from "../src/calendarFeeds.js";
import { setNow } from "../src/clock.js";
import { checkUrl, fetchFeed, isPublicAddress, type Get } from "../src/feedFetch.js";
import { FeedError, parseIcs, type FeedErrorCode } from "../src/feedParse.js";
import { as, keepData, makeTraining, NOW, setup } from "./helpers.js";

const ics = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
const ev = (uid: string | null, ...lines: string[]) => ["BEGIN:VEVENT", ...(uid ? [`UID:${uid}`] : []), ...lines, "END:VEVENT"].join("\r\n");
const day = (uid: string, date: string, summary: string, ...more: string[]) => ev(uid, `DTSTART;VALUE=DATE:${date}`, `SUMMARY:${summary}`, ...more);

const TODAY = "2026-11-14"; // the fixed clock of helpers.ts
const days = (text: string) => parseIcs(text, TODAY).events.map((e) => [e.from, e.to, e.label]).sort();
const codeOf = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as FeedError).code; } return null; };

describe("reading a file", () => {
  it("takes whole days with an exclusive end, and one day without an end", () => {
    expect(days(ics(
      ev("a", "DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20261204", "SUMMARY:Lager"),
      ev("b", "DTSTART;VALUE=DATE:20261210", "SUMMARY:  Ein\\nTag "),
      ev("c", "DTSTART;VALUE=DATE:20261211", "DURATION:P2D"),
      day("past", "20261113", "gestern"), day("far", "20290101", "zu weit"), day("now", "20261114", "x".repeat(300)),
    ))).toEqual([["2026-11-14", "2026-11-14", "x".repeat(200)], ["2026-12-01", "2026-12-03", "Lager"], ["2026-12-10", "2026-12-10", "Ein Tag"], ["2026-12-11", "2026-12-12", "Ohne Titel"]]);
  });

  it("counts timed events in Zurich days, whatever their zone", () => {
    const vtz = ["BEGIN:VTIMEZONE", "TZID:W. Europe Standard Time", "BEGIN:STANDARD", "DTSTART:16010101T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT", "END:VTIMEZONE"].join("\r\n");
    expect(days(ics(
      vtz,
      ev("utc", "DTSTART:20261201T233000Z", "DTEND:20261202T003000Z", "SUMMARY:utc"),
      ev("midnight", "DTSTART:20261203T200000", "DTEND:20261204T000000", "SUMMARY:bis Mitternacht"),
      ev("iana", "DTSTART;TZID=America/New_York:20261205T200000", "SUMMARY:New York"),
      ev("own", "DTSTART;TZID=W. Europe Standard Time:20261207T230000", "DURATION:PT2H", "SUMMARY:Outlook"),
    ))).toEqual([["2026-12-02", "2026-12-02", "utc"], ["2026-12-03", "2026-12-03", "bis Mitternacht"], ["2026-12-06", "2026-12-06", "New York"], ["2026-12-07", "2026-12-08", "Outlook"]]);
  });

  it("expands a series with EXDATE, RDATE, changed and cancelled occurrences", () => {
    const at = (d: string) => `;TZID=Europe/Zurich:${d}T180000`;
    const text = ics(
      ev("s", `DTSTART${at("20261102")}`, "RRULE:FREQ=WEEKLY;COUNT=7", `EXDATE${at("20261123")}`, "RDATE;VALUE=DATE-TIME:20270105T170000Z", "SUMMARY:Serie"),
      ev("s", "RECURRENCE-ID:20261130T170000Z", `DTSTART${at("20261201")}`, "SUMMARY:Verschoben"),
      ev("s", `RECURRENCE-ID${at("20261207")}`, `DTSTART${at("20261207")}`, "STATUS:CANCELLED"),
      day("gone", "20261220", "abgesagt", "STATUS:CANCELLED"),
    );
    expect(days(text)).toEqual([["2026-11-16", "2026-11-16", "Serie"], ["2026-12-01", "2026-12-01", "Verschoben"], ["2026-12-14", "2026-12-14", "Serie"], ["2027-01-05", "2027-01-05", "Serie"]]);
    // A moved occurrence keeps the key of its original start.
    expect(parseIcs(text, TODAY).events.find((e) => e.label === "Verschoben")!.key).toBe("s /2026-11-30T17:00:00.000Z");
  });

  it("keeps going past a broken event, and gives every event a stable and unique key", () => {
    const text = ics(
      ev("bad", "DTSTART;VALUE=DATE:nonsense", "SUMMARY:kaputt"), ev("worse", "DTSTART;VALUE=DATE:20261201", "this line has no colon"), ev("none", "SUMMARY:ohne Beginn"),
      ev(null, "DTSTART;VALUE=DATE:20261202", "SUMMARY:ohne UID"), day("twice", "20261203", "eins"), day("twice", "20261204", "zwei"), day("same", "20261205", "gleich"), day("same", "20261205", "gleich"),
    );
    const a = parseIcs(text, TODAY).events;
    expect(a.map((e) => e.label).sort()).toEqual(["eins", "gleich", "ohne UID", "zwei"]);
    expect(new Set(a.map((e) => e.key)).size).toBe(4);
    expect(parseIcs(text, TODAY).events).toEqual(a);
  });

  it("refuses what is no calendar", () => {
    for (const text of ["<html>", "", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT"]) expect(codeOf(() => parseIcs(text, TODAY)), text).toBe("not_ics");
  });

  it("ends a hostile file quickly with too_many", () => {
    const hostile = [
      ics(ev("a", "DTSTART:20270101T000000Z", "RRULE:FREQ=SECONDLY")),
      ics(ev("a", "DTSTART;VALUE=DATE:00010101", "RRULE:FREQ=DAILY")),
      ics(ev("a", "DTSTART:20000101T000000Z", "RRULE:FREQ=SECONDLY")),
      ics(ev("a", "DTSTART;VALUE=DATE:20270101", ...Array(3000).fill("RRULE:FREQ=WEEKLY"))),
      // The recurrence library never returns from this one: only the time limit ends it.
      ics(ev("a", "DTSTART;VALUE=DATE:20270101", "RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30")),
    ];
    for (const text of hostile) expect(codeOf(() => parseIcs(text, TODAY))).toBe("too_many");
  }, 30_000);
});

describe("opening a link", () => {
  it("knows public addresses", () => {
    for (const a of ["1.1.1.1", "93.184.216.34", "2606:4700::1111"]) expect(isPublicAddress(a), a).toBe(true);
    for (const a of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
      "::", "::1", "::ffff:127.0.0.1", "::ffff:1.1.1.1", "64:ff9b::a00:1", "2002:7f00:1::", "2001::1", "2001:db8::1", "fc00::1", "fd12::1", "fe80::1", "fe80::1%eth0", "ff02::1", "localhost"]) expect(isPublicAddress(a), a).toBe(false);
  });

  it("takes https and webcal on port 443 to a public address only", async () => {
    expect(checkUrl(" webcal://example.org/a.ics ").href).toBe("https://example.org/a.ics");
    expect(checkUrl("https://example.org:443/a").port).toBe("");
    for (const u of ["http://example.org/a", "ftp://example.org/a", "file:///etc/passwd", "https://example.org:8443/a", "https://user:pw@example.org/a", "https://127.0.0.1/a", "https://0x7f.1/a", "https://[::1]/a", "https://[::ffff:10.0.0.1]/a", "example.org/a", ""])
      expect(codeOf(() => checkUrl(u)), u).toBe("not_allowed");
    // The name is checked by the lookup of the socket itself.
    await expect(fetchFeed("https://localhost/a.ics")).rejects.toMatchObject({ code: "not_allowed" });
  });

  const answer = (status: number, body: Buffer[] = [], headers: Record<string, string> = {}) => ({ status, headers, body: (async function* () { yield* body; })() });
  const fails = (get: Get) => fetchFeed("https://example.org/a", get).then(() => "ok", (e: FeedError) => e.code);

  it("follows three redirects with the same checks, and limits status, encoding and size", async () => {
    const seen: string[] = [];
    const hops = (n: number): Get => async (url) => { seen.push(url.href); return seen.length <= n ? answer(302, [], { location: `/hop${seen.length}` }) : answer(200, [Buffer.from("ok")]); };
    expect(await fetchFeed("https://example.org/a", hops(3))).toBe("ok");
    expect(seen.at(-1)).toBe("https://example.org/hop3");
    seen.length = 0;
    expect(await fails(hops(4))).toBe("http_status");
    for (const location of ["http://example.org/b", "https://192.168.0.1/b"]) expect(await fails(async () => answer(301, [], { location }))).toBe("not_allowed");
    expect(await fails(async () => answer(404))).toBe("http_status");
    expect(await fails(async () => answer(200, [], { "content-encoding": "gzip" }))).toBe("not_ics");
    expect(await fails(async () => answer(200, Array(6).fill(Buffer.alloc(1024 * 1024))))).toBe("too_large");
    expect(await fails(async () => { throw new Error("ECONNRESET"); })).toBe("unreachable");
  });
});

describe("subscribed calendars", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let source: string | FeedErrorCode = "";
  let fetched = 0;
  const RANGE = "from=2026-11-01&to=2027-12-31";
  const URL_ = "https://example.org/secret-token.ics";
  const first = () => ics(day("a", "20261201", "Sitzung"), day("b", "20261205", "Lager"), day("c", "20261210", "Anlass"));

  beforeAll(async () => {
    s = await setup();
    await s.db.query("DELETE FROM calendar_entry"); // the seeded holidays would mix with the entries under test
    setFeedFetch(async () => { fetched++; if (!source.startsWith("BEGIN")) throw new FeedError(source as FeedErrorCode); return source; });
  });
  beforeEach(keepData(() => s.db));
  beforeEach(() => { source = first(); setNow(NOW); });
  afterAll(async () => { setFeedFetch(null); setNow(NOW); await s.close(); });

  const client = async (who = "lea") => {
    const c = await as(s.app, who, "v2");
    const feed = async (extra: object = {}) => {
      const r = await c("POST", "/calendar/feeds", { name: "Büro", url: URL_, ...extra });
      expect(r.statusCode, r.body).toBe(201);
      return r.json();
    };
    const list = async (q = "") => (await c("GET", `/calendar?${RANGE}${q}`)).json() as any[];
    const entries = async (q = "") => Object.fromEntries((await list(q)).map((e) => [e.label, e]));
    const sync = async (id: string) => (await c("POST", `/calendar/feeds/${id}/sync`)).json();
    return { c, feed, list, entries, sync };
  };
  const shown = async (l: Awaited<ReturnType<typeof client>>, q = "") => (await l.list(q)).map((e) => `${e.from} ${e.to} ${e.label}`);

  it("imports with the feed's defaults, then follows a changed label and date", async () => {
    const l = await client();
    const f = await l.feed({ kind: "facility_closed", noTraining: true });
    expect(f).toMatchObject({ name: "Büro", url: URL_, kind: "facility_closed", noTraining: true, reviewNew: false, entryCount: 3, hiddenCount: 0, changedCount: 0, lastError: null });
    expect(f.lastSyncedAt).toBe(NOW.toISOString());
    const before = (await l.entries()).Sitzung;
    expect(before).toMatchObject({ kind: "facility_closed", noTraining: true, feedId: f.id, feedLabel: "Sitzung", feedFrom: "2026-12-01", feedTo: "2026-12-01", feedGone: false, hidden: false });
    await l.c("PATCH", `/calendar/${before.id}`, { kind: "event", noTraining: false });
    source = ics(day("a", "20261202", "Vorstandssitzung"), day("b", "20261205", "Lager"), day("c", "20261210", "Anlass"));
    await l.sync(f.id);
    // The same entry, with the kind and effect the club gave it.
    expect((await l.entries()).Vorstandssitzung).toMatchObject({ id: before.id, from: "2026-12-02", to: "2026-12-02", kind: "event", noTraining: false });
    const audit = (await s.db.query("SELECT action, detail FROM audit_log WHERE action LIKE 'calendar_feed.%' ORDER BY id")).rows;
    expect(audit).toEqual([{ action: "calendar_feed.create", detail: { feedId: f.id } }, { action: "calendar_feed.sync", detail: { feedId: f.id } }]);
    expect(JSON.stringify((await s.db.query("SELECT detail FROM audit_log")).rows)).not.toContain("secret-token");
  });

  it("keeps what was changed here, each part for itself, and goes back to the original", async () => {
    const l = await client();
    const f = await l.feed();
    const { Sitzung: a, Lager: b } = await l.entries();
    await l.c("PATCH", `/calendar/${a.id}`, { label: "Bei uns" });
    await l.c("PATCH", `/calendar/${b.id}`, { to: "2026-12-07" });
    source = ics(day("a", "20261203", "Sitzung neu"), day("b", "20261206", "Lager neu"), day("c", "20261210", "Anlass"));
    expect(await l.sync(f.id)).toMatchObject({ changedCount: 2 });
    expect(await shown(l)).toEqual(["2026-12-03 2026-12-03 Bei uns", "2026-12-05 2026-12-07 Lager neu", "2026-12-10 2026-12-10 Anlass"]);
    const now = (await l.entries())["Bei uns"];
    await l.c("PATCH", `/calendar/${a.id}`, { label: now.feedLabel, from: now.feedFrom, to: now.feedTo });
    source = ics(day("a", "20261204", "Wieder frei"), day("b", "20261206", "Lager neu"), day("c", "20261210", "Anlass"));
    expect(await l.sync(f.id)).toMatchObject({ changedCount: 1 });
    expect(await shown(l)).toContain("2026-12-04 2026-12-04 Wieder frei");
  });

  it("removes what left the source, keeps and marks what was changed here, and drops the mark when it is back", async () => {
    const l = await client();
    const f = await l.feed();
    const { Sitzung: a } = await l.entries();
    await l.c("PATCH", `/calendar/${a.id}`, { label: "Bei uns" });
    source = ics(day("c", "20261210", "Anlass"));
    await l.sync(f.id);
    expect(Object.keys(await l.entries())).toEqual(["Bei uns", "Anlass"]);
    expect((await l.entries())["Bei uns"].feedGone).toBe(true);
    source = first();
    await l.sync(f.id);
    expect((await l.entries())["Bei uns"]).toMatchObject({ id: a.id, feedGone: false });
    // Gone and changed back to the original: the next sync removes it.
    source = ics(day("c", "20261210", "Anlass"));
    await l.sync(f.id);
    await l.c("PATCH", `/calendar/${a.id}`, { label: "Sitzung" });
    expect((await l.entries()).Sitzung.feedGone).toBe(true);
    await l.sync(f.id);
    expect(Object.keys(await l.entries())).toEqual(["Anlass"]);
  });

  it("hides an entry everywhere and shows it again, while it keeps following", async () => {
    const l = await client();
    const f = await l.feed({ noTraining: true });
    await makeTraining(s.db, "2026-12-01", "18:00", [null]);
    const { Sitzung: a } = await l.entries();
    const coach = await client("marco");
    const planned = async () => (await l.c("GET", "/plan?from=2026-12-01&to=2026-12-01")).json()[0].calendar;
    const skipped = async () => (await l.c("POST", "/plan/preview", { from: "2026-11-30", to: "2026-12-06" })).json().skipped.map((x: any) => x.calendarEntryId);
    const affected = async () => (await l.c("GET", "/calendar/affected")).json().map((x: any) => x.entry.id);
    await s.db.query("INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) SELECT training_id, 2, start_time, end_time, facility_id FROM session WHERE date = '2026-12-01'");
    expect([(await planned()).length, (await skipped()).includes(a.id), (await affected()).includes(a.id)]).toEqual([1, true, true]);
    expect((await l.c("PATCH", `/calendar/${a.id}`, { hidden: true })).json().hidden).toBe(true);
    expect(await planned()).toEqual([]);
    expect([(await skipped()).includes(a.id), (await affected()).includes(a.id)]).toEqual([false, false]);
    expect((await l.entries()).Sitzung).toBeUndefined();
    expect((await coach.entries()).Sitzung).toBeUndefined();
    const v1 = await as(s.app, "lea");
    expect((await v1("GET", `/calendar?${RANGE}&hidden=true`)).json().map((e: any) => e.label)).toEqual(["Lager", "Anlass"]);
    expect((await v1("GET", `/calendar?${RANGE}`)).json()[0]).not.toHaveProperty("feedId");
    expect((await coach.c("GET", `/calendar?${RANGE}&hidden=true`)).statusCode).toBe(403);
    expect((await l.entries("&hidden=true")).Sitzung.hidden).toBe(true);
    source = ics(day("a", "20261201", "Sitzung 2"), day("b", "20261205", "Lager"), day("c", "20261210", "Anlass"));
    expect(await l.sync(f.id)).toMatchObject({ entryCount: 3, hiddenCount: 1 });
    await l.c("PATCH", `/calendar/${a.id}`, { hidden: false });
    expect((await l.entries())["Sitzung 2"]).toMatchObject({ id: a.id, hidden: false });
    const own = (await l.c("POST", "/calendar", { from: "2026-12-20", to: "2026-12-20", label: "Eigenes" })).json();
    expect(own).toMatchObject({ feedId: null, feedLabel: null, hidden: false });
    for (const hidden of [true, false]) expect((await l.c("PATCH", `/calendar/${own.id}`, { hidden })).json().code).toBe("validation");
  });

  it("does not bring a deleted entry back, and starts new ones hidden when they are checked first", async () => {
    const l = await client();
    const f = await l.feed({ reviewNew: true });
    expect(f).toMatchObject({ entryCount: 3, hiddenCount: 3 });
    const { Sitzung: a } = await l.entries("&hidden=true");
    await l.c("PATCH", `/calendar/${a.id}`, { hidden: false });
    expect((await l.c("DELETE", `/calendar/${a.id}`)).statusCode).toBe(204);
    source = ics(day("a", "20261201", "Sitzung"), day("b", "20261205", "Lager"), day("d", "20261215", "Neu"));
    expect(await l.sync(f.id)).toMatchObject({ entryCount: 2, hiddenCount: 2 });
    expect(Object.keys(await l.entries("&hidden=true"))).toEqual(["Lager", "Neu"]);
  });

  it("turns the visible entries into own ones when the feed goes with keep, and removes all with delete", async () => {
    const l = await client();
    const f = await l.feed();
    const { Sitzung: a } = await l.entries();
    await l.c("PATCH", `/calendar/${a.id}`, { hidden: true });
    expect((await l.c("DELETE", `/calendar/feeds/${f.id}`)).statusCode).toBe(400);
    expect((await l.c("DELETE", `/calendar/feeds/${f.id}?entries=keep`)).statusCode).toBe(204);
    expect((await l.list("&hidden=true")).map((e) => [e.label, e.feedId, e.feedLabel, e.hidden])).toEqual([["Lager", null, null, false], ["Anlass", null, null, false]]);
    expect((await l.c("GET", "/calendar/feeds")).json()).toEqual([]);
    const g = await l.feed();
    const b = (await l.list()).find((e) => e.feedId === g.id);
    await l.c("PATCH", `/calendar/${b.id}`, { label: "geändert" });
    await l.c("DELETE", `/calendar/feeds/${g.id}?entries=delete`);
    expect(await l.list("&hidden=true")).toHaveLength(2);
  });

  it("changes nothing when a fetch fails or the file is empty, and stores nothing for a new feed that fails", async () => {
    const l = await client();
    for (const [src, code] of [["unreachable", "feed_unreachable"], ["BEGIN:VCALENDAR\r\nnonsense", "feed_not_ics"]] as const) {
      source = src;
      const r = await l.c("POST", "/calendar/feeds", { name: "x", url: URL_ });
      expect([r.statusCode, r.json().code]).toEqual([400, code]);
    }
    const bad = await l.c("POST", "/calendar/feeds", { name: "x", url: "https://10.0.0.1/a.ics" });
    expect([bad.statusCode, bad.json().code]).toEqual([400, "feed_not_allowed"]);
    expect((await l.c("GET", "/calendar/feeds")).json()).toEqual([]);
    source = first();
    const f = await l.feed();
    const before = await l.list();
    setNow(new Date(NOW.getTime() + 86400_000));
    for (const [src, code] of [["http_status", "http_status"], [ics(), "empty"], [ics(day("p", "20260101", "Längst vorbei")), "empty"]] as const) {
      source = src;
      expect(await l.sync(f.id)).toMatchObject({ lastError: code, lastCheckedAt: new Date(NOW.getTime() + 86400_000).toISOString(), lastSyncedAt: NOW.toISOString() });
      expect(await l.list()).toEqual(before);
      const moved = await l.c("PATCH", `/calendar/feeds/${f.id}`, { name: "anders", url: "https://example.org/b.ics" });
      expect([moved.statusCode, moved.json().code]).toEqual([400, `feed_${code}`]);
      expect((await l.c("GET", "/calendar/feeds")).json()[0]).toMatchObject({ name: "Büro", url: URL_ });
    }
    source = ics(day("z", "20261222", "Neuer Link"));
    expect((await l.c("PATCH", `/calendar/feeds/${f.id}`, { url: "webcal://example.org/b.ics", noTraining: true })).json()).toMatchObject({ entryCount: 1, lastError: null });
    expect((await l.entries())["Neuer Link"].noTraining).toBe(true);
  });

  it("removes nothing when a part of the file cannot be read", async () => {
    const l = await client();
    source = ics(day("a", "20261222", "Putztag"), day("b", "20261223", "Sitzung"));
    const f = await l.feed();
    source = ics(day("a", "20261222", "Putztag neu"), ev("b", "SUMMARY:Sitzung", "DTSTART;VALUE=DATE:kaputt"));
    expect(await l.sync(f.id)).toMatchObject({ lastError: null, entryCount: 2 });
    expect(Object.keys(await l.entries()).sort()).toEqual(["Putztag neu", "Sitzung"]);
    source = ics(day("a", "20261222", "Putztag neu"));
    expect(await l.sync(f.id)).toMatchObject({ entryCount: 1 });
  });

  it("leaves past entries as they were, and follows an event the source moves into the past or out of it", async () => {
    const l = await client();
    const f = await l.feed();
    setNow(new Date("2026-12-03T12:00:00+01:00"));
    source = ics(day("b", "20261201", "Lager früher"), day("c", "20261210", "Anlass"));
    await l.sync(f.id);
    expect(await shown(l)).toEqual(["2026-12-01 2026-12-01 Sitzung", "2026-12-01 2026-12-01 Lager früher", "2026-12-10 2026-12-10 Anlass"].sort((x, y) => x.localeCompare(y)));
    source = ics(day("a", "20261220", "Sitzung verschoben"), day("c", "20261210", "Anlass"));
    await l.sync(f.id);
    expect(await shown(l)).toEqual(["2026-12-01 2026-12-01 Lager früher", "2026-12-10 2026-12-10 Anlass", "2026-12-20 2026-12-20 Sitzung verschoben"]);
  });

  it("syncs every feed not checked for an hour, and one failing feed does not stop the others", async () => {
    const l = await client();
    const a = await l.feed();
    const b = await l.feed({ name: "Zweiter", url: "https://example.org/b.ics" });
    const errors: unknown[] = [];
    fetched = 0;
    await syncDueFeeds(s.appDb, NOW, (e) => errors.push(e));
    expect(fetched).toBe(0);
    setFeedFetch(async (url) => { fetched++; if (url === URL_) throw new Error("boom"); return ics(day("a", "20261201", "Vom Arbeiter")); });
    const later = new Date(NOW.getTime() + 3601_000);
    setNow(later);
    await syncDueFeeds(s.appDb, later, (e) => errors.push(e));
    setFeedFetch(async () => { fetched++; if (!source.startsWith("BEGIN")) throw new FeedError(source as FeedErrorCode); return source; });
    expect([fetched, errors.length]).toEqual([2, 1]);
    const feeds = (await l.c("GET", "/calendar/feeds")).json();
    expect(feeds.find((f: any) => f.id === b.id)).toMatchObject({ entryCount: 1, lastSyncedAt: later.toISOString() });
    expect(feeds.find((f: any) => f.id === a.id)).toMatchObject({ entryCount: 3, lastSyncedAt: NOW.toISOString() });
    expect((await s.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'calendar_feed.%'")).rows[0].n).toBe(2); // the two creations
  });

  it("is for head coaches and admins only, and stops at 20 feeds", async () => {
    const l = await client();
    const f = await l.feed();
    const coach = await client("marco");
    for (const [m, u, body] of [["GET", "/calendar/feeds"], ["POST", "/calendar/feeds", { name: "x", url: URL_ }], ["PATCH", `/calendar/feeds/${f.id}`, { name: "x" }], ["DELETE", `/calendar/feeds/${f.id}?entries=delete`], ["POST", `/calendar/feeds/${f.id}/sync`]] as const)
      expect((await coach.c(m, u, body)).statusCode, `${m} ${u}`).toBe(403);
    await s.db.query("INSERT INTO calendar_feed (name, url, kind, no_training, review_new) SELECT 'x', 'https://example.org', 'event', false, false FROM generate_series(1, 19)");
    fetched = 0;
    const r = await l.c("POST", "/calendar/feeds", { name: "x", url: URL_ });
    expect([r.statusCode, r.json().code, fetched]).toEqual([409, "feed_limit", 0]);
  });
});
