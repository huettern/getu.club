import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, beforeEach } from "vitest";
import { as, setup, keepData } from "./helpers.js";

// Requirement: for EVERY route of the contract, a club admin of A who targets club B's ids never sees, changes or deletes a B row.
// The route table is read from api/openapi.yaml (like hardening.test.ts), so a new route is covered, or fails here, without editing a list.
let s: Awaited<ReturnType<typeof setup>>;
let B: string;
const ids: Record<string, string | number> = {};
const aIds: Record<string, string | number> = {}; // club A's counterparts, for the controls
const MARK = "BMARK";
const NIL = "00000000-0000-0000-0000-000000000000";

/** Routes that cannot be aimed at a club's rows, each with the reason. Everything else must pass the checks below. */
const EXEMPT: Record<string, string> = {
  "GET /healthz": "public, no data",
  "POST /auth/session": "login: no club yet, nothing club-scoped is read",
  "DELETE /auth/session": "ends the caller's own session",
  "GET /me": "the caller's own profile",
  "GET /me/clubs": "the caller's own memberships (account level)",
  "PUT /me/club": "switches the caller's own club; only a membership of the caller is accepted (isolation.test.ts)",
  "POST /me/email": "the caller's own account",
  "GET /auth/invites/{token}": "public, the token is the credential",
  "POST /auth/invites/{token}": "public, the token is the credential",
  "POST /auth/password-reset": "public, answers the same for every address",
  "DELETE /auth/sessions": "own account's sessions",
  ...Object.fromEntries(["POST /auth/registrations", "GET /auth/registrations/{token}", "POST /auth/registrations/{token}"].map((k) => [k, "public, the address or the token is the credential; only ever creates a new club (registration.test.ts)"])),
  "GET /public/login-page": "public, carries no club data",
  "GET /platform/clubs": "platform admin only (403 for a club admin), lists the clubs on purpose",
  "POST /platform/clubs": "platform admin only (403 for a club admin)",
  "GET /platform/users": "platform admin only (403 for a club admin), lists every account with its clubs on purpose (platform.test.ts)",
  ...Object.fromEntries(["GET /platform/clubs/{id}", "PATCH /platform/clubs/{id}", "PUT /platform/clubs/{id}/logo", "DELETE /platform/clubs/{id}/logo", "GET /platform/accounts", "GET /platform/clubs/{id}/members", "POST /platform/clubs/{id}/members",
    "PATCH /platform/clubs/{id}/members/{personId}", "DELETE /platform/clubs/{id}/members/{personId}", "POST /platform/clubs/{id}/members/{personId}/invite", "GET /platform/admins", "POST /platform/admins", "DELETE /platform/admins/{accountId}",
    "GET /platform/settings", "PATCH /platform/settings", "POST /platform/sessions/revoke", "GET /platform/audit", "GET /platform/audit.csv", "GET /platform/feedback", "GET /platform/feedback/{id}/screenshot"].map((k) => [k, "platform admin only (403 for a club admin); club rows only inside withClub(id) (platform.test.ts)"])),
  "GET /feedback-export/{id}/screenshot": "feedback API key only, no session; the club row is read inside withClub(clubId), so another club's id answers 404 (feedbackKey.test.ts)",
  "GET /admin/status": "platform admin only (403 for a club admin)",
  "GET /backups": "platform admin only (403 for a club admin)",
  "POST /backups": "platform admin only (403 for a club admin)",
  "GET /backups/{name}": "platform admin only (403 for a club admin)",
  "GET /system/mail": "reads server mail configuration, no club rows",
  "POST /system/mail/test": "sends to the caller's own address",
  "GET /me/tasks": "the caller's own club's open gaps; no id in the request",
  "GET /head-coaches": "the caller's own club's head coaches; no id in the request",
  "PUT /me/absences": "the caller's own answers",
  ...Object.fromEntries(["GET /account/key", "PUT /account/key", "PUT /account/password", "PUT /account/unlocks", "DELETE /account/unlocks/{id}", "POST /account/deletion", "GET /me/privacy", "PUT /me/privacy"].map((k) => [k, "the caller's own account (global tables, no club rows); crypto.test.ts"])),
  "GET /me/preferences": "the caller's own settings",
  "PUT /me/preferences": "the caller's own settings",
  "POST /me/devices": "the caller's own push token",
  ...Object.fromEntries(["GET /me/api-keys", "POST /me/api-keys", "DELETE /me/api-keys/{id}"].map((k) => [k, "the caller's own keys, named by account and club (apiKeys.test.ts)"])),
  ...Object.fromEntries(["GET /auth/join-links/{token}", "POST /auth/join-links/{token}", "POST /auth/join-links/{token}/confirm"].map((k) => [k, "public, the token is the credential (join.test.ts)"])),
  "DELETE /me/devices/{token}": "removes only the caller's own token",
};

