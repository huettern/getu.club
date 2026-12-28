import type { FastifyInstance } from "fastify";
import { audit } from "./audit.js";
import { auth } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { field } from "./nds.js";
import { isV2 } from "./codes.js";
import { isV2Api } from "./edge.js";
import { ctProp, idTaken, sealedBody } from "./sealed.js";

// Coach pay: each Einsatz (one person's assignment on one date) comes from the saved Leitung per group; the rates are one club setting.

const date = { type: "string", format: "date" };
const MAX_DAYS = 400;
const MAX_RATE = 100000;

export type Rates = { leiter: number; hilfsleiter: number; fahrt: number };
export const NO_RATES: Rates = { leiter: 0, hilfsleiter: 0, fahrt: 0 };
export type Fn = "leiter" | "hilfsleiter";
/** A leader row of a saved group with what the pure function needs: the group's planned start time that date (null: none) and the day's kind and duration. */
export type LeaderRow = { date: string; personId: string; name: string; groupId: string; groupName: string; function: Fn; time: string | null; kind: string; durationMin: number | null };
export type Einsatz = { personId: string; name: string; date: string; kind: string; time: string | null; durationMin: number | null; groups: { id: string; name: string }[]; function: Fn; drove: boolean };
export type Counts = { leiter: number; hilfsleiter: number; fahrten: number };

const cents = (n: number) => Math.round(n * 100);
const chf = (c: number) => (c / 100).toFixed(2);
const byName = (a: string, b: string) => a.localeCompare(b, "de");

/**
 * One Einsatz per person, date and distinct planned start time (Training days; groups without a plan share one «no time» Einsatz that date),
 * and one per person and date on every other kind of day. The function is the stored one, and `leiter` wins within an Einsatz. A Fahrt (a trip with a driver) is a driver row on a Wettkampf (competition) day.
 */
