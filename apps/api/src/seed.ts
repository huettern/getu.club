import { zurichToday } from "./clock.js";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type pg from "pg";
import { tx, useClub, type Db } from "./db.js";
import { applyElements, type ElementsFile } from "./elements.js";
import { deriveAuthKey, hashAuthKey, hashPassword } from "./password.js";
import { isoWeekday } from "./plan.js";

// Both src/ and dist/ sit in apps/api, so the repo root is three levels up.
const seedFile = (name: string) => new URL(`../../../seed/${name}`, import.meta.url);

type SeedFile = {
  groups: { key: string; name: string; level: string; coachesNeeded: number }[];
  people: { key: string; name: string; roles: string[]; section: string }[];
  trainings: { date: string; group: string; disciplines: string[]; coaches: string[] }[];
  absences: { person: string; date: string; kind: string }[];
  regularCoaches: { group: string; weekday: number; coaches: string[] }[];
  calendar: { from: string; to: string; label: string; kind: string; noTraining: boolean }[];
};
// The rule set that people edit by hand.
type RulesFile = {
  trainings: { key: string; name: string; color: string; times: { weekday: number; startTime: string; endTime: string; hall: string }[]; groups: { key: string; name: string; level: string; coachesNeeded: number; rotation: string[]; perSession: number }[] }[];
};

/** The `pw_salt` of every seeded account (16 bytes), so a client derives the same `auth_key` for all of them. */
export const DEV_SALT = Buffer.from("getu-dev-salt-01");

