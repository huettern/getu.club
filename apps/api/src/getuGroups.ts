import type { FastifyInstance } from "fastify";
import { audit, fields, nameOf } from "./audit.js";
import { auth } from "./auth.js";
import { tx, type Db } from "./db.js";
import { HttpError } from "./errors.js";
import { needsPacket } from "./features.js";
import { RESOURCES } from "./codes.js";

const SQL = `SELECT g.id AS "groupId", COALESCE(p.rotation, '{}') AS rotation, COALESCE(p.per_session, 0) AS "perSession"
  FROM training_group g JOIN training t ON t.id = g.training_id LEFT JOIN packet_getu_group p ON p.club_id = g.club_id AND p.group_id = g.id WHERE t.packet = 'getu'`;

/** The plan settings of the GeTu packet per group (v2 only; v1 carries them inside the group). Mounted under `/packets/getu`. */
export function getuGroupRoutes(api: FastifyInstance, db: Db) {
  const pre = (role: string) => ({ preValidation: [auth(db, role), needsPacket("getu")] });
  api.get("/groups", pre("coach"), async () => (await db.query(`${SQL} ORDER BY t.pos, t.name, g.pos, g.name`)).rows);

  const body = { type: "object", additionalProperties: false, required: ["rotation", "perSession"], properties: { rotation: { type: "array", maxItems: 20, items: { type: "string", enum: RESOURCES.map((r) => r.code) } }, perSession: { type: "integer", minimum: 0 } } };
  api.put("/groups/:id", { ...pre("head_coach"), schema: { body } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as { rotation: string[]; perSession: number };
    await tx(db, async (c) => {
      if (!(await c.query("SELECT 1 FROM training_group g JOIN training t ON t.id = g.training_id WHERE g.id = $1 AND t.packet = 'getu'", [id])).rowCount) throw new HttpError(404, "not_found");
      // A perSession count above the rotation length (the group's ring of disciplines) breaks a CHECK constraint, which surfaces as 400 validation.
      await c.query(
        `INSERT INTO packet_getu_group (club_id, group_id, rotation, per_session) SELECT g.club_id, g.id, $2, $3 FROM training_group g WHERE g.id = $1
         ON CONFLICT (club_id, group_id) DO UPDATE SET rotation = EXCLUDED.rotation, per_session = EXCLUDED.per_session`,
        [id, b.rotation, b.perSession],
      );
      await audit(c, req.user!, "plan", "group.update", `Gruppe «${await nameOf(c, "training_group", id)}» geändert: ${fields(b)}`, { groupId: id });
    });
    return (await db.query(`${SQL} AND g.id = $1`, [id])).rows[0];
  });
}