export function einsaetze(leaders: LeaderRow[], drivers: { date: string; personId: string }[]): Einsatz[] {
  const m = new Map<string, Einsatz>();
  for (const r of leaders) {
    const training = r.kind === "Training";
    const key = [r.personId, r.date, training ? r.time ?? "" : ""].join("|");
    let e = m.get(key);
    if (!e) m.set(key, (e = { personId: r.personId, name: r.name, date: r.date, kind: r.kind, time: training ? r.time : null, durationMin: r.durationMin, groups: [], function: r.function, drove: false }));
    if (!e.groups.some((g) => g.id === r.groupId)) e.groups.push({ id: r.groupId, name: r.groupName });
    if (r.function === "leiter") e.function = "leiter";
  }
  const drove = new Set(drivers.map((d) => `${d.personId}|${d.date}`));
  return [...m.values()]
    .map((e) => ({ ...e, groups: e.groups.sort((a, b) => byName(a.name, b.name)), drove: e.kind === "Wettkampf" && drove.has(`${e.personId}|${e.date}`) }))
    .sort((a, b) => byName(a.name, b.name) || a.personId.localeCompare(b.personId) || a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
}

export const count = (es: Einsatz[]): Counts => ({ leiter: es.filter((e) => e.function === "leiter").length, hilfsleiter: es.filter((e) => e.function === "hilfsleiter").length, fahrten: es.filter((e) => e.drove).length });
/** Amount in Swiss francs (CHF): count times rate, rounded to two decimals, summed in cents. */
export const total = (c: Counts, r: Rates) => (c.leiter * cents(r.leiter) + c.hilfsleiter * cents(r.hilfsleiter) + c.fahrten * cents(r.fahrt)) / 100;

/** One row per person with an Einsatz (sorted by name) and the sums. */
export function computePay(es: Einsatz[], r: Rates) {
  const by = new Map<string, Einsatz[]>();
  for (const e of es) by.set(e.personId, [...(by.get(e.personId) ?? []), e]);
  const rows = [...by.values()].map((p) => ({ person: { id: p[0].personId, name: p[0].name }, ...count(p), total: 0 }));
  for (const row of rows) row.total = total(row, r);
  rows.sort((a, b) => byName(a.person.name, b.person.name) || a.person.id.localeCompare(b.person.id));
  const sum = rows.reduce((s, x) => ({ leiter: s.leiter + x.leiter, hilfsleiter: s.hilfsleiter + x.hilfsleiter, fahrten: s.fahrten + x.fahrten }), { leiter: 0, hilfsleiter: 0, fahrten: 0 });
  return { rows, sum: { ...sum, total: total(sum, r) } };
}

/**
 * The export follows the contract: CSV with `;` as separator, a byte order mark (BOM) at the start and CRLF (carriage return and line feed) line ends; plain amounts («3000.00») so Excel reads numbers. Then the Einsätze per person.
 * `full`: the people's full names by id; the file leaves the app, so it shows them instead of the display names.
 */
export function buildPayCsv(es: Einsatz[], r: Rates, from: string, to: string, full = new Map<string, string>()) {
  const { rows, sum } = computePay(es, r);
  const lines: string[][] = [
    [`Abrechnung ${from} bis ${to}`], [],
    ["Name", "Einsätze Leiter/in", "Ansatz Leiter/in", "Einsätze Hilfsleiter/in", "Ansatz Hilfsleiter/in", "Fahrten", "Ansatz Fahrt", "Total CHF"],
    ...rows.map((x) => [full.get(x.person.id) ?? x.person.name, x.leiter, chf(cents(r.leiter)), x.hilfsleiter, chf(cents(r.hilfsleiter)), x.fahrten, chf(cents(r.fahrt)), chf(cents(x.total))].map(String)),
    ["Total", sum.leiter, chf(cents(r.leiter)), sum.hilfsleiter, chf(cents(r.hilfsleiter)), sum.fahrten, chf(cents(r.fahrt)), chf(cents(sum.total))].map(String), [],
    ["Name", "Datum", "Tätigkeit", "Gruppen", "Zeit", "Dauer", "Als", "Fahrt"],
    ...es.map((e) => [full.get(e.personId) ?? e.name, e.date, e.kind, e.groups.map((g) => g.name).join(", "), e.time ?? "", e.durationMin?.toString() ?? "", e.function === "leiter" ? "Leiter/in" : "Hilfsleiter/in", e.drove ? "ja" : ""]),
  ];
  return "﻿" + lines.map((l) => l.map(field).join(";")).join("\r\n") + "\r\n";
}

export const getRates = async (q: Q): Promise<Rates> => ({ ...NO_RATES, ...(await q.query("SELECT value FROM setting WHERE key = 'payRates'")).rows[0]?.value });

/** Leader rows and drivers of a period from the saved Leitung (row-level security limits them to the club); a group saved as «niemand da» gives none. The start time is that of the Leitung's own session when it is planned; a day row or a row of a cancelled session takes the group's earliest planned session of the date. */
async function rows(q: Q, from: string, to: string, personId?: string) {
  const leaders = (await q.query(
    `SELECT to_char(l.date, 'YYYY-MM-DD') AS date, p.id AS "personId", p.name, g.id AS "groupId", g.name AS "groupName", l.function, l.id AS "rowId", l.session_id AS "sessionId", b64u(l.function_ct) AS "functionCt",
       to_char(pl.start_time, 'HH24:MI') AS time, COALESCE(d.kind, 'Training') AS kind,
       CASE WHEN COALESCE(d.kind, 'Training') = 'Training' THEN (extract(epoch FROM pl.end_time - pl.start_time) / 60)::int ELSE d.duration_min END AS "durationMin"
     FROM attendance_leader l JOIN person p ON p.id = l.person_id JOIN training_group g ON g.id = l.group_id
     LEFT JOIN attendance_day d ON d.date = l.date
     LEFT JOIN attendance_group ag ON ag.date = l.date AND ag.group_id = l.group_id AND ag.session_id IS NOT DISTINCT FROM l.session_id
     LEFT JOIN LATERAL (SELECT x.start_time, x.end_time FROM group_session gs JOIN session x ON x.id = gs.session_id WHERE gs.group_id = l.group_id AND x.date = l.date AND x.status = 'planned' AND gs.status = 'planned' ORDER BY COALESCE(x.id = l.session_id, false) DESC, x.start_time LIMIT 1) pl ON true
     WHERE l.date BETWEEN $1 AND $2 AND NOT COALESCE(ag.empty, false) AND ($3::uuid IS NULL OR l.person_id = $3)`,
    [from, to, personId ?? null],
  )).rows;
  const drivers = (await q.query(`SELECT to_char(date, 'YYYY-MM-DD') AS date, person_id AS "personId" FROM attendance_driver WHERE date BETWEEN $1 AND $2`, [from, to])).rows;
  return { leaders: leaders as (LeaderRow & { rowId: string; sessionId: string | null; functionCt: string | null })[], drivers: drivers as { date: string; personId: string }[] };
}
const load = async (q: Q, from: string, to: string, personId?: string) => { const r = await rows(q, from, to, personId); return einsaetze(r.leaders, r.drivers); };

export function payRoutes(api: FastifyInstance, db: Db) {
  const admin = { preValidation: auth(db, "club_admin") };
  const querystring = { type: "object", required: ["from", "to"], properties: { from: date, to: date } };
  const range = (req: { query: unknown }) => {
    const { from, to } = req.query as { from: string; to: string };
    if (from > to || (Date.parse(to) - Date.parse(from)) / 864e5 >= MAX_DAYS) throw new HttpError(400, "validation");
    return { from, to };
  };
  const rate = { type: "number", minimum: 0, maximum: MAX_RATE };

  /** v2 adds the stored row's `id` (null while the club has none) and `valueCt`. */
  const sealedRates = async (q: Q) => {
    const r = (await q.query("SELECT id, b64u(value_ct) AS ct FROM setting WHERE key = 'payRates'")).rows[0];
    return { ...(await getRates(q)), ...(isV2() && { id: r?.id ?? null, valueCt: r?.ct ?? null }) };
  };
  api.get("/pay/rates", admin, async () => sealedRates(db));

  api.put("/pay/rates", { ...admin, schema: { body: { type: "object", additionalProperties: false, required: ["leiter", "hilfsleiter", "fahrt"], properties: { leiter: rate, hilfsleiter: rate, fahrt: rate, ...(isV2Api(api) && { id: { type: ["string", "null"], format: "uuid" }, valueCt: { ...ctProp, type: ["string", "null"] } }) } } } }, async (req) => {
    const { id: cid, valueCt, ...b } = req.body as Rates & { id?: string | null; valueCt?: string | null };
    if (Object.values(b).some((v) => Math.abs(v * 100 - Math.round(v * 100)) > 1e-6)) throw new HttpError(400, "validation"); // Amounts have at most two decimals.
    const r: Rates = { leiter: cents(b.leiter) / 100, hilfsleiter: cents(b.hilfsleiter) / 100, fahrt: cents(b.fahrt) / 100 };
    return tx(db, async (c) => {
      const old = await getRates(c);
      const ct: Record<string, any> = { id: cid, valueCt, value: r };
      await sealedBody(c, ct, [["value", "valueCt", "setting.value"]], true);
      const row = (await c.query("SELECT id FROM setting WHERE key = 'payRates' FOR UPDATE")).rows[0];
      // A `Ct` names the stored row as read; a client id is for a club with no rates yet.
      if (ct.valueCt && row && ct.id !== row.id) throw new HttpError(409, "list_stale");
      // An upsert, so two first writes of a club cannot fail on the key; on a race the stored ciphertext is cleared when the `Ct`'s id is not the stored row's, so plaintext and ciphertext match.
      await idTaken(() => c.query("INSERT INTO setting (id, key, value, value_ct) VALUES (COALESCE($3::uuid, gen_random_uuid()), 'payRates', $1, $2) ON CONFLICT (club_id, key) DO UPDATE SET value = EXCLUDED.value, value_ct = CASE WHEN EXCLUDED.value_ct IS NULL THEN setting.value_ct WHEN setting.id = EXCLUDED.id THEN EXCLUDED.value_ct END", [r, ct.valueCt ?? null, ct.id ?? null]));
      const changed = (["leiter", "hilfsleiter", "fahrt"] as const).filter((k) => old[k] !== r[k]);
        if (changed.length) await audit(c, req.user!, "pay", "pay.rates", { fields: changed }); // Never the amounts.
      return sealedRates(c);
    });
  });

  api.get("/pay", { ...admin, schema: { querystring } }, async (req) => {
    const p = range(req), rates = await getRates(db);
    return { ...p, rates, ...computePay(await load(db, p.from, p.to), rates) };
  });

  // v2: the inputs of `einsaetze` with ids instead of names, so the web computes the pay itself from the sealed fields.
  if (isV2Api(api)) api.get("/pay/leaders", { ...admin, schema: { querystring } }, async (req) => {
    const p = range(req), r = await rows(db, p.from, p.to);
    return { ...p, leaders: r.leaders.map(({ name: _n, groupName: _g, ...l }) => l), drivers: r.drivers };
  });

  api.get("/pay.csv", { ...admin, schema: { querystring } }, async (req, reply) => {
    const p = range(req);
    reply.header("Content-Disposition", `attachment; filename="abrechnung-${p.from}-${p.to}.csv"`).type("text/csv; charset=utf-8");
    const full = new Map((await db.query("SELECT id, btrim(first_name || ' ' || last_name) AS n FROM person")).rows.map((x) => [x.id as string, x.n as string]));
    return buildPayCsv(await load(db, p.from, p.to), await getRates(db), p.from, p.to, full);
  });

  api.get("/pay/:personId", { ...admin, schema: { params: { type: "object", properties: { personId: { type: "string", format: "uuid" } } }, querystring } }, async (req) => {
    const p = range(req), id = (req.params as { personId: string }).personId;
    const person = (await db.query("SELECT id, name FROM person WHERE id = $1", [id])).rows[0];
    if (!person) throw new HttpError(404, "not_found");
    const rates = await getRates(db), rows = await load(db, p.from, p.to, id), counts = count(rows);
    return { person, ...p, rates, rows: rows.map(slim), counts, total: total(counts, rates) };
  });

  // Returns only the person's own data, never money.
  api.get("/me/einsaetze", { preValidation: auth(db, "coach"), schema: { querystring } }, async (req) => {
    const p = range(req), r = await rows(db, p.from, p.to, req.user!.id), es = einsaetze(r.leaders, r.drivers);
    // v2: the sealed copies of the Leitung rows each Einsatz was merged from (same merge key as `einsaetze`), so the client derives the function itself.
    const fns = (e: Einsatz) => r.leaders.filter((l) => l.date === e.date && (e.kind !== "Training" || l.time === e.time)).map(({ rowId, functionCt }) => ({ rowId, functionCt }));
    return { ...p, rows: es.map((e) => ({ ...slim(e), ...(isV2() && { leaderFunctions: fns(e) }) })), counts: count(es) };
  });
}

/** The Einsatz as the API contract shows it. The person is the caller's or the path's, so it is left out of the row. */
const slim = ({ personId: _p, name: _n, ...e }: Einsatz) => e;
