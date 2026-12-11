import type { FastifyInstance } from "fastify";
import { audit, nameOf } from "./audit.js";
import { auth, isJs } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { jsTaken } from "./people.js";
import { isV2Api } from "./edge.js";
import { isV2, rolesToV1 } from "./codes.js";

const uuid = { type: "string", format: "uuid" };
const name = { type: "string", minLength: 1 };
const SQL = `SELECT p.id, p.name, p.roles, x.group_id AS "groupId", p.participant_archived AS archived, p.js_number AS "jsNumber", a.password_hash IS NOT NULL AS "hasLogin" FROM person p LEFT JOIN participation x ON x.person_id = p.id LEFT JOIN account a ON a.id = p.account_id`;
const G = ` WHERE 'participant' = ANY(p.roles)`;
const wire = <T extends { roles: string[]; groupId: string | null }>(r: T) => {
  const w = { ...r, roles: rolesToV1(r.roles) };
  if (!isV2()) return w;
  const { groupId, ...rest } = w; // v2 lists the groups; a participant has at most one while v1 is served
  return { ...rest, groupIds: groupId ? [groupId] : [] };
};
const sort = (rows: { name: string }[]) => rows.sort((a, b) => a.name.localeCompare(b.name, "de"));

export function gymnastRoutes(api: FastifyInstance, db: Db) {
  const v2 = isV2Api(api);
  const base = v2 ? "/participants" : "/gymnasts";
  const one = { type: "array", maxItems: 1, items: uuid }; // API rule: one group per participant while v1 is served (ADR 0014 decision 3)
  /** The body with `groupId`, whichever version sent it; an absent `groupIds` stays absent. */
  const single = <T extends object>(b: T) => {
    const { groupIds, ...rest } = b as T & { groupIds?: string[] };
    return (v2 && groupIds !== undefined ? { ...rest, groupId: groupIds[0] ?? null } : b) as T & { groupId?: string | null };
  };
  const coach = { preValidation: auth(db, "coach") };
  const head = { preValidation: auth(db, "head_coach") };
  const gymnast = async (q: Q, id: string) => {
    const r = (await q.query(`${SQL}${G} AND p.id = $1`, [id])).rows[0];
    if (!r) throw new HttpError(404, "not_found");
    return wire(r);
  };
  const activeGroup = async (q: Q, id: string) => {
    const g = (await q.query("SELECT name FROM training_group WHERE id = $1 AND NOT archived", [id])).rows[0];
    if (!g) throw new HttpError(400, "validation");
    return g.name as string;
  };

  api.get(base, { ...coach, schema: { querystring: { type: "object", properties: { groupId: uuid, archived: { type: "string", enum: ["true", "false"] } } } } }, async (req) => {
    const q = req.query as { groupId?: string; archived?: string };
    const rows = sort((await db.query(`${SQL}${G} AND ($1::uuid IS NULL OR x.group_id = $1) AND ($2 OR NOT p.participant_archived)`, [q.groupId ?? null, q.archived === "true"])).rows.map(wire));
    return isJs(req.user!) ? rows : rows.map((r) => ({ ...r, jsNumber: null })); // the number is for J+S-Coaches
  });

  api.post(base, { ...head, schema: { body: { type: "object", additionalProperties: false, ...(v2 ? { required: ["groupIds"], properties: { name, personId: uuid, groupIds: { ...one, minItems: 1 } } } : { required: ["groupId"], properties: { name, personId: uuid, groupId: uuid } }) } } }, async (req, reply) => {
    const b = single(req.body as { name?: string; personId?: string }) as { name?: string; personId?: string; groupId: string };
    if ((b.name === undefined) === (b.personId === undefined)) throw new HttpError(400, "validation");
    const g = await tx(db, async (c) => {
      const group = await activeGroup(c, b.groupId);
      let id = b.personId, who = b.name;
      if (id) {
        const p = (await c.query("SELECT name, roles FROM person WHERE id = $1 FOR UPDATE", [id])).rows[0];
        if (!p) throw new HttpError(400, "validation");
        if (p.roles.includes("participant")) throw new HttpError(400, "validation");
        who = p.name;
        await c.query("UPDATE person SET roles = array_append(roles, 'participant'), participant_archived = false WHERE id = $1", [id]);
        await c.query("DELETE FROM participation WHERE person_id = $1", [id]); // a left-over row of a person who lost the role
        await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, b.groupId]);
      } else {
        // Ti when the group's training is a Turnerinnen training (the section column of the group is gone)
        id = (await c.query("INSERT INTO person (name, roles, section) SELECT $1, '{participant}', CASE WHEN t.name LIKE 'Turnerinnen%' THEN 'Ti' ELSE 'Tu' END FROM training_group g JOIN training t ON t.id = g.training_id WHERE g.id = $2 RETURNING id", [b.name, b.groupId])).rows[0].id;
        await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, b.groupId]);
      }
      await audit(c, req.user!, "people", "gymnast.create", `Turner:in «${who}» in «${group}» angelegt`, { personId: id, groupId: b.groupId });
      return gymnast(c, id!);
    });
    reply.status(201);
    return g;
  });

  api.patch(`${base}/:id`, { ...head, schema: { body: { type: "object", additionalProperties: false, ...(v2 ? {} : { required: ["groupId"] }), properties: { name, ...(v2 ? { groupIds: one } : { groupId: { type: ["string", "null"], format: "uuid" } }), archived: { type: "boolean" }, jsNumber: { type: ["string", "null"], pattern: "^\\d{4,10}$" } } } } }, async (req) => {
    const id = (req.params as any).id;
    const b = single(req.body as { name?: string; archived?: boolean; jsNumber?: string | null }) as { name?: string; groupId?: string | null; archived?: boolean; jsNumber?: string | null };
    if (b.jsNumber !== undefined && !isJs(req.user!)) throw new HttpError(403, "forbidden");
    return tx(db, async (c) => {
      const cur = (await c.query("SELECT name, roles, (SELECT group_id FROM participation WHERE person_id = person.id) AS \"groupId\", participant_archived AS archived, js_number AS \"jsNumber\" FROM person WHERE id = $1 AND 'participant' = ANY(roles) FOR UPDATE OF person", [id])).rows[0];
      if (!cur) throw new HttpError(404, "not_found");
      const moved = b.groupId !== undefined && b.groupId !== cur.groupId;
      let to = "";
      if (moved && b.groupId) to = await activeGroup(c, b.groupId);
      if (moved && !b.groupId && cur.roles.length < 2) throw new HttpError(400, "validation"); // a pure gymnast keeps a group
      if (moved && !b.groupId) {
        await c.query("UPDATE person SET roles = array_remove(roles, 'participant'), participant_archived = false WHERE id = $1", [id]);
        await c.query("DELETE FROM participation WHERE person_id = $1", [id]);
      } else {
        await c.query("UPDATE person SET name = COALESCE($2, name), participant_archived = COALESCE($3, participant_archived), js_number = CASE WHEN $4 THEN $5 ELSE js_number END WHERE id = $1", [id, b.name ?? null, b.archived ?? null, b.jsNumber !== undefined, b.jsNumber ?? null]).catch((e) => { throw jsTaken(e); });
        if (moved) {
          await c.query("DELETE FROM participation WHERE person_id = $1", [id]);
          await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, b.groupId]);
        }
      }
      if (b.name && b.name !== cur.name && !(moved && !b.groupId)) await audit(c, req.user!, "people", "person.update", `Person «${cur.name}» geändert: Name «${cur.name}» zu «${b.name}»`, { personId: id });
      if (moved) {
        const from = cur.groupId ? await nameOf(c, "training_group", cur.groupId) : "–";
        await audit(c, req.user!, "people", "gymnast.move", `Turner:in «${cur.name}» von «${from}» nach «${b.groupId ? to : "–"}» verschoben`, { personId: id, from: cur.groupId, to: b.groupId });
      }
      if (b.jsNumber !== undefined && b.jsNumber !== cur.jsNumber) await audit(c, req.user!, "people", "person.update", `Person «${cur.name}» geändert: J+S-Nummer`, { personId: id });
      if (b.archived !== undefined && b.archived !== cur.archived) await audit(c, req.user!, "people", "gymnast.archive", `Turner:in «${cur.name}» ${b.archived ? "archiviert" : "wiederhergestellt"}`, { personId: id });
      const r = (await c.query(`${SQL} WHERE p.id = $1`, [id])).rows[0];
      return wire(isJs(req.user!) ? r : { ...r, jsNumber: null });
    });
  });
}
