import type { FastifyInstance } from "fastify";
import { audit } from "./audit.js";
import { auth, isJs } from "./auth.js";
import { tx, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";

export type Season = { startMonth: number; startDay: number };
export const DEFAULT_SEASON: Season = { startMonth: 8, startDay: 1 };
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // no 29 February: it would not exist every year
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const label = (s: Season) => `${s.startDay}. ${MONTHS[s.startMonth - 1]}`;

/** The club's season start (club setting `season`), 1 August until changed. */
export const getSeason = async (q: Q): Promise<Season> => (await q.query("SELECT value FROM setting WHERE key = 'season'")).rows[0]?.value ?? DEFAULT_SEASON;

export function seasonRoutes(api: FastifyInstance, db: Db) {
  api.get("/settings/season", { preValidation: auth(db) }, async () => getSeason(db));

  api.put("/settings/season", {
    preValidation: auth(db),
    schema: { body: { type: "object", additionalProperties: false, required: ["startMonth", "startDay"], properties: { startMonth: { type: "integer", minimum: 1, maximum: 12 }, startDay: { type: "integer", minimum: 1, maximum: 31 } } } },
  }, async (req) => {
    const b = req.body as Season;
    if (!isJs(req.user!) && !req.user!.roles.includes("club_admin")) throw new HttpError(403, "forbidden");
    if (b.startDay > DAYS[b.startMonth - 1]) throw new HttpError(400, "validation");
    return tx(db, async (c) => {
      const old = await getSeason(c);
      await c.query("INSERT INTO setting (key, value) VALUES ('season', $1) ON CONFLICT (club_id, key) DO UPDATE SET value = EXCLUDED.value", [b]);
      if (old.startMonth !== b.startMonth || old.startDay !== b.startDay) await audit(c, req.user!, "settings", "season.update", `Saisonbeginn geändert: ${label(old)} zu ${label(b)}`, { from: old, to: b });
      return b;
    });
  });
}