/** Exemptions of routes that exist in v2 only. */
const V2_ONLY = /^(GET \/platform\/(users|feedback\/)|\w+ \/(account|me\/privacy|me\/api-keys|auth\/registrations|auth\/join-links))/;

/** First path segment -> id of B's row. `{id}` is B's row of that resource; routes below it use the same id. */
const RESOURCE: Record<string, string> = {
  people: "person", gymnasts: "gymnast", feedback: "feedback", sessions: "session", "group-sessions": "groupSession", "coach-slots": "slot",
  halls: "hall", trainings: "training", "training-times": "time", groups: "group", calendar: "calendar", elements: "element",
  "element-hints": "hint", "element-lists": "list", pay: "person", js: "course", club: "grant", contests: "contest", "join-links": "joinLink", "join-requests": "joinRequest",
};
const PARAM: Record<string, () => string> = { date: () => "2026-11-13", sha256: () => String(ids.sha), token: () => "x", name: () => "x" };

/** Bodies that pass validation, so a 404 proves the lookup and not the validator. Keyed `METHOD path`. */
const BODY: Record<string, (i: Record<string, string | number>) => unknown> = {
  "PATCH /people/{id}": () => ({ name: `${MARK} hacked` }),
  "POST /people/{id}/invite": () => ({}),
  "PATCH /gymnasts/{id}": () => ({ name: `${MARK} hacked`, groupId: null }),
  "PATCH /feedback/{id}": () => ({ status: "done" }),
  "PATCH /sessions/{id}": () => ({ status: "cancelled" }),
  "PATCH /group-sessions/{id}": () => ({ status: "cancelled" }),
  "POST /group-sessions/{id}/slots": () => ({}),
  "PUT /coach-slots/{id}/assignee": () => ({ personId: null }),
  "PUT /coach-slots/{id}/until": () => ({ until: null }),
  "PATCH /halls/{id}": () => ({ name: `${MARK} hacked` }),
  "PATCH /trainings/{id}": () => ({ name: `${MARK} hacked` }),
  "POST /trainings/{id}/times": () => ({ weekday: 3, startTime: "18:00", endTime: "19:00", hallId: ids.hall }),
  "POST /trainings/{id}/groups": () => ({ name: `${MARK} g`, level: "x", coachesNeeded: 1 }),
  "PATCH /training-times/{id}": () => ({ weekday: 4 }),
  "PATCH /groups/{id}": () => ({ name: `${MARK} hacked`, rotation: ["Sp"], perSession: 1 }),
  "PUT /groups/{id}/regular-coaches": () => [{ timeId: ids.time, personId: ids.person }],
  "PATCH /calendar/{id}": () => ({ label: `${MARK} hacked`, trainingId: null, hallId: null }),
  "POST /elements/{id}/hints": () => ({ body: `${MARK} hacked` }),
  "PATCH /element-hints/{id}": () => ({ body: `${MARK} hacked` }),
  "PUT /element-lists/{id}": () => ({ kind: "list", name: `${MARK} hacked`, apparatus: "Bo", category: null, items: [], people: [], groups: [], updatedAt: "2026-11-13T10:00:00Z" }),
  "POST /element-lists/{id}/items": () => ({ elementIds: [ids.element] }),
  // collection routes that reference B's rows from the body; the same body with A's rows must work (control), so a refusal is not a validation error
  "POST /sessions": (i) => ({ trainingId: i.training, date: "2026-12-01", startTime: "18:00", endTime: "19:00", hallId: i.hall }),
  "POST /gymnasts": (i) => ({ personId: i.person, groupId: i.group }),
  "POST /calendar": (i) => ({ from: "2026-12-01", to: "2026-12-01", label: "x", trainingId: i.training }),
  "POST /element-lists": (i) => ({ kind: "list", name: "x", apparatus: "Bo", category: null, items: [{ elementId: i.element, note: null }], people: [i.person], groups: [i.group] }),
  "POST /js/courses": (i) => ({ name: "x", from: "2026-08-01", to: "2027-07-31", groupIds: [i.group] }),
  "PATCH /js/courses/{id}": () => ({ name: `${MARK} hacked` }),
  "PUT /js/people/{id}/number": () => ({ jsNumber: "7654321" }),
  "PUT /attendance/{date}": (i) => ({ kind: "Training", durationMin: null, drivers: [], groups: [{ groupId: i.group, added: [i.gymnast], removed: [], leaders: [i.person] }] }),
};

