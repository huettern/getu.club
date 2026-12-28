import type { FastifyInstance } from "fastify";
import { audit } from "./audit.js";
import { auth } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { fromV1, isV2, rowToV1, toV1 } from "./codes.js";
import { isV2Api } from "./edge.js";
import { checkCt, ctCols, ctProp, idTaken, sealedBody } from "./sealed.js";

// Hints on elements, search abbreviations, Übungen (routines) and Listen (lists). Positions of list items start at 1.

const uuid = { type: "string", format: "uuid" };
const APPARATUS = ["Bo", "Re", "Ba", "SSB", "SR", "Sp"];
const bad = () => new HttpError(400, "validation");
const notFound = () => new HttpError(404, "not_found");
const EL = `jsonb_build_object('id', e.id, 'title', e.title, 'apparatus', e.apparatus, 'difficulty', e.difficulty, 'levels', e.levels, 'groups', e.groups, 'criteria', e.criteria, 'pictogram', e.pictogram, 'withdrawn', e.withdrawn_at IS NOT NULL)`;
const hint = () => `SELECT h.id, h.element_id AS "elementId", h.body${ctCols("h.body_ct")}, jsonb_build_object('id', a.id, 'name', a.name) AS author, h.created_at AS "createdAt", h.updated_at AS "updatedAt", h.author_id = $1 AS mine FROM packet_getu_element_hint h JOIN person a ON a.id = h.author_id`;

type Input = { id?: string; nameCt?: any; assigneesCt?: any; kind: "routine" | "list"; name: string; apparatus: string | null; category: string | null; items: { id?: string; noteCt?: any; elementId: number; note: string | null }[]; people: string[]; groups: string[] };

const inputSchemaFor = (v2: boolean) => ({
  type: "object", additionalProperties: false, required: ["kind", "name", "apparatus", "category", "items", "people", "groups"],
  properties: {
    ...(v2 && { id: uuid, nameCt: ctProp, assigneesCt: ctProp }),
    kind: { enum: ["routine", "list"] },
    name: { type: "string", minLength: 1, maxLength: 120 },
    apparatus: { enum: [...APPARATUS, null] },
    category: { enum: ["K1", "K2", "K3", "K4", "K5", "K6", "K7", "DH", null] },
    items: { type: "array", maxItems: 60, items: { type: "object", additionalProperties: false, required: ["elementId", "note"], properties: { elementId: { type: "integer", minimum: 1 }, note: { type: ["string", "null"], maxLength: 200 }, ...(v2 && { id: uuid, noteCt: ctProp }) } } },
    people: { type: "array", maxItems: 50, items: uuid },
    groups: { type: "array", maxItems: 20, items: uuid },
  },
});

const elementId = (v: string) => {
  const n = Number(v);
  if (!/^\d+$/.test(v) || n < 1 || n > 2147483647) throw bad();
  return n;
};

/** Beyond the schema: kind rules, every element exists (withdrawn ones too), people are gymnasts, groups exist. */
async function checkInput(c: Q, b: Input) {
  if ((b.kind === "routine" && !b.apparatus) || (b.kind === "list" && b.category)) throw bad();
  const ids = [...new Set(b.items.map((i) => i.elementId))];
  if (ids.length && (await c.query("SELECT count(*)::int AS n FROM packet_getu_element WHERE id = ANY($1)", [ids])).rows[0].n !== ids.length) throw bad();
  const people = [...new Set(b.people)], groups = [...new Set(b.groups)];
  if (people.length && (await c.query("SELECT count(*)::int AS n FROM person WHERE id = ANY($1) AND 'participant' = ANY(roles)", [people])).rows[0].n !== people.length) throw bad();
  if (groups.length && (await c.query("SELECT count(*)::int AS n FROM training_group WHERE id = ANY($1)", [groups])).rows[0].n !== groups.length) throw bad();
  return { people, groups };
}

