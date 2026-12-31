import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit } from "./audit.js";
import { auth } from "./auth.js";
import { tx, type Db } from "./db.js";
import { HttpError } from "./errors.js";
import { KEY_AREAS } from "./features.js";
import { newToken, sha256 } from "./password.js";
import { namePart } from "./people.js";

const SCOPES = KEY_AREAS.flatMap((a) => [`${a}:read`, `${a}:write`]);
const COLS = 'key_id AS id, key_name AS name, key_scopes AS scopes, key_created_at AS "createdAt", expires_at AS "expiresAt", key_last_used_at AS "lastUsedAt"';

/** The caller's own API keys in the chosen club (ADR 0031). `login_session` has no row-level security, so every statement names account and club. */
export function apiKeyRoutes(api: FastifyInstance, db: Db) {
  const pre = { preValidation: auth(db) };
  /** A key made while acting would outlive the acting under the real person's name. */
  const own = (req: FastifyRequest) => {
    const u = req.user!;
    if (u.actor || u.actingRole || req.support) throw new HttpError(403, "forbidden");
    return u;
  };

  api.get("/me/api-keys", pre, async (req) =>
    (await db.query(`SELECT ${COLS} FROM login_session WHERE account_id = $1 AND club_id = $2 AND key_id IS NOT NULL ORDER BY key_created_at DESC, key_id`, [req.user!.accountId, req.user!.clubId])).rows,
  );

  api.post("/me/api-keys", { ...pre, schema: { body: { type: "object", additionalProperties: false, required: ["name", "scopes", "validDays"], properties: { name: { type: "string", minLength: 1, maxLength: 60 }, scopes: { type: "array", minItems: 1, maxItems: SCOPES.length, items: { type: "string", enum: SCOPES } }, validDays: { type: "integer", minimum: 1, maximum: 365 } } } } }, async (req, reply) => {
    const u = own(req);
    const b = req.body as { name: string; scopes: string[]; validDays: number };
    const name = namePart(b.name);
    const token = `gtk_${newToken()}`;
    const key = await tx(db, async (c) => {
      const k = (await c.query(`INSERT INTO login_session (token_hash, account_id, club_id, expires_at, key_id, key_name, key_scopes, key_created_at)
        VALUES ($1, $2, $3, now() + make_interval(days => $4), gen_random_uuid(), $5, $6, now()) RETURNING ${COLS}`, [`api:${sha256(token)}`, u.accountId, u.clubId, b.validDays, name, b.scopes])).rows[0];
      await audit(c, u, "auth", "api_key.create", { apiKeyId: k.id, scopes: b.scopes });
      return k;
    });
    reply.status(201);
    return { key, token };
  });

  api.delete("/me/api-keys/:id", pre, async (req, reply) => {
    const u = own(req);
    await tx(db, async (c) => {
      const k = (await c.query("DELETE FROM login_session WHERE key_id = $1 AND account_id = $2 AND club_id = $3 RETURNING key_id AS id, key_scopes AS scopes", [(req.params as { id: string }).id, u.accountId, u.clubId])).rows[0];
      if (!k) throw new HttpError(404, "not_found");
      await audit(c, u, "auth", "api_key.delete", { apiKeyId: k.id, scopes: k.scopes });
    });
    return reply.status(204).send();
  });
}
