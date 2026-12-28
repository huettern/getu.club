import type { FastifyInstance } from "fastify";
import { auth } from "./auth.js";
import { RESOURCES } from "./codes.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { getSeason } from "./season.js";
import { zurichToday } from "./clock.js";
import { addDays } from "./plan.js";
import { checkCt, ctProp, idTaken } from "./sealed.js";

// Contests, their gymnasts and grades (ADR 0019). Name, category and grade are sealed only: the server stores and returns the ciphertexts and ranks nothing.

const uuid = { type: "string", format: "uuid" };
const codes = { type: "array", minItems: 1, maxItems: 20, items: { type: "string", pattern: "^[A-Z]{1,8}$" } };
const status = { type: "string", enum: ["planned", "live", "closed"] };
const bad = () => new HttpError(400, "validation");
const notFound = () => new HttpError(404, "not_found");
const known = new Set(RESOURCES.map((r) => r.code));
const unique = (a: string[]) => new Set(a).size === a.length;
/** Microsecond timestamps: they are the `ETag`, and a write less than a millisecond after another must still change it. */
const STAMP = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Contests with their entries (all, or only `personId`'s) and grades, as the contract's `Contest`. `where` and `args` select the contests (alias `c`). */
async function load(c: Q, where: string, args: unknown[], personId?: string) {
  const contests = (await c.query(`SELECT c.id, c.packet, b64u(c.name_ct) AS "nameCt", to_char(c.date, 'YYYY-MM-DD') AS date, c.disciplines, c.status, ${STAMP("c.updated_at")} AS "updatedAt" FROM contest c WHERE ${where} ORDER BY c.date, c.id`, args)).rows;
  const ids = contests.map((x) => x.id);
  const entries = (await c.query(`SELECT e.id, e.contest_id, e.person_id AS "personId", b64u(e.category_ct) AS "categoryCt", e.disciplines FROM contest_entry e WHERE e.contest_id = ANY($1) AND ($2::uuid IS NULL OR e.person_id = $2) ORDER BY e.id`, [ids, personId ?? null])).rows;
  const scores = (await c.query(`SELECT s.id, s.entry_id, s.discipline, b64u(s.value_ct) AS "valueCt", ${STAMP("s.updated_at")} AS "updatedAt" FROM contest_score s WHERE s.entry_id = ANY($1) ORDER BY s.discipline`, [entries.map((e) => e.id)])).rows;
  return contests.map((x) => ({ ...x, entries: entries.filter((e) => e.contest_id === x.id).map(({ contest_id, ...e }) => ({ ...e, scores: scores.filter((s) => s.entry_id === e.id).map(({ entry_id, ...s }) => s) })) }));
}
const one = async (c: Q, id: string) => {
  const x = (await load(c, "c.id = $1", [id]))[0];
  if (!x) throw notFound();
  return x;
};
const touch = (c: Q, id: string) => c.query("UPDATE contest SET updated_at = now() WHERE id = $1", [id]);
/** The contest row, locked so concurrent writes of one contest queue up; 404 when it is not in this club. */
const lock = async (c: Q, id: string) => {
  const x = (await c.query("SELECT id, status, disciplines FROM contest WHERE id = $1 FOR UPDATE", [id])).rows[0];
  if (!x) throw notFound();
  return x as { id: string; status: string; disciplines: string[] };
};
/** Each discipline once and each a code of the packet. */
const checkCodes = (d: string[]) => { if (!unique(d) || d.some((x) => !known.has(x))) throw bad(); };

/** The current season of the club: from its latest start up to the day before the next. */
async function currentSeason(c: Q) {
  const s = await getSeason(c), today = zurichToday(), y = Number(today.slice(0, 4));
  const at = (year: number) => `${year}-${String(s.startMonth).padStart(2, "0")}-${String(s.startDay).padStart(2, "0")}`;
  const from = at(today >= at(y) ? y : y - 1);
  return { from, to: addDays(at(Number(from.slice(0, 4)) + 1), -1) };
}

export function contestRoutes(api: FastifyInstance, db: Db) {
  const coach = { preValidation: auth(db, "coach") };
  const head = { preValidation: auth(db, "head_coach") };

  api.get("/contests", { ...coach, schema: { querystring: { type: "object", properties: { all: { enum: ["true"] }, from: { type: "string", format: "date" }, to: { type: "string", format: "date" }, personId: uuid } } } }, async (req) => {
    const q = req.query as { all?: string; from?: string; to?: string; personId?: string };
    return tx(db, async (c) => {
      if (q.all) {
        if (q.from || q.to || q.personId) throw bad();
        return load(c, "true", []);
      }
      if (q.personId) {
        if (q.from || q.to) throw bad();
        return load(c, "EXISTS (SELECT 1 FROM contest_entry e WHERE e.contest_id = c.id AND e.person_id = $1)", [q.personId], q.personId);
      }
      if (!q.from !== !q.to) throw bad();
      const { from, to } = q.from ? { from: q.from, to: q.to! } : await currentSeason(c);
      if (to < from || to > addDays(from, 400)) throw bad();
      return load(c, "c.date BETWEEN $1 AND $2", [from, to]);
    });
  });

  api.post("/contests", { ...head, schema: { body: { type: "object", additionalProperties: false, required: ["id", "nameCt", "date", "disciplines"], properties: { id: uuid, nameCt: ctProp, date: { type: "string", format: "date" }, disciplines: codes, status } } } }, async (req, reply) => {
    const b = req.body as { id: string; nameCt: string; date: string; disciplines: string[]; status?: string };
    const packet = req.packets?.[0];
    if (!packet) throw bad();
    checkCodes(b.disciplines);
    const out = await tx(db, async (c) => {
      const ct = await checkCt(c, "contest.name", b.nameCt);
      await idTaken(() => c.query("INSERT INTO contest (id, packet, date, disciplines, status, name_ct) VALUES ($1, $2, $3, $4, $5, $6)", [b.id, packet, b.date, b.disciplines, b.status ?? "planned", ct]));
      return one(c, b.id);
    });
    reply.status(201);
    return out;
  });

  api.get("/contests/:id", coach, async (req, reply) => {
    const { id } = req.params as { id: string };
    return tx(db, async (c) => {
      const stamp = (await c.query(`SELECT ${STAMP("updated_at")} AS s FROM contest WHERE id = $1`, [id])).rows[0]?.s;
      if (!stamp) throw notFound();
      const etag = `"${stamp}"`;
      reply.header("ETag", etag).header("Cache-Control", "private, no-cache");
      if ((req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) return reply.code(304).send();
      return one(c, id);
    });
  });

  api.patch("/contests/:id", { ...head, schema: { body: { type: "object", additionalProperties: false, properties: { nameCt: ctProp, date: { type: "string", format: "date" }, disciplines: codes, status } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { nameCt?: string; date?: string; disciplines?: string[]; status?: string };
    if (b.disciplines) checkCodes(b.disciplines);
    return tx(db, async (c) => {
      await lock(c, id);
      if (b.nameCt) await c.query("UPDATE contest SET name_ct = $2 WHERE id = $1", [id, await checkCt(c, "contest.name", b.nameCt)]);
      if (b.date) await c.query("UPDATE contest SET date = $2 WHERE id = $1", [id, b.date]);
      if (b.status) await c.query("UPDATE contest SET status = $2 WHERE id = $1", [id, b.status]);
      if (b.disciplines) {
        await c.query("UPDATE contest SET disciplines = $2 WHERE id = $1", [id, b.disciplines]);
        // A removed discipline deletes its grades from every entry; an entry left with none gets all of the new list.
        await c.query("DELETE FROM contest_score WHERE entry_id IN (SELECT id FROM contest_entry WHERE contest_id = $1) AND discipline <> ALL($2)", [id, b.disciplines]);
        await c.query("UPDATE contest_entry SET disciplines = COALESCE(NULLIF(ARRAY(SELECT d FROM unnest(disciplines) WITH ORDINALITY u(d, o) WHERE d = ANY($2) ORDER BY o), '{}'), $2) WHERE contest_id = $1", [id, b.disciplines]);
      }
      await touch(c, id);
      return one(c, id);
    });
  });

  api.delete("/contests/:id", head, async (req, reply) => {
    if (!(await db.query("DELETE FROM contest WHERE id = $1", [(req.params as { id: string }).id])).rowCount) throw notFound();
    reply.status(204);
  });

  type Item = { id: string; personId: string; categoryCt: string; disciplines?: string[]; added?: boolean };
  const itemProps = { id: uuid, personId: uuid, categoryCt: ctProp, disciplines: codes };
  const listOf = (properties: object) => ({ type: "array", maxItems: 500, items: { type: "object", additionalProperties: false, required: ["id", "personId", "categoryCt"], properties } });
  const entryList = listOf(itemProps);
  /** Writes entries of a contest. `change` null (`PUT`): `items` is the whole list. Else (`PATCH`): only `items` are written and only `change.remove` lose their entry. */
  const setEntries = (id: string, items: Item[], change: { remove: string[]; dropGrades?: boolean } | null) => {
    if (!unique(items.map((i) => i.personId)) || !unique(items.map((i) => i.id)) || items.some((i) => i.disciplines && !unique(i.disciplines))) throw bad();
    if (change && items.some((i) => change.remove.includes(i.personId))) throw bad();
    return tx(db, async (c) => {
      const contest = await lock(c, id);
      if (items.some((i) => i.disciplines?.some((d) => !contest.disciplines.includes(d)))) throw bad();
      const stored = new Map((await c.query("SELECT id, person_id, disciplines FROM contest_entry WHERE contest_id = $1", [id])).rows.map((r) => [r.person_id as string, r as { id: string; disciplines: string[] }]));
      // Before the person check: a changed entry whose person somebody removed meanwhile is stale, whatever happened to the person.
      for (const i of items) {
        const old = stored.get(i.personId);
        if (old ? old.id !== i.id : change && !i.added) throw new HttpError(409, "list_stale");
      }
      const people = items.map((i) => i.personId);
      if (people.length && (await c.query("SELECT count(*)::int AS n FROM person WHERE id = ANY($1) AND 'participant' = ANY(roles)", [people])).rows[0].n !== people.length) throw bad();
      // A grade goes only when the request says so. `PUT` cannot say it: only web tabs loaded before `PATCH` existed send it, so their list counts as stale.
      const gradeLoss = () => new HttpError(409, change ? "grades_exist" : "list_stale");
      const gone = `e.contest_id = $1 AND e.person_id ${change ? "= ANY" : "<> ALL"}($2)`, args = [id, change ? change.remove : people];
      if (!change?.dropGrades && (await c.query(`SELECT 1 FROM contest_score s JOIN contest_entry e ON e.id = s.entry_id WHERE ${gone} LIMIT 1`, args)).rowCount) throw gradeLoss();
      await c.query(`DELETE FROM contest_entry e WHERE ${gone}`, args);
      for (const i of items) {
        const old = stored.get(i.personId);
        const ct = await checkCt(c, "contest_entry.category", i.categoryCt), d = i.disciplines ?? (change && old ? old.disciplines : contest.disciplines);
        if (old) {
          await c.query("UPDATE contest_entry SET category_ct = $2, disciplines = $3 WHERE id = $1", [i.id, ct, d]);
          const lost = (await c.query("DELETE FROM contest_score WHERE entry_id = $1 AND discipline <> ALL($2)", [i.id, d])).rowCount;
          // The throw rolls the whole request back, the deletion too.
          if (lost && !change?.dropGrades) throw gradeLoss();
        } else await idTaken(() => c.query("INSERT INTO contest_entry (id, contest_id, person_id, disciplines, category_ct) VALUES ($1, $2, $3, $4, $5)", [i.id, id, i.personId, d, ct]));
      }
      // Entries not named count towards the list's maximum too.
      if ((await c.query("SELECT count(*)::int AS n FROM contest_entry WHERE contest_id = $1", [id])).rows[0].n > entryList.maxItems) throw bad();
      await touch(c, id);
      return one(c, id);
    });
  };

  api.put("/contests/:id/entries", { ...head, schema: { body: entryList } }, async (req) => setEntries((req.params as { id: string }).id, req.body as Item[], null));

  api.patch("/contests/:id/entries", { ...head, schema: { body: { type: "object", additionalProperties: false, required: ["upsert", "remove"], properties: { upsert: listOf({ ...itemProps, added: { type: "boolean" } }), remove: { type: "array", maxItems: 500, items: uuid }, dropGrades: { type: "boolean" } } } } }, async (req) => {
    const { upsert, ...change } = req.body as { upsert: Item[]; remove: string[]; dropGrades?: boolean };
    return setEntries((req.params as { id: string }).id, upsert, change);
  });

  /** The write checks of both score routes, in the contract's order: 404, then 409 `contest_not_live` for a plain coach, then 400 for a discipline the entry does not have. */
  const target = async (c: Q, req: any) => {
    const { id, personId, discipline } = req.params as { id: string; personId: string; discipline: string };
    const contest = await lock(c, id);
    const entry = (await c.query("SELECT id, disciplines FROM contest_entry WHERE contest_id = $1 AND person_id = $2", [id, personId])).rows[0];
    if (!entry) throw notFound();
    if (contest.status !== "live" && !req.user.roles.some((r: string) => r === "head_coach" || r === "club_admin")) throw new HttpError(409, "contest_not_live");
    if (!entry.disciplines.includes(discipline)) throw bad();
    return { id, discipline, entryId: entry.id as string };
  };
  const path = "/contests/:id/entries/:personId/scores/:discipline";

  api.put(path, { ...coach, schema: { body: { type: "object", additionalProperties: false, required: ["id", "valueCt"], properties: { id: uuid, valueCt: ctProp, expectedValueCt: { ...ctProp, type: ["string", "null"] } } } } }, async (req) => {
    const b = req.body as { id: string; valueCt: string; expectedValueCt?: string | null };
    return tx(db, async (c) => {
      const t = await target(c, req);
      const ct = await checkCt(c, "contest_score.value", b.valueCt);
      const old = await read(c, t);
      // The server cannot open a grade, so the base is the envelope as read. A retry of a save that arrived finds its own value and passes.
      const now = old?.valueCt ?? null;
      if (b.expectedValueCt !== undefined && now !== b.expectedValueCt && now !== b.valueCt) throw new HttpError(409, "list_stale", undefined, { current: old ?? null });
      if (old && old.id !== b.id) throw new HttpError(409, "list_stale");
      if (old) await c.query("UPDATE contest_score SET value_ct = $2, updated_at = now() WHERE id = $1", [b.id, ct]);
      else await idTaken(() => c.query("INSERT INTO contest_score (id, entry_id, discipline, value_ct) VALUES ($1, $2, $3, $4)", [b.id, t.entryId, t.discipline, ct]));
      await touch(c, t.id);
      return read(c, t);
    });
  });

  /** The stored grade of one place, locked. */
  const read = async (c: Q, t: { entryId: string; discipline: string }) => (await c.query(`SELECT id, discipline, b64u(value_ct) AS "valueCt", ${STAMP("updated_at")} AS "updatedAt" FROM contest_score WHERE entry_id = $1 AND discipline = $2 FOR UPDATE`, [t.entryId, t.discipline])).rows[0];

  api.delete(path, { ...coach, schema: { querystring: { type: "object", properties: { expectedValueCt: ctProp } } } }, async (req, reply) => {
    const { expectedValueCt } = req.query as { expectedValueCt?: string };
    await tx(db, async (c) => {
      const t = await target(c, req);
      const old = expectedValueCt === undefined ? undefined : await read(c, t);
      if (old && old.valueCt !== expectedValueCt) throw new HttpError(409, "list_stale", undefined, { current: old });
      if ((await c.query("DELETE FROM contest_score WHERE entry_id = $1 AND discipline = $2", [t.entryId, t.discipline])).rowCount) await touch(c, t.id);
    });
    reply.status(204);
  });
}