const writeChildren = async (c: Q, id: string, b: Input, a: { people: string[]; groups: string[] }) => {
  await c.query("DELETE FROM packet_getu_element_list_item WHERE list_id = $1", [id]);
  await c.query("DELETE FROM packet_getu_element_list_assignee WHERE list_id = $1", [id]);
  // A plain INSERT: an item id of another list is 409 `id_taken`. A kept item loses its `noteCt` here unless the request sends it again.
  await idTaken(() => c.query("INSERT INTO packet_getu_element_list_item (id, list_id, position, element_id, note, note_ct) SELECT COALESCE(i, gen_random_uuid()), $1, ord, e, n, nc FROM unnest($2::int[], $3::text[], $4::uuid[], $5::bytea[]) WITH ORDINALITY AS t(e, n, i, nc, ord)", [id, b.items.map((i) => i.elementId), b.items.map((i) => i.note), b.items.map((i) => i.id ?? null), b.items.map((i) => i.noteCt ?? null)]));
  await c.query("INSERT INTO packet_getu_element_list_assignee (list_id, person_id) SELECT $1, unnest($2::uuid[])", [id, a.people]);
  await c.query("INSERT INTO packet_getu_element_list_assignee (list_id, group_id) SELECT $1, unnest($2::uuid[])", [id, a.groups]);
  // The assignee rows above cleared `assignees_ct` (database trigger); a sent one is stored after them.
  if (b.assigneesCt) await c.query("UPDATE packet_getu_element_list SET assignees_ct = $2 WHERE id = $1", [id, b.assigneesCt]);
};

/** The `Ct` of a list write, checked and turned into bytes in `b`; a `Ct` needs its plaintext (400). */
async function sealList(c: Q, b: Input, create: boolean) {
  await sealedBody(c, b, [["name", "nameCt", "packet_getu_element_list.name"]], create);
  for (const i of b.items) await sealedBody(c, i, [["note", "noteCt", "packet_getu_element_list_item.note"]], true);
  // Released apps also seal an empty selection, so with nobody assigned the value is dropped, not refused.
  if (!b.people.length && !b.groups.length) delete b.assigneesCt;
  else if (b.assigneesCt !== undefined) {
    b.assigneesCt = await checkCt(c, "packet_getu_element_list.assignees", b.assigneesCt);
  }
}

const head = () => `SELECT l.id, l.kind, l.name${ctCols("l.name_ct", "l.assignees_ct")}, l.apparatus, l.category, l.updated_at AS "updatedAt", jsonb_build_object('id', u.id, 'name', u.name) AS "updatedBy" FROM packet_getu_element_list l JOIN person u ON u.id = l.updated_by`;

/** Summaries (no items) with people and groups attached; `withItems` adds the full items. */
async function loadLists(c: Q, where: string, args: unknown[], withItems: boolean) {
  const rows: any[] = (await c.query(`${head()} ${where} ORDER BY l.updated_at DESC, l.id`, args)).rows.map(rowToV1);
  const ids = rows.map((r) => r.id);
  const by = <T extends { list_id: string }>(xs: T[]) => (id: string) => xs.filter((x) => x.list_id === id).map(({ list_id, ...x }) => x);
  const people = by((await c.query("SELECT a.list_id, p.id, p.name FROM packet_getu_element_list_assignee a JOIN person p ON p.id = a.person_id WHERE a.list_id = ANY($1) ORDER BY p.name", [ids])).rows);
  const groups = by((await c.query("SELECT a.list_id, g.id, g.name FROM packet_getu_element_list_assignee a JOIN training_group g ON g.id = a.group_id WHERE a.list_id = ANY($1) ORDER BY g.name", [ids])).rows);
  const items = withItems
    ? by((await c.query(`SELECT i.list_id, ${EL} AS element, i.note${isV2() ? ", i.id" : ""}${ctCols("i.note_ct")} FROM packet_getu_element_list_item i JOIN packet_getu_element e ON e.id = i.element_id WHERE i.list_id = ANY($1) ORDER BY i.position`, [ids])).rows.map((r) => ({ ...r, element: rowToV1(r.element) })))
    : by((await c.query("SELECT list_id, count(*)::int AS n FROM packet_getu_element_list_item WHERE list_id = ANY($1) GROUP BY list_id", [ids])).rows as any);
  return rows.map((r) => ({ ...r, ...(withItems ? { items: items(r.id) } : { itemCount: (items(r.id)[0] as any)?.n ?? 0 }), people: people(r.id), groups: groups(r.id) }));
}
const oneList = async (c: Q, id: string) => {
  const l = (await loadLists(c, "WHERE l.id = $1", [id], true))[0];
  if (!l) throw notFound();
  return l;
};

