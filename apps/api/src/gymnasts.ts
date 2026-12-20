import type { FastifyInstance } from "fastify";
import { audit, nameOf } from "./audit.js";
import { auth, isJs } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { fullName, jsTaken, lockNames, namePart } from "./people.js";
import { isV2Api } from "./edge.js";
import { isV2, rolesToV1 } from "./codes.js";

const uuid = { type: "string", format: "uuid" };
const name = { type: "string", minLength: 1 };
const part = { type: "string", minLength: 1, maxLength: 100 };
const SQL = `SELECT p.id, p.name, p.first_name AS "firstName", p.last_name AS "lastName", p.roles, x.group_id AS "groupId", p.participant_archived AS archived, p.js_number AS "jsNumber", a.password_hash IS NOT NULL AS "hasLogin" FROM person p LEFT JOIN participation x ON x.person_id = p.id LEFT JOIN account a ON a.id = p.account_id`;
const G = ` WHERE 'participant' = ANY(p.roles)`;
const wire = <T extends { roles: string[]; groupId: string | null }>(r: T) => {
  const w = { ...r, roles: rolesToV1(r.roles) };
  if (!isV2()) { const { firstName: _f, lastName: _l, ...v1 } = w as typeof w & { firstName?: string; lastName?: string }; return v1 as typeof w; } // The name parts exist only in v2.
  const { groupId, ...rest } = w; // v2 lists the groups; while v1 is served, a participant has at most one.
  return { ...rest, groupIds: groupId ? [groupId] : [] };
};
const sort = (rows: { name: string }[]) => rows.sort((a, b) => a.name.localeCompare(b.name, "de"));