const callsOf = (file: string) => {
  const out: { method: string; path: string }[] = [];
  let path = "";
  for (const line of readFileSync(new URL(file, import.meta.url), "utf8").split("\n")) {
    if (/^components:/.test(line)) break;
    const p = line.match(/^ {2}(\/\S*):$/);
    if (p) path = p[1];
    const m = line.match(/^ {4}(get|post|put|patch|delete):$/);
    if (m && path) out.push({ method: m[1].toUpperCase(), path });
  }
  return out;
};
const VERSIONS = [["v1", "../../../api/openapi.yaml"], ["v2", "../../../api/v2/openapi.yaml"]] as const;

/** v2 spelling of the routes and bodies above; the v1 tables stay as they are. */
const V2_RESOURCE: Record<string, string> = { participants: "gymnast", facilities: "hall" };
const V2_PACKET: Record<string, string> = { groups: "group", elements: "element", "element-hints": "hint", "element-lists": "list" };
const V2_BODY: Record<string, (i: Record<string, string | number>) => unknown> = {
  "PATCH /people/{id}": () => ({ firstName: `${MARK} hacked`, lastName: "x" }),
  "PATCH /participants/{id}": () => ({ firstName: `${MARK} hacked`, lastName: "x", groupIds: [] }),
  "POST /participants": (i) => ({ personId: i.spare ?? i.person, groupIds: [i.group] }), // A's coach stays untouched: a spare person becomes the participant
  "PATCH /facilities/{id}": () => ({ name: `${MARK} hacked` }),
  "POST /trainings/{id}/times": (i) => ({ weekday: 3, startTime: "18:00", endTime: "19:00", facilityId: i.hall }),
  "PATCH /groups/{id}": () => ({ name: `${MARK} hacked` }),
  "PATCH /calendar/{id}": () => ({ label: `${MARK} hacked` }),
  "PATCH /calendar/feeds/{id}": () => ({ name: `${MARK} hacked` }),
  "POST /sessions": (i) => ({ trainingId: i.training, date: "2026-12-02", startTime: "18:00", endTime: "19:00", facilityId: i.hall }),
  "POST /packets/getu/element-lists": (i) => ({ kind: "list", name: "x", apparatus: "BO", category: null, items: [{ elementId: i.element, note: null }], people: [i.gymnast], groups: [i.group] }),
  "PUT /packets/getu/element-lists/{id}": () => ({ kind: "list", name: `${MARK} hacked`, apparatus: "BO", category: null, items: [], people: [], groups: [], updatedAt: "2026-11-13T10:00:00Z" }),
  "POST /packets/getu/element-lists/{id}/items": (i) => ({ elementIds: [i.element] }),
  "POST /packets/getu/elements/{id}/hints": () => ({ body: `${MARK} hacked` }),
  "PATCH /packets/getu/element-hints/{id}": () => ({ body: `${MARK} hacked` }),
  "POST /js/courses": (i) => ({ name: "x2", from: "2027-08-01", to: "2028-07-31", times: [{ trainingId: i.training, weekday: 3, startTime: "17:00" }] }),
  "PUT /js/courses/{id}/functions/{personId}": () => ({ function: "leiter" }),
  "PUT /packets/getu/groups/{id}": () => ({ rotation: ["SP"], perSession: 1 }),
  "PATCH /contests/{id}": () => ({ status: "closed" }),
  "PUT /participants/{id}/absences": () => ({ from: "2026-11-13", to: "2026-11-13", kind: "A" }),
  "PUT /contests/{id}/entries": () => [],
  "PATCH /contests/{id}/entries": () => ({ upsert: [], remove: [] }),
  "PUT /contests/{id}/entries/{personId}/scores/{discipline}": () => ({ id: randomUUID(), valueCt: Buffer.alloc(90, 1).toString("base64url") }),
};
/** A v1 route key as v2 names it, for the tables above that are keyed in v1 spelling. */
const v2Key = (k: string) => k.replace(" /gymnasts", " /participants").replace(" /halls", " /facilities").replace(" /element", " /packets/getu/element");