/** Seeds an empty database: the rules from seed/trainings.json, then the dates of the planning spreadsheet as sessions (the plan generator is not used). Returns false when people already exist. */
export async function seed(pool: Db): Promise<boolean> {
  const m = (await pool.query("SELECT env FROM app_environment")).rows[0]?.env;
  if (!m) throw new Error("Seed refused: no environment marker in the database.");
  if (m === "prod") throw new Error("Seed refused: this is the production database.");
  // shortcut: all dev logins share one verifier and salt, which is safe only because seeding is refused in production, upgrade if seeding ever runs there.
  const password = process.env.SEED_PASSWORD || "getu-dev";
  const devHash = await hashAuthKey(await deriveAuthKey(password, DEV_SALT));
  return tx(pool, async (c) => {
    await useClub(c); // The one club of a fresh database, created by the migration.
    if ((await c.query("SELECT 1 FROM person LIMIT 1")).rowCount) return false;
    await loadSheet(c, devHash);
    await c.query("UPDATE account SET pw_salt = $1 WHERE password_hash = $2", [DEV_SALT, devHash]);
    // A person with a username only and a legacy (scrypt) hash, to test the move to e-mail login.
    const acc = (await c.query("INSERT INTO account (username, password_hash) VALUES ('umsteiger', $1) RETURNING id", [await hashPassword(password)])).rows[0].id;
    await c.query("INSERT INTO person (name, account_id, roles, section) VALUES ('Test Umsteiger', $1, '{coach}', 'Tu')", [acc]);
    await c.query("INSERT INTO platform_setting (key, value) VALUES ('usernameLoginUntil', to_jsonb(($1::date + 42)::text)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [zurichToday()]);
    const first = await loadGymnasts(c);
    // The STV catalogue (Schweizerischer Turnverband, the Swiss gymnastics federation) is not in the repository; without it there are no elements, so no lists or hints either.
    const catalogue = seedFile("stv-elements/elements.json");
    if (existsSync(catalogue)) {
      const raw = readFileSync(catalogue);
      await applyElements(c, JSON.parse(raw.toString("utf8")) as ElementsFile, null, createHash("sha256").update(raw).digest("hex"));
      await loadElementLists(c, first);
    }
    return true;
  });
}

/** Loads rules, people and sessions into the (scoped) club of an empty database. With a hash every non-gymnast gets an account with username = key, the verified e-mail key@getu.test and the verifier of that password's `auth_key`; the spreadsheet's admin is platform admin and club admin. With null nobody gets a login (the bootstrap command). Returns person name -> id. */
export async function loadSheet(c: pg.PoolClient, devHash: string | null): Promise<Map<string, string>> {
  const d: SeedFile = JSON.parse(readFileSync(seedFile("leiterplanung.json"), "utf8"));
  const r: RulesFile = JSON.parse(readFileSync(seedFile("trainings.json"), "utf8"));
  const personId = new Map(d.people.map((p) => [p.key, randomUUID()]));
  const j = (v: unknown) => JSON.stringify(v);
  const up = (code: string) => code.toUpperCase(); // The spreadsheet and the rules spell codes as v1 does; the database stores them in upper case.
  const insert = (sql: string, rows: unknown[]) => c.query(sql, [j(rows)]);

  const logins = d.people.filter((p) => devHash && !p.roles.includes("gymnast"));
  // The account reuses the person's id.
  await c.query(
    "INSERT INTO account (id, username, email, email_verified_at, password_hash, platform_admin) SELECT id, username, email, now(), $2, platform_admin FROM jsonb_to_recordset($1) AS x(id uuid, username text, email text, platform_admin boolean)",
    [j(logins.map((p) => ({ id: personId.get(p.key), username: p.key, email: `${p.key}@getu.test`, platform_admin: p.roles.includes("admin") }))), devHash],
  );
  await insert(
    "INSERT INTO person (id, name, account_id, roles, section) SELECT id, name, account_id, ARRAY(SELECT jsonb_array_elements_text(roles)), section FROM jsonb_to_recordset($1) AS x(id uuid, name text, account_id uuid, roles jsonb, section text)",
    d.people.map((p) => ({ id: personId.get(p.key), name: p.name, section: p.section, roles: p.roles.map((r) => (r === "admin" ? "club_admin" : r === "gymnast" ? "participant" : r)), account_id: logins.includes(p) ? personId.get(p.key) : null })),
  );

  const trainingId = new Map(r.trainings.map((t) => [t.key, randomUUID()]));
  const groupId = new Map(r.trainings.flatMap((t) => t.groups.map((g) => [g.key, randomUUID()] as const)));
  const groupTraining = new Map(r.trainings.flatMap((t) => t.groups.map((g) => [g.key, t.key] as const)));
  const groupNeed = new Map(r.trainings.flatMap((t) => t.groups.map((g) => [g.key, g.coachesNeeded] as const)));
  // One time per training and weekday; the spreadsheet's Monday and Friday rows map onto them.
  const times = r.trainings.flatMap((t) => t.times.map((x) => ({ ...x, id: randomUUID(), training: t.key })));
  const timeOf = (training: string, weekday: number) => times.find((x) => x.training === training && x.weekday === weekday);

  await insert("INSERT INTO training (id, name, color, pos) SELECT id, name, color, pos FROM jsonb_to_recordset($1) AS x(id uuid, name text, color text, pos int)", r.trainings.map((t, i) => ({ id: trainingId.get(t.key), name: t.name, color: t.color, pos: i })));
  // One hall per distinct name, with one of every discipline (the column default).
  const hallId = new Map([...new Set(times.map((x) => x.hall))].map((name) => [name, randomUUID()]));
  await insert("INSERT INTO facility (id, name) SELECT id, name FROM jsonb_to_recordset($1) AS x(id uuid, name text)", [...hallId].map(([name, id]) => ({ id, name })));
  await insert(
    "INSERT INTO training_time (id, training_id, weekday, start_time, end_time, facility_id) SELECT id, training_id, weekday, start_time::time, end_time::time, facility_id FROM jsonb_to_recordset($1) AS x(id uuid, training_id uuid, weekday int, start_time text, end_time text, facility_id uuid)",
    times.map((x) => ({ id: x.id, training_id: trainingId.get(x.training), weekday: x.weekday, start_time: x.startTime, end_time: x.endTime, facility_id: hallId.get(x.hall) })),
  );
  await insert(
    "INSERT INTO training_group (id, training_id, name, level, coaches_needed, pos) SELECT id, training_id, name, level, coaches_needed, pos FROM jsonb_to_recordset($1) AS x(id uuid, training_id uuid, name text, level text, coaches_needed int, pos int)",
    r.trainings.flatMap((t) => t.groups.map((g, i) => ({ id: groupId.get(g.key), training_id: trainingId.get(t.key), name: g.name, level: g.level, coaches_needed: g.coachesNeeded, pos: i }))),
  );
  await insert(
    "INSERT INTO packet_getu_group (group_id, rotation, per_session) SELECT group_id, ARRAY(SELECT jsonb_array_elements_text(rotation)), per_session FROM jsonb_to_recordset($1) AS x(group_id uuid, rotation jsonb, per_session int)",
    r.trainings.flatMap((t) => t.groups.map((g) => ({ group_id: groupId.get(g.key), rotation: g.rotation.map(up), per_session: g.perSession }))),
  );
  await insert(
    "INSERT INTO regular_coach (group_id, training_time_id, person_id) SELECT group_id, training_time_id, person_id FROM jsonb_to_recordset($1) AS x(group_id uuid, training_time_id uuid, person_id uuid)",
    d.regularCoaches.flatMap((rc) => {
      const t = timeOf(groupTraining.get(rc.group)!, rc.weekday);
      return t ? rc.coaches.map((p) => ({ group_id: groupId.get(rc.group), training_time_id: t.id, person_id: personId.get(p) })) : [];
    }),
  );
  await insert("INSERT INTO calendar_entry (from_date, to_date, label, kind, no_training) SELECT from_date, to_date, label, kind, no_training FROM jsonb_to_recordset($1) AS x(from_date date, to_date date, label text, kind text, no_training boolean)", d.calendar.map((e) => ({ from_date: e.from, to_date: e.to, label: e.label, kind: e.kind, no_training: e.noTraining })));

  // One session per training and date, and one group session per spreadsheet row.
  const sessions = new Map<string, { id: string; training_id: string; training_time_id: string; date: string; start_time: string; end_time: string; facility_id: string }>();
  // The spreadsheet plans coaches during holidays; a noTraining entry means no session on that date.
  const held = d.trainings.filter((o) => !d.calendar.some((e) => e.noTraining && e.from <= o.date && o.date <= e.to));
  const groupSessions = held.map((o) => {
    const training = groupTraining.get(o.group)!;
    const t = timeOf(training, isoWeekday(o.date));
    if (!t) throw new Error(`Seed: ${training} has no training time on ${o.date}`);
    const key = `${training}|${o.date}`;
    if (!sessions.has(key)) sessions.set(key, { id: randomUUID(), training_id: trainingId.get(training)!, training_time_id: t.id, date: o.date, start_time: t.startTime, end_time: t.endTime, facility_id: hallId.get(t.hall)! });
    return { id: randomUUID(), session_id: sessions.get(key)!.id, group_id: groupId.get(o.group), resources: o.disciplines.map(up), o };
  });
  await insert(
    "INSERT INTO session (id, training_id, training_time_id, date, start_time, end_time, facility_id) SELECT id, training_id, training_time_id, date, start_time::time, end_time::time, facility_id FROM jsonb_to_recordset($1) AS x(id uuid, training_id uuid, training_time_id uuid, date date, start_time text, end_time text, facility_id uuid)",
    [...sessions.values()],
  );
  await insert(
    "INSERT INTO group_session (id, session_id, group_id, resources) SELECT id, session_id, group_id, ARRAY(SELECT jsonb_array_elements_text(resources)) FROM jsonb_to_recordset($1) AS x(id uuid, session_id uuid, group_id uuid, resources jsonb)",
    groupSessions.map(({ o, ...g }) => g),
  );
  const slots = groupSessions.flatMap((g) => {
    const n = Math.max(groupNeed.get(g.o.group) ?? 0, g.o.coaches.length);
    return Array.from({ length: n }, (_, i) => {
      const p = g.o.coaches[i];
      return { group_session_id: g.id, person_id: p ? personId.get(p) : null, origin: p ? "regular" : null };
    });
  });
  await insert("INSERT INTO coach_slot (group_session_id, person_id, origin) SELECT group_session_id, person_id, origin FROM jsonb_to_recordset($1) AS x(group_session_id uuid, person_id uuid, origin text)", slots);
  await insert("INSERT INTO absence (person_id, date, kind) SELECT person_id, date, kind FROM jsonb_to_recordset($1) AS x(person_id uuid, date date, kind text)", d.absences.map((a) => ({ person_id: personId.get(a.person), date: a.date, kind: a.kind })));
  return new Map(d.people.map((p) => [p.name, personId.get(p.key)!]));
}

/** Dev and test only (loadSheet alone is what bootstrap uses): invented gymnasts per group name. The coaches and the spreadsheet's group-less gymnasts are linked instead of duplicated; any other equal name becomes a new person. */
async function loadGymnasts(c: pg.PoolClient) {
  let first: { id: string; name: string; groupId: string; group: string } | undefined;
  const d: Record<string, string[]> = JSON.parse(readFileSync(seedFile("gymnasts.json"), "utf8"));
  for (const [group, names] of Object.entries(d)) {
    const g = (await c.query("SELECT g.id, CASE WHEN t.name LIKE 'Turnerinnen%' THEN 'Ti' ELSE 'Tu' END AS section FROM training_group g JOIN training t ON t.id = g.training_id WHERE g.name = $1", [group])).rows[0];
    if (!g) throw new Error(`Seed: gymnasts.json names the unknown group ${group}`);
    for (const name of names) {
      const linked = await c.query("UPDATE person SET roles = CASE WHEN 'participant' = ANY(roles) THEN roles ELSE array_append(roles, 'participant') END WHERE name = $1 AND NOT EXISTS (SELECT 1 FROM participation WHERE person_id = person.id) AND (roles = '{participant}' OR name IN ('Urs', 'Timo')) RETURNING id", [name]);
      const id = linked.rowCount ? linked.rows[0].id : (await c.query("INSERT INTO person (name, roles, section) VALUES ($1, '{participant}', $2) RETURNING id", [name, g.section])).rows[0].id;
      await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, g.id]);
      first ??= { id, name, groupId: g.id, group };
    }
  }
  return first!;
}

