import { readFileSync } from "node:fs";
import type { Q } from "./db.js";
import { isV2 } from "./codes.js";
import { HttpError } from "./errors.js";
import { packets } from "./packets.js";

// Sealed fields on the server (ADR 0020 decisions 4 to 6, crypto spec §5): the field registry, the envelope check every ciphertext passes before it is stored, and the two-admin gate.
// The server never opens an envelope and cannot check its `ad`; clients open every ciphertext they built before they send it (spec §6.4).

type Map1 = { scope: number; table: string; column: string; sealed_column: string; bidx_column?: string };
/** The fixed names and scopes of crypto spec §5, from the file the clients' vectors use. */
const MAP = (JSON.parse(readFileSync(new URL("../../../crypto/vectors/v1/fields-map.json", import.meta.url), "utf8")).fields as Map1[]).map((f) => ({ ...f, field: `${f.table}.${f.column}` }));

/** What a reseal needs of one field: the rows (`from`, alias `t`, with a uuid `t.id`), the value to seal (`plain`, text or json, null when there is none; absent for a field that is sealed only) and the sealed column. `fmt` turns the SQL value into the text the client seals. */
export type FieldSpec = { field: string; from: string; plain?: string; ct: string; where?: string; fmt?: (v: any) => string };

const text = (table: string, column: string): FieldSpec => ({ field: `${table}.${column}`, from: `${table} t`, plain: `t.${column}`, ct: `${column}_ct` });
const ids = (v: string[]) => [...new Set(v)].sort();
/** Pay rates are integer Rappen in the canonical JSON of spec §5. */
const rates = (v: Record<string, number>) => JSON.stringify({ fahrt: Math.round(v.fahrt * 100), hilfsleiter: Math.round(v.hilfsleiter * 100), leiter: Math.round(v.leiter * 100) });
const present = "COALESCE((SELECT json_agg(a.person_id) FROM attendance a WHERE a.date = t.date AND a.group_id = t.group_id AND a.session_id IS NOT DISTINCT FROM t.session_id), '[]'::json)";

const CORE: FieldSpec[] = [
  ...["training.name", "training_group.name", "training_group.level", "facility.name", "calendar_entry.label", "person.first_name", "person.last_name", "person.coach_function", "person.js_number",
    "attendance_leader.function", "js_course_function.function", "js_course.name", "js_course.nds_number", "js_course.place"].map((f) => text(...(f.split(".") as [string, string]))),
  { field: "attendance_group.present", from: "attendance_group t", plain: present, ct: "present_ct", fmt: (v: string[]) => JSON.stringify(ids(v)) },
  { field: "setting.value", from: "setting t", plain: "t.value", ct: "value_ct", where: "t.key = 'payRates'", fmt: rates },
  // Sealed only (ADR 0019 amendment 7): no plaintext column, so the reseal only moves old epochs.
  { field: "contest.name", from: "contest t", ct: "name_ct" },
  { field: "contest_entry.category", from: "contest_entry t", ct: "category_ct" },
  { field: "contest_score.value", from: "contest_score t", ct: "value_ct" },
];

/** The registry: the spec of every field of the map, the core's and the packets' (a packet registers its own through `sealedFields`). A field without a map entry, or a map entry without a spec, stops the start. */
export const SPECS: (FieldSpec & { scope: number; bidx?: string })[] = [...CORE, ...Object.values(packets).flatMap((p) => p.sealedFields)].map((s) => {
  const m = MAP.find((f) => f.field === s.field);
  if (!m || m.sealed_column !== s.ct) throw new Error(`Refusing to start: sealed field ${s.field} is not in crypto/vectors/v1/fields-map.json`);
  return { ...s, scope: m.scope, bidx: m.bidx_column };
});
if (SPECS.length !== MAP.length) throw new Error("Refusing to start: a field of crypto/vectors/v1/fields-map.json has no spec");
const BY = new Map(SPECS.map((s) => [s.field, s]));
export const specOf = (field: string) => BY.get(field);

/** Club admins with an account key and a wrap of the current `people` epoch (crypto spec §7). */
export const keyedAdmins = async (q: Q) => (await q.query(
  `SELECT count(DISTINCT p.account_id)::int AS n FROM person p JOIN account_key k ON k.account_id = p.account_id
     JOIN club_scope s ON s.scope = 2 JOIN club_key_wrap w ON w.scope = 2 AND w.epoch = s.epoch AND w.account_id = p.account_id
    WHERE 'club_admin' = ANY(p.roles)`)).rows[0].n as number;

const bad = () => new HttpError(400, "validation");

/** The envelope as bytes: base64url in its one spelling, 78 bytes (header 30, padded minimum 32, tag 16) to 64 KiB. */
export const sealedBytes = (s: string) => {
  const b = Buffer.from(s, "base64url");
  if (b.toString("base64url") !== s || b.length < 78 || b.length > 65536) throw bad();
  return b;
};