export function gymnastRoutes(api: FastifyInstance, db: Db) {
  const v2 = isV2Api(api);
  const base = v2 ? "/participants" : "/gymnasts";
  const one = { type: "array", maxItems: 1, items: uuid }; // The API allows one group per participant while v1 is served (decision 3 of ADR 0014, an architecture decision record).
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
    return isJs(req.user!) ? rows : rows.map((r) => ({ ...r, jsNumber: null })); // The J+S number (Jugend+Sport) is for J+S coaches only.
  });

  api.post(base, { ...head, schema: { body: { type: "object", additionalProperties: false, ...(v2 ? { required: ["groupIds"], properties: { firstName: part, lastName: part, personId: uuid, groupIds: { ...one, minItems: 1 } } } : { required: ["groupId"], properties: { name, personId: uuid, groupId: uuid } }) } } }, async (req, reply) => {
    const b = single(req.body as { name?: string; firstName?: string; lastName?: string; personId?: string }) as { name?: string; firstName?: string; lastName?: string; personId?: string; groupId: string };
    // v2 sends both name parts; v1 sends one name, which a database trigger splits.
    if ((b.name === undefined && b.firstName === undefined) === (b.personId === undefined) || (b.firstName === undefined) !== (b.lastName === undefined)) throw new HttpError(400, "validation");
    const first = b.firstName === undefined ? undefined : namePart(b.firstName);
    const last = b.lastName === undefined ? undefined : namePart(b.lastName);
    const g = await tx(db, async (c) => {
      const group = await activeGroup(c, b.groupId);
      let id = b.personId, who = first ? fullName(first, last!) : b.name;
      if (id) {
        await lockNames(c);
        const p = (await c.query("SELECT name, roles FROM person WHERE id = $1 FOR UPDATE", [id])).rows[0];
        if (!p) throw new HttpError(400, "validation");
        if (p.roles.includes("participant")) throw new HttpError(400, "validation");
        who = p.name;
        await c.query("UPDATE person SET roles = array_append(roles, 'participant'), participant_archived = false WHERE id = $1", [id]);
        await c.query("DELETE FROM participation WHERE person_id = $1", [id]); // Removes a left-over row of a person who lost the participant role.
        await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, b.groupId]);
      } else {
        // The section is "Ti" (Turnerinnen) for a Turnerinnen training, else "Tu" (Turner).
        id = (await c.query("INSERT INTO person (name, first_name, last_name, roles, section) SELECT $1, $3, $4, '{participant}', CASE WHEN t.name LIKE 'Turnerinnen%' THEN 'Ti' ELSE 'Tu' END FROM training_group g JOIN training t ON t.id = g.training_id WHERE g.id = $2 RETURNING id", [first ?? b.name, b.groupId, first ?? "", last ?? ""])).rows[0].id;
        await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, b.groupId]);
      }
      await audit(c, req.user!, "people", "gymnast.create", `Turner:in «${who}» in «${group}» angelegt`, { personId: id, groupId: b.groupId });
      return gymnast(c, id!);
    });
    reply.status(201);
    return g;
  });

  api.patch(`${base}/:id`, { ...head, schema: { body: { type: "object", additionalProperties: false, ...(v2 ? {} : { required: ["groupId"] }), properties: { ...(v2 ? { firstName: part, lastName: part } : { name }), ...(v2 ? { groupIds: one } : { groupId: { type: ["string", "null"], format: "uuid" } }), archived: { type: "boolean" }, jsNumber: { type: ["string", "null"], pattern: "^\\d{4,10}$" } } } } }, async (req) => {
    const id = (req.params as any).id;
    const b = single(req.body as { name?: string; firstName?: string; lastName?: string; archived?: boolean; jsNumber?: string | null }) as { name?: string; firstName?: string; lastName?: string; groupId?: string | null; archived?: boolean; jsNumber?: string | null };
    if (b.firstName !== undefined) b.firstName = namePart(b.firstName);
    if (b.lastName !== undefined) b.lastName = namePart(b.lastName);
    if (b.jsNumber !== undefined && !isJs(req.user!)) throw new HttpError(403, "forbidden");
    return tx(db, async (c) => {
      await lockNames(c);
      const cur = (await c.query("SELECT name, first_name, last_name, roles, (SELECT group_id FROM participation WHERE person_id = person.id) AS \"groupId\", participant_archived AS archived, js_number AS \"jsNumber\" FROM person WHERE id = $1 AND 'participant' = ANY(roles) FOR UPDATE OF person", [id])).rows[0];
      if (!cur) throw new HttpError(404, "not_found");
      // A v1 rename sends back what the screen showed (display, first or full name); it must not overwrite the last name.
      const sent = b.name?.trim().toLowerCase();
      if (sent !== undefined && [cur.name, cur.first_name, fullName(cur.first_name, cur.last_name)].some((x: string) => x.toLowerCase() === sent)) b.name = undefined;
      const oldFull = fullName(cur.first_name, cur.last_name), newFull = fullName(b.firstName ?? cur.first_name, b.lastName ?? cur.last_name);
      const moved = b.groupId !== undefined && b.groupId !== cur.groupId;
      let to = "";
      if (moved && b.groupId) to = await activeGroup(c, b.groupId);
      if (moved && !b.groupId && cur.roles.length < 2) throw new HttpError(400, "validation"); // A gymnast with no other role keeps a group.
      if (moved && !b.groupId) {
        await c.query("UPDATE person SET roles = array_remove(roles, 'participant'), participant_archived = false WHERE id = $1", [id]);
        await c.query("DELETE FROM participation WHERE person_id = $1", [id]);
      } else {
        await c.query("UPDATE person SET name = COALESCE($2, name), first_name = COALESCE($6, first_name), last_name = COALESCE($7, last_name), participant_archived = COALESCE($3, participant_archived), js_number = CASE WHEN $4 THEN $5 ELSE js_number END WHERE id = $1", [id, b.name ?? null, b.archived ?? null, b.jsNumber !== undefined, b.jsNumber ?? null, b.firstName ?? null, b.lastName ?? null]).catch((e) => { throw jsTaken(e); });
        if (moved) {
          await c.query("DELETE FROM participation WHERE person_id = $1", [id]);
          await c.query("INSERT INTO participation (person_id, group_id) VALUES ($1, $2)", [id, b.groupId]);
        }
      }
      const [oldN, newN] = b.name ? [cur.name, b.name] : [oldFull, newFull];
      if ((b.name || b.firstName !== undefined || b.lastName !== undefined) && oldN !== newN && !(moved && !b.groupId)) await audit(c, req.user!, "people", "person.update", `Person «${cur.name}» geändert: Name «${oldN}» zu «${newN}»`, { personId: id });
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