beforeAll(async () => {
  s = await setup();
  B = (await s.db.query("INSERT INTO club (slug, name) VALUES ('b-iso', $1) RETURNING id", [`${MARK} Club`])).rows[0].id;
  const ins = async (table: string, row: Record<string, unknown>, ret = "id") => {
    const cols = ["club_id", ...Object.keys(row)];
    const r = await s.db.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING ${ret}`, [B, ...Object.values(row)]);
    return r.rows[0]?.[ret];
  };
  const acc = (await s.db.query("INSERT INTO account (email, email_verified_at) VALUES ('b-iso@b.test', now()) RETURNING id")).rows[0].id;
  ids.person = await ins("person", { name: `${MARK} Bea`, roles: ["coach", "club_admin"], section: "Tu", account_id: acc });
  ids.gymnastPerson = await ins("person", { name: `${MARK} Gym`, roles: ["participant"], section: "Tu" });
  ids.hall = await ins("facility", { name: `${MARK} Halle` });
  ids.training = await ins("training", { name: `${MARK} Training`, pos: 0 });
  ids.group = await ins("training_group", { name: `${MARK} Gruppe`, level: "x", coaches_needed: 1, training_id: ids.training, pos: 0 });
  await ins("packet_getu_group", { group_id: ids.group, rotation: ["BA"], per_session: 1 }, "group_id");
  await ins("participation", { person_id: ids.gymnastPerson, group_id: ids.group }, "person_id");
  ids.gymnast = ids.gymnastPerson;
  ids.time = await ins("training_time", { training_id: ids.training, weekday: 3, start_time: "17:00", end_time: "18:00", facility_id: ids.hall });
  await ins("participant_absence", { person_id: ids.gymnastPerson, date: "2026-11-13", kind: "A" }, "person_id");
  await ins("regular_coach", { group_id: ids.group, training_time_id: ids.time, person_id: ids.person }, "group_id");
  ids.session = await ins("session", { training_id: ids.training, training_time_id: ids.time, date: "2026-11-13", start_time: "17:00", end_time: "18:00", facility_id: ids.hall });
  ids.groupSession = await ins("group_session", { session_id: ids.session, group_id: ids.group });
  ids.slot = await ins("coach_slot", { group_session_id: ids.groupSession, person_id: ids.person, origin: "regular" });
  await ins("absence", { person_id: ids.person, date: "2026-11-13", kind: "A" }, "date");
  ids.calendar = await ins("calendar_entry", { from_date: "2026-11-13", to_date: "2026-11-13", label: `${MARK} Termin` });
  await ins("calendar_entry_group", { entry_id: ids.calendar, group_id: ids.group }, "group_id");
  ids.feed = await ins("calendar_feed", { name: `${MARK} Büro`, url: "https://example.org/BMARK.ics", kind: "event", no_training: false, review_new: false });
  await ins("calendar_feed_skip", { feed_id: ids.feed, feed_key: `${MARK} key` }, "feed_id");
  await ins("attendance_day", { date: "2026-11-13", kind: "Training", saved_by: ids.person }, "date");
  await ins("attendance_leader", { date: "2026-11-13", group_id: ids.group, person_id: ids.person }, "date");
  ids.course = await ins("js_course", { name: `${MARK} Kurs`, date_from: "2026-08-01", date_to: "2027-07-31" });
  await ins("js_course_time", { course_id: ids.course, training_id: ids.training, weekday: 1, start_time: "18:00" }, "course_id");
  await ins("js_course_function", { course_id: ids.course, person_id: ids.person, function: "hilfsleiter" }, "course_id");
  await ins("attendance_driver", { date: "2026-11-13", person_id: ids.person }, "date");
  await ins("attendance_group", { date: "2026-11-13", group_id: ids.group, recorded_by: ids.person }, "date");
  await ins("attendance", { date: "2026-11-13", person_id: ids.gymnastPerson, group_id: ids.group }, "date");
  await ins("push_device", { person_id: ids.person, token: `${MARK}-token`, platform: "android" });
  await ins("person_pref", { person_id: ids.person, notify_attendance: true }, "person_id");
  await ins("push_sent", { person_id: ids.person, sent_on: "2026-11-13" }, "person_id");
  await ins("attendance_log", { date: "2026-11-13", person_id: ids.person, group_id: ids.group, text: `${MARK} log` });
  ids.sha = "b".repeat(64);
  await ins("packet_getu_element_pictogram", { sha256: ids.sha, png: Buffer.from("png"), thumb: Buffer.from("thumb"), bytes: 3 }, "sha256");
  ids.element = 9001;
  await ins("packet_getu_element", { id: 9001, title: `${MARK} Element`, apparatus: "BO", pictogram: ids.sha }, "id");
  await ins("packet_getu_element_abbreviation", { abbr: "bmark", expansion: `${MARK} expansion` }, "abbr");
  await ins("packet_getu_element_import", { person_id: ids.person, file_sha256: "c".repeat(64), summary: JSON.stringify({ mark: MARK }) });
  ids.hint = await ins("packet_getu_element_hint", { element_id: 9001, author_id: ids.person, body: `${MARK} hint` });
  ids.list = await ins("packet_getu_element_list", { kind: "list", name: `${MARK} Liste`, apparatus: "BO", updated_by: ids.person });
  await ins("packet_getu_element_list_item", { list_id: ids.list, position: 0, element_id: 9001 }, "position");
  await ins("packet_getu_element_list_assignee", { list_id: ids.list, person_id: ids.person }, "list_id");
  const ct = (scope: number) => { const b = Buffer.alloc(90, 7); b[0] = 1; b[1] = scope; return b; };
  ids.contest = randomUUID();
  await ins("contest", { id: ids.contest, packet: "getu", date: "2026-11-13", disciplines: ["BO"], name_ct: ct(1) });
  const entry = randomUUID();
  await ins("contest_entry", { id: entry, contest_id: ids.contest, person_id: ids.gymnastPerson, disciplines: ["BO"], category_ct: ct(2) });
  await ins("contest_score", { id: randomUUID(), entry_id: entry, discipline: "BO", value_ct: ct(2) });
  await ins("setting", { key: "inviteDays", value: "99" }, "key");
  await ins("audit_log", { actor: "x", area: "system", action: "only.b", text: `${MARK} audit` });
  await ins("club_scope", { scope: 2, epoch: 1 }, "scope");
  await ins("club_key_wrap", { scope: 2, epoch: 1, account_id: acc, wrapped: Buffer.from("01", "hex"), signer_account_id: acc, sig: Buffer.alloc(64) }, "scope");
  await ins("club_roster", { seq: 1, account_id: acc, kind: "member_added", roles: ["club_admin"], x_pk: Buffer.alloc(32), entry: Buffer.from(MARK), sig: Buffer.alloc(64), signer_account_id: acc }, "seq");
  ids.grant = (await s.db.query("SELECT gen_random_uuid() AS g")).rows[0].g;
  const h32 = Buffer.alloc(32, 1);
  await ins("club_grant_log", { seq: 1, kind: "grant", grant_id: ids.grant, account_id: acc, scopes: [2], until: "2099-01-01", at: "2026-11-13T10:00:00Z", entry: MARK, hash: h32 }, "seq");
  await ins("club_grant_wrap", { grant_id: ids.grant, scope: 2, epoch: 1, wrapped: Buffer.from("01", "hex"), sig: Buffer.alloc(64), signer_account_id: acc }, "grant_id");
  await ins("club_support_access_log", { seq: 1, grant_id: ids.grant, account_id: acc, at: "2026-11-13T10:00:00Z", entry: MARK, hash: h32 }, "seq");
  await ins("club_log_anchor", { log: "grant", seq: 1, hash: h32 }, "log");
  await ins("club_escrow", { sealed_crk: Buffer.from("01", "hex"), signer_account_id: acc, sig: Buffer.alloc(64) }, "club_id");
  ids.joinLink = await ins("join_link", { token_hash: "bmark-join", role: "coach", single_use: false, approval: true, expires_at: "2099-01-01" });
  ids.joinRequest = await ins("join_request", { link_id: ids.joinLink, code_hash: "x", email: "join@b.test", role: "coach", first_name: MARK, last_name: MARK, confirmed_at: "2026-11-13T10:00:00Z" });
  await ins("mail_outbox", { kind: "invite", to_addr: "b@b.test", subject: `${MARK} mail`, text_body: "x", html_body: "x" });
  ids.feedback = await ins("feedback", { person_id: ids.person, kind: "bug", text: `${MARK} feedback`, env: "test", screenshot: Buffer.from("shot"), screenshot_type: "image/png" });
  const one = async (sql: string) => (await s.db.query(sql)).rows[0].id;
  aIds.person = await one("SELECT p.id FROM person p JOIN account a ON a.id = p.account_id WHERE a.username = 'marco'");
  aIds.hall = await one("INSERT INTO facility (name) VALUES ('A Halle') RETURNING id");
  aIds.training = await one("INSERT INTO training (name, pos) VALUES ('A Training', 0) RETURNING id");
  await s.db.query("INSERT INTO training_time (training_id, weekday, start_time, end_time, facility_id) VALUES ($1, 3, '17:00', '18:00', $2)", [aIds.training, aIds.hall]);
  aIds.group = await one(`INSERT INTO training_group (name, level, coaches_needed, training_id, pos) VALUES ('A Gruppe', 'x', 1, '${aIds.training}', 0) RETURNING id`);
  aIds.gymnast = await one(`INSERT INTO person (name, roles, section) VALUES ('A Gym', '{participant}', 'Tu') RETURNING id`);
  await s.db.query("INSERT INTO participation (club_id, person_id, group_id) SELECT club_id, id, $2 FROM person WHERE id = $1", [aIds.gymnast, aIds.group]);
  aIds.spare = await one(`INSERT INTO person (name, roles, section) VALUES ('A Spare', '{coach}', 'Tu') RETURNING id`);
  aIds.element = 9002;
  await s.db.query("INSERT INTO packet_getu_element (id, title, apparatus) VALUES (9002, 'A Element', 'BO')");
  await s.db.query("UPDATE club SET features = array_append(features, 'contests') WHERE id = $1", [s.clubId]); // the routes answer 404 for B's ids only when the feature is on for A
  await s.db.query("INSERT INTO login_session (token_hash, expires_at, account_id, club_id) VALUES ('bmark', now() + interval '1 day', $1, $2)", [acc, B]);
  await s.db.query("INSERT INTO invite (token_hash, person_id, expires_at, account_id, club_id) VALUES ('bmark', $1, now() + interval '1 day', $2, $3)", [ids.person, acc, B]);
});
beforeEach(keepData(() => s.db));
afterAll(() => s.close());

/** Every club table (a `club_id` column), as a stable text snapshot of club B's rows. */
async function snapshot() {
  const tables = (await s.db.query("SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'club_id' ORDER BY 1")).rows.map((r) => r.table_name as string);
  const out: Record<string, string[]> = {};
  for (const t of tables) out[t] = (await s.db.query(`SELECT to_jsonb(x)::text AS j FROM ${t} x WHERE club_id = $1 ORDER BY 1`, [B])).rows.map((r) => r.j);
  return out;
}

describe.each(VERSIONS)("club isolation over every route of the %s contract", (v, file) => {
  const calls = callsOf(file);
  const exempt = (k: string) => EXEMPT[k];
  const bodyOf = (k: string) => (v === "v2" ? V2_BODY[k] ?? BODY[Object.keys(BODY).find((x) => v2Key(x) === k) ?? ""] : BODY[k]);
  it("club B has at least one row in every club table (a new table must be added to the fixture)", async () => {
    for (const [t, rows] of Object.entries(await snapshot())) expect(rows.length, t).toBeGreaterThan(0);
  });

  it("every route is exempt (with a reason) or aimed at B", async () => {
    const lea = await as(s.app, "lea", v);
    const before = await snapshot();
    const everyB = [...Object.values(ids).map(String).filter((v) => v.length > 10), MARK, B];
    expect(calls.length).toBeGreaterThan(80);
    for (const k of Object.keys(EXEMPT).filter((k) => v === "v2" || !V2_ONLY.test(k))) expect(calls.some((c) => `${c.method} ${c.path}` === k), `stale exemption ${k}`).toBe(true);
    let aimed = 0;

    for (const { method, path } of calls) {
      const key = `${method} ${path}`;
      if (exempt(key)) continue;
      let withB = false;
      const url = path.replace(/\{(\w+)\}/g, (_m, name: string) => {
        if (PARAM[name] && !(name === "sha256")) return PARAM[name]();
        if (name === "sha256") { withB = true; return String(ids.sha); }
        const seg = path.split("/");
        if (seg[1] === "calendar" && seg[2] === "feeds") { withB = true; return String(ids.feed); }
        const r = v === "v2" ? (seg[1] === "packets" ? V2_PACKET[seg[3]] : V2_RESOURCE[seg[1]]) ?? RESOURCE[seg[1]] : RESOURCE[seg[1]];
        if (!r) throw new Error(`no B id for ${key}: add its resource to RESOURCE`);
        withB = true;
        return String(ids[r]);
      });
      const query = key === "DELETE /participants/{id}/absences" ? "?from=2026-11-13&to=2026-11-13" : /^GET \/(pay|me\/einsaetze)/.test(key) && key !== "GET /pay/rates" ? "?from=2026-11-01&to=2026-11-13" : ["GET /plan", "GET /attendance/calendar"].includes(key) ? "?from=2026-11-13&to=2026-11-13" : key.includes("/calendar/affected") ? "" : key === "DELETE /calendar/feeds/{id}" ? "?entries=delete" : /^GET \/attendance\/export/.test(key) ? "?format=nds&from=2026-11-13&to=2026-11-13" : key.startsWith("GET /attendance/export") ? "?format=nds&from=2026-11-13&to=2026-11-13" : /^(GET \/attendance|GET \/coach-slots)$/.test(key) ? (path === "/attendance" ? "?date=2026-11-13" : "?state=open") : "";
      const body = bodyOf(key)?.(ids);
      const res = await lea(method as any, url + query, method === "GET" || method === "DELETE" ? undefined : (body ?? {}));
      const text = res.body;
      // nothing of B in any answer
      for (const needle of everyB) expect(text.includes(needle), `${key} leaked ${needle}: ${text.slice(0, 200)}`).toBe(false);
      if (withB) {
        aimed++;
        expect(res.statusCode, `${key} (${url}) -> ${text.slice(0, 200)}`).toBe(404);
      } else if (bodyOf(key)) {
        expect(res.statusCode, `${key} with B ids in the body -> ${text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
        const control = await lea(method as any, url + query, bodyOf(key)!(aIds));
        expect(control.statusCode, `${key} control with A ids -> ${control.body.slice(0, 200)}`).toBeLessThan(300);
      }
    }
    expect(aimed).toBeGreaterThan(25);
    expect(await snapshot()).toEqual(before);
  });
});