export function elementListRoutes(api: FastifyInstance, db: Db) {
  const v2 = isV2Api(api);
  const inputSchema = inputSchemaFor(v2);
  const coach = { preValidation: auth(db, "coach") };
  const admin = { preValidation: auth(db, "club_admin") };

  api.get("/elements/:id", coach, async (req) => {
    const id = elementId((req.params as any).id);
    const element = (await db.query(`SELECT ${EL} AS element FROM packet_getu_element e WHERE e.id = $1`, [id])).rows[0]?.element;
    if (!element) throw notFound();
    element.apparatus = element.apparatus && toV1(element.apparatus);
    const hints = (await db.query(`${hint()} WHERE h.element_id = $2 ORDER BY h.created_at, h.id`, [req.user!.id, id])).rows;
    const lists = (await db.query("SELECT l.id, l.kind, l.name, min(i.position)::int AS position FROM packet_getu_element_list_item i JOIN packet_getu_element_list l ON l.id = i.list_id WHERE i.element_id = $1 GROUP BY l.id ORDER BY l.name, l.id", [id])).rows;
    return { element, hints, lists };
  });

  const hintBody = { type: "object", additionalProperties: false, required: ["body"], properties: { body: { type: "string", minLength: 1, maxLength: 4000 }, ...(v2 && { id: uuid, bodyCt: ctProp }) } };

  api.post("/elements/:id/hints", { ...coach, schema: { body: hintBody } }, async (req, reply) => {
    const id = elementId((req.params as any).id);
    if (!(await db.query("SELECT 1 FROM packet_getu_element WHERE id = $1", [id])).rowCount) throw notFound();
    const b = req.body as { id?: string; body: string; bodyCt?: any };
    const out = await tx(db, async (c) => {
      await sealedBody(c, b, [["body", "bodyCt", "packet_getu_element_hint.body"]], true);
      const h = (await idTaken(() => c.query("INSERT INTO packet_getu_element_hint (id, element_id, author_id, body, body_ct) VALUES (COALESCE($5::uuid, gen_random_uuid()), $1, $2, $3, $4) RETURNING id", [id, req.user!.id, b.body, b.bodyCt ?? null, b.id ?? null]))).rows[0];
      return (await c.query(`${hint()} WHERE h.id = $2`, [req.user!.id, h.id])).rows[0];
    });
    reply.status(201);
    return out;
  });

  api.patch("/element-hints/:id", { ...coach, schema: { body: hintBody } }, async (req) => {
    const id = (req.params as any).id;
    const h = (await db.query("SELECT author_id FROM packet_getu_element_hint WHERE id = $1", [id])).rows[0];
    if (!h) throw notFound();
    if (h.author_id !== req.user!.id) throw new HttpError(403, "forbidden");
    const b = req.body as { id?: string; body: string; bodyCt?: any };
    if (b.id !== undefined && b.id !== id) throw bad(); // `id` is for a create only.
    return tx(db, async (c) => {
      await sealedBody(c, b, [["body", "bodyCt", "packet_getu_element_hint.body"]]);
      await c.query("UPDATE packet_getu_element_hint SET body = $2, body_ct = COALESCE($3, body_ct), updated_at = now() WHERE id = $1", [id, b.body, b.bodyCt ?? null]);
      return (await c.query(`${hint()} WHERE h.id = $2`, [req.user!.id, id])).rows[0];
    });
  });

  api.delete("/element-hints/:id", coach, async (req, reply) => {
    const id = (req.params as any).id;
    await tx(db, async (c) => {
      const h = (await c.query("SELECT author_id, element_id FROM packet_getu_element_hint WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (!h) throw notFound();
      const own = h.author_id === req.user!.id;
      if (!own && !req.user!.roles.includes("club_admin")) throw new HttpError(403, "forbidden");
      await c.query("DELETE FROM packet_getu_element_hint WHERE id = $1", [id]);
      if (!own) await audit(c, req.user!, "elements", "hint.delete", { hintId: id, elementId: h.element_id, authorId: h.author_id });
    });
    return reply.status(204).send();
  });

  const abbrs = async (c: Q) => (await c.query("SELECT abbr, expansion FROM packet_getu_element_abbreviation ORDER BY abbr")).rows;
  api.get("/element-abbreviations", coach, () => abbrs(db));
  api.put(
    "/element-abbreviations",
    { ...admin, schema: { body: { type: "array", maxItems: 200, items: { type: "object", additionalProperties: false, required: ["abbr", "expansion"], properties: { abbr: { type: "string", minLength: 1, maxLength: 10, pattern: "^[a-z0-9]+$" }, expansion: { type: "string", minLength: 1, maxLength: 60 } } } } } },
    async (req) => {
      const b = req.body as { abbr: string; expansion: string }[];
      // `sw` plus a digit is the difficulty filter, and a number is the STV catalogue number: neither can be an abbreviation.
      if (b.some((x) => /^(sw[0-9]|[0-9]+)$/.test(x.abbr)) || new Set(b.map((x) => x.abbr)).size !== b.length) throw bad();
      return tx(db, async (c) => {
        await c.query("DELETE FROM packet_getu_element_abbreviation");
        await c.query("INSERT INTO packet_getu_element_abbreviation (abbr, expansion) SELECT * FROM unnest($1::text[], $2::text[])", [b.map((x) => x.abbr), b.map((x) => x.expansion)]);
        await audit(c, req.user!, "elements", "abbreviations.update", { count: b.length });
        return abbrs(c);
      });
    },
  );

  api.get("/element-lists", coach, async () => loadLists(db, "", [], false));

  api.post("/element-lists", { ...coach, schema: { body: inputSchema } }, async (req, reply) => {
    const b = req.body as Input;
    const list = await tx(db, async (c) => {
      const a = await checkInput(c, b);
      await sealList(c, b, true);
      const id = (await idTaken(() => c.query("INSERT INTO packet_getu_element_list (id, kind, name, name_ct, apparatus, category, updated_by) VALUES (COALESCE($6::uuid, gen_random_uuid()), $1, $2, $7, $3, $4, $5) RETURNING id", [b.kind, b.name, b.apparatus && fromV1(b.apparatus), b.category, req.user!.id, b.id ?? null, b.nameCt ?? null]))).rows[0].id;
      await writeChildren(c, id, b, a);
      await audit(c, req.user!, "elements", "list.create", { listId: id, kind: b.kind });
      return oneList(c, id);
    });
    reply.status(201);
    return list;
  });

  api.get("/element-lists/:id", coach, async (req) => oneList(db, (req.params as any).id));

  api.put("/element-lists/:id", { ...coach, schema: { body: { ...inputSchema, required: [...inputSchema.required, "updatedAt"], properties: { ...inputSchema.properties, updatedAt: { type: "string", format: "date-time" } } } } }, async (req) => {
    const id = (req.params as any).id;
    const b = req.body as Input & { updatedAt: string };
    return tx(db, async (c) => {
      // JavaScript dates carry milliseconds, the database column microseconds.
      const cur = (await c.query("SELECT date_trunc('milliseconds', updated_at) = $2::timestamptz AS fresh FROM packet_getu_element_list WHERE id = $1 FOR UPDATE", [id, b.updatedAt])).rows[0];
      if (!cur) throw notFound();
      if (!cur.fresh) throw new HttpError(409, "list_stale");
      const a = await checkInput(c, b);
      if (b.id !== undefined && b.id !== id) throw bad(); // `id` is for a create only.
      await sealList(c, b, false);
      await c.query("UPDATE packet_getu_element_list SET kind = $2, name = $3, name_ct = COALESCE($7, name_ct), apparatus = $4, category = $5, updated_at = now(), updated_by = $6 WHERE id = $1", [id, b.kind, b.name, b.apparatus && fromV1(b.apparatus), b.category, req.user!.id, b.nameCt ?? null]);
      await writeChildren(c, id, b, a);
      return oneList(c, id);
    });
  });

  api.post("/element-lists/:id/items", { ...coach, schema: { body: { type: "object", additionalProperties: false, required: ["elementIds"], properties: { elementIds: { type: "array", minItems: 1, maxItems: 60, items: { type: "integer", minimum: 1 } }, ...(v2 && { ids: { type: "array", maxItems: 60, items: uuid } }) } } } }, async (req) => {
    const id = (req.params as any).id;
    const { elementIds: ids, ids: itemIds } = req.body as { elementIds: number[]; ids?: string[] };
    if (itemIds && (itemIds.length !== ids.length || new Set(itemIds.map((i) => i.toLowerCase())).size !== ids.length)) throw bad();
    return tx(db, async (c) => {
      if (!(await c.query("SELECT 1 FROM packet_getu_element_list WHERE id = $1 FOR UPDATE", [id])).rowCount) throw notFound();
      const n = (await c.query("SELECT count(*)::int AS n FROM packet_getu_element_list_item WHERE list_id = $1", [id])).rows[0].n;
      const uniq = [...new Set(ids)];
      // A retry after a lost answer sends the same item ids: those already in this list are not appended again.
      const have = new Set(itemIds && (await c.query("SELECT id FROM packet_getu_element_list_item WHERE list_id = $1 AND id = ANY($2)", [id, itemIds])).rows.map((r) => r.id as string));
      const add = ids.map((e, i) => ({ e, i: itemIds?.[i].toLowerCase() ?? null })).filter((x) => !x.i || !have.has(x.i));
      if (!add.length) return oneList(c, id);
      if (n + add.length > 60 || (await c.query("SELECT count(*)::int AS n FROM packet_getu_element WHERE id = ANY($1)", [uniq])).rows[0].n !== uniq.length) throw bad();
      await idTaken(() => c.query("INSERT INTO packet_getu_element_list_item (id, list_id, position, element_id) SELECT COALESCE(i, gen_random_uuid()), $1, $2 + ord, e FROM unnest($3::int[], $4::uuid[]) WITH ORDINALITY AS t(e, i, ord)", [id, n, add.map((x) => x.e), add.map((x) => x.i)]));
      await c.query("UPDATE packet_getu_element_list SET updated_at = now(), updated_by = $2 WHERE id = $1", [id, req.user!.id]);
      return oneList(c, id);
    });
  });

  api.delete("/element-lists/:id", coach, async (req, reply) => {
    const id = (req.params as any).id;
    await tx(db, async (c) => {
      const l = (await c.query("DELETE FROM packet_getu_element_list WHERE id = $1 RETURNING kind", [id])).rows[0];
      if (!l) throw notFound();
      await audit(c, req.user!, "elements", "list.delete", { listId: id, kind: l.kind });
    });
    return reply.status(204).send();
  });
}