/** Dev and test only: one valid K5 routine on floor (Boden) for the first gymnast, one mixed list for the first group, two hints on element 123 (texts from `design/03-wireframes/Element.dc.html`). */
async function loadElementLists(c: pg.PoolClient, first: { id: string; name: string; groupId: string; group: string }) {
  const who = async (name: string) => (await c.query("SELECT id FROM person WHERE name = $1 AND 'coach' = ANY(roles)", [name])).rows[0].id;
  const by = await who("Karin");
  const add = async (kind: string, name: string, apparatus: string | null, category: string | null, ids: number[], assignee: "person_id" | "group_id", to: string) => {
    const id = (await c.query("INSERT INTO packet_getu_element_list (kind, name, apparatus, category, updated_by) VALUES ($1, $2, $3, $4, $5) RETURNING id", [kind, name, apparatus, category, by])).rows[0].id;
    await c.query("INSERT INTO packet_getu_element_list_item (list_id, position, element_id) SELECT $1, ord, e FROM unnest($2::int[]) WITH ORDINALITY AS t(e, ord)", [id, ids]);
    await c.query(`INSERT INTO packet_getu_element_list_assignee (list_id, ${assignee}) VALUES ($1, $2)`, [id, to]);
  };
  await add("routine", `Boden K5 – ${first.name}`, "BO", "K5", [2, 16, 38, 5, 12, 70], "person_id", first.id);
  await add("list", `${first.group} – aktuell im Training`, null, null, [2, 16, 38, 5, 12, 70, 123, 611], "group_id", first.groupId);
  const hint = "INSERT INTO packet_getu_element_hint (element_id, author_id, body, created_at) VALUES (123, $1, $2, clock_timestamp())";
  await c.query(hint, [by, "**Häufigster Fehler:** Hände zu spät aufsetzen, dann rollt das Kind über den Kopf.\n\n- Hände schon im Stand neben die Ohren, Daumen zum Ohr\n- Erst auf schiefer Ebene, dann flach"]);
  await c.query(hint, [await who("Lea"), "Ab K3 *Arme gestreckt*: mit Rolle rückwärts zum Liegestütz üben, bevor die gestreckte Variante kommt."]);
}