/**
 * The check every ciphertext passes before it is stored (ADR 0020 decision 5): suite 1, the field's scope, then, in the club's transaction `c`, the two-admin gate for `people` and `js` values (409 `key_setup_required`) and the scope's current epoch (409 `key_epoch_stale`).
 * The shared lock lasts to the end of the transaction, so a rotation and the reseal that deletes the old epoch's wraps (exclusive lock) never run beside a write that checked the old epoch.
 */
export async function checkCt(c: Q, field: string, ct: string): Promise<Buffer> {
  const f = BY.get(field)!;
  const b = sealedBytes(ct);
  if (b[0] !== 1 || b[1] !== f.scope) throw bad();
  await c.query("SELECT pg_advisory_xact_lock_shared(hashtext('club_keys:' || current_setting('app.club_id')))");
  if (f.scope !== 1 && (await keyedAdmins(c)) < 2) throw new HttpError(409, "key_setup_required");
  const cur = (await c.query("SELECT epoch FROM club_scope WHERE scope = $1", [f.scope])).rows[0]?.epoch as number | undefined;
  if (cur === undefined || b.readUInt32BE(2) !== cur) throw new HttpError(409, "key_epoch_stale");
  return b;
}

/**
 * The `Ct` properties of one write: `pairs` are [plaintext key, `Ct` key, field]. A `Ct` sent as null counts as absent; a `Ct` without its plaintext (absent, null or empty) is 400. Each other `Ct` is checked and replaced in `b` by its bytes, ready for the SQL;
 * a `Ct` that is absent stays out. With any `Ct` a create also needs the client-chosen `id` (`needId`). Returns whether any `Ct` is there.
 */
export async function sealedBody(c: Q, b: Record<string, any>, pairs: [string, string, string][], needId = false): Promise<boolean> {
  let any = false;
  for (const [plain, ct, field] of pairs) {
    if (b[ct] === null) delete b[ct];
    if (b[ct] === undefined) continue;
    if (b[plain] === undefined || b[plain] === null || b[plain] === "") throw bad();
    b[ct] = await checkCt(c, field, b[ct]);
    any = true;
  }
  if (any && needId && !b.id) throw bad();
  return any;
}

/** The constraints on an `id` column that a client-chosen id can break; a composite key (a race on `setting`'s club and key) is not one of them. */
const ID_CONSTRAINTS = new Set([...["training", "training_group", "facility", "calendar_entry", "calendar_feed", "person", "js_course", "packet_getu_element_hint", "packet_getu_element_list"].map((t) => `${t}_pkey`),
  ...["attendance_group", "attendance_leader", "js_course_function", "setting", "packet_getu_element_list_item"].map((t) => `${t}_id_key`),
  ...["coach_slot", "contest", "contest_entry", "contest_score"].map((t) => `${t}_pkey`)]);
/** 409 `id_taken` for a client-chosen id that is used already, in this club or another (the id columns are unique across clubs); `fn` is a plain INSERT, never an upsert by id. */
export const idTaken = async <T>(fn: () => Promise<T>) => {
  try { return await fn(); } catch (e: any) { throw e.code === "23505" && ID_CONSTRAINTS.has(e.constraint) ? new HttpError(409, "id_taken") : e; }
};

/** A `Ct` property of a v2 request body. */
export const ctProp = { type: "string", minLength: 104, maxLength: 87382, pattern: "^[A-Za-z0-9_-]+$" };
/** SQL select-list part with the sealed columns as `<name>Ct` properties in base64url (`b64u` of migration 046), for a v2 request only; v1 answers stay as they were. `cols` are `alias.column_ct`. */
export const ctCols = (...cols: string[]) => (isV2() ? cols.map((c) => `, b64u(${c}) AS "${c.split(".").pop()!.replace(/_(\w)/g, (_, x) => x.toUpperCase())}"`).join("") : "");
/** The blind index of a J+S number (crypto spec §5.1): 32 bytes, base64url. */
export const bidxProp = { type: "string", minLength: 43, maxLength: 43, pattern: "^[A-Za-z0-9_-]+$" };

/** The `Ct` properties of a person write (create, or the PATCH of people and participants); the J+S number's blind index comes and goes with its `Ct` (400 `validation` otherwise) and ends up as bytes in `b`. */
export async function sealedPerson(c: Q, b: Record<string, any>) {
  await sealedBody(c, b, [["firstName", "firstNameCt", "person.first_name"], ["lastName", "lastNameCt", "person.last_name"], ["coachFunction", "coachFunctionCt", "person.coach_function"], ["jsNumber", "jsNumberCt", "person.js_number"]]);
  if ((b.jsNumberCt === undefined) !== (b.jsNumberBidx === undefined)) throw bad();
  if (b.jsNumberBidx !== undefined) b.jsNumberBidx = fixed32(b.jsNumberBidx);
}
/** 32 bytes from their canonical base64url spelling. */
export const fixed32 = (s: string) => {
  const x = Buffer.from(s, "base64url");
  if (x.length !== 32 || x.toString("base64url") !== s) throw bad();
  return x;
};