describe("a row cannot reference another club's row", () => {
  const cross = (sql: string, ...args: unknown[]) => expect(s.db.query(sql, args)).rejects.toThrow(/foreign key|violates/);
  const crossFk = (fk: string, sql: string, ...args: unknown[]) => expect(s.db.query(sql, args)).rejects.toThrow(`violates foreign key constraint "${fk}"`);
  it("is refused by the composite foreign keys, even for the owner", async () => {
    const aHall = (await s.db.query("SELECT id FROM facility WHERE club_id = $1 LIMIT 1", [s.clubId])).rows[0].id;
    const aTraining = (await s.db.query("SELECT id FROM training WHERE club_id = $1 LIMIT 1", [s.clubId])).rows[0].id;
    const aPerson = (await s.db.query("SELECT id FROM person WHERE club_id = $1 LIMIT 1", [s.clubId])).rows[0].id;
    await crossFk("session_facility_id_club_fkey", "INSERT INTO session (club_id, training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, '2026-12-24', '10:00', '11:00', $3)", B, ids.training, aHall);
    await crossFk("session_training_id_club_fkey", "INSERT INTO session (club_id, training_id, date, start_time, end_time, facility_id) VALUES ($1, $2, '2026-12-24', '10:00', '11:00', $3)", B, aTraining, ids.hall);
    await crossFk("training_time_facility_id_club_fkey", "INSERT INTO training_time (club_id, training_id, weekday, start_time, end_time, facility_id) VALUES ($1, $2, 1, '10:00', '11:00', $3)", B, ids.training, aHall);
    await crossFk("calendar_entry_facility_id_club_fkey", "INSERT INTO calendar_entry (club_id, from_date, to_date, label, facility_id) VALUES ($1, '2026-12-24', '2026-12-24', 'x', $2)", B, aHall);
    await crossFk("js_course_time_club_id_training_id_fkey", "INSERT INTO js_course_time (club_id, course_id, training_id, weekday, start_time) VALUES ($1, $2, $3, 2, '10:00')", B, ids.course, aTraining);
    await crossFk("js_course_function_club_id_person_id_fkey", "INSERT INTO js_course_function (club_id, course_id, person_id, function) VALUES ($1, $2, $3, 'leiter')", B, ids.course, aPerson);
    await cross("INSERT INTO coach_slot (club_id, group_session_id, person_id, origin) VALUES ($1, $2, $3, 'regular')", B, ids.groupSession, aPerson);
    await cross("INSERT INTO participation (club_id, person_id, group_id) VALUES ($1, $2, (SELECT id FROM training_group WHERE club_id = $3 LIMIT 1))", B, ids.person, s.clubId);
    await crossFk("calendar_entry_group_club_id_group_id_fkey", "INSERT INTO calendar_entry_group (club_id, entry_id, group_id) VALUES ($1, $2, (SELECT id FROM training_group WHERE club_id = $3 LIMIT 1))", B, ids.calendar, s.clubId);
    await crossFk("participant_absence_club_id_person_id_fkey", "INSERT INTO participant_absence (club_id, person_id, date, kind) VALUES ($1, $2, '2026-12-24', 'A')", B, aPerson);
    await cross("INSERT INTO packet_getu_group (club_id, group_id, rotation, per_session) VALUES ($1, (SELECT id FROM training_group WHERE club_id = $2 LIMIT 1), '{}', 0)", B, s.clubId);
    await cross("INSERT INTO packet_getu_element_list (club_id, kind, name, apparatus, updated_by) VALUES ($1, 'list', 'x', 'BO', $2)", B, aPerson);
  });
});
