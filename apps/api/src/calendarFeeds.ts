import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { audit, fields } from "./audit.js";
import { auth } from "./auth.js";
import { now, zurichToday } from "./clock.js";
import { logErr, tx, withClub, type Db, type Q } from "./db.js";
import { HttpError } from "./errors.js";
import { checkUrl, fetchFeed } from "./feedFetch.js";
import { FeedError, parseIcs, type FeedEvent } from "./feedParse.js";
import { patchRow } from "./schedule.js";
import { idTaken } from "./sealed.js";

// Subscribed calendars (ADR 0032): a link whose events become ordinary calendar entries that follow the source until they are changed here.

const MAX_FEEDS = 20;
const HOUR = 3600_000;

type FetchText = (url: string) => Promise<string>;
let fetchText: FetchText = fetchFeed;
/** Test seam, like `setPushTransport` in apps/api/src/reminders.ts; null restores the real fetch. */
export const setFeedFetch = (f: FetchText | null) => { fetchText = f ?? fetchFeed; };

const FEED_SQL = `SELECT f.id, f.name, f.url, f.kind, f.no_training AS "noTraining", f.review_new AS "reviewNew", f.last_checked_at AS "lastCheckedAt", f.last_synced_at AS "lastSyncedAt", f.last_error AS "lastError",
  n.entries AS "entryCount", n.hidden AS "hiddenCount", n.changed AS "changedCount"
  FROM calendar_feed f CROSS JOIN LATERAL (SELECT count(*)::int AS entries, count(*) FILTER (WHERE c.hidden)::int AS hidden,
    count(*) FILTER (WHERE (c.label, c.from_date, c.to_date) <> (c.feed_label, c.feed_from, c.feed_to))::int AS changed
    FROM calendar_entry c WHERE c.club_id = f.club_id AND c.feed_id = f.id) n`;

const feedById = async (q: Q, id: string) => {
  const f = (await q.query(`${FEED_SQL} WHERE f.id = $1`, [id])).rows[0];
  if (!f) throw new HttpError(404, "not_found");
  return f;
};

/** Holds the feed against a sync until the transaction ends; every writer of a feed or of its entries takes this lock before it touches an entry. */
const lockFeed = async (c: Q, id: string) => (await c.query("SELECT url, kind, no_training AS \"noTraining\", review_new AS \"reviewNew\" FROM calendar_feed WHERE id = $1 FOR UPDATE", [id])).rows[0] as
  { url: string; kind: string; noTraining: boolean; reviewNew: boolean } | undefined;

/** The same lock for a change to one entry; an entry made by hand has no feed to lock. */
export const lockFeedOfEntry = (c: Q, entryId: string) => c.query("SELECT 1 FROM calendar_feed WHERE id = (SELECT feed_id FROM calendar_entry WHERE id = $1) FOR UPDATE", [entryId]);

/** Fetches and reads a link; `feedId` names the entries that must be found even when the source moved them into the past. Runs outside any transaction. */
async function load(q: Q, url: string, feedId: string | null) {
  const known = feedId ? (await q.query("SELECT feed_key FROM calendar_entry WHERE feed_id = $1 AND feed_to >= $2", [feedId, zurichToday()])).rows.map((r) => r.feed_key as string) : [];
  const text = await fetchText(url);
  return parseIcs(text, zurichToday(), new Set(known));
}

/** Brings the entries of a feed up to the file, by the table of ADR 0032 decision 2. The caller holds the feed's lock; `empty` changes nothing when it rolls back. */
async function apply(c: Q, feedId: string, file: { events: FeedEvent[]; broken: boolean }) {
  const today = zurichToday();
  const feed = (await lockFeed(c, feedId))!;
  const entries = (await c.query(
    `SELECT id, feed_key AS key, label, from_date::text AS "from", to_date::text AS "to", feed_label AS "feedLabel", feed_from::text AS "feedFrom", feed_to::text AS "feedTo", feed_gone AS gone
     FROM calendar_entry WHERE feed_id = $1`, [feedId])).rows;
  // An empty export, or one that holds only the past, must not clear the calendar.
  if (!file.events.some((e) => e.to >= today) && entries.some((e) => e.feedTo >= today)) throw new FeedError("empty");
  const incoming = new Map(file.events.map((e) => [e.key, e]));
  for (const e of entries) {
    const n = incoming.get(e.key);
    incoming.delete(e.key);
    const ownLabel = e.label !== e.feedLabel;
    const ownDates = e.from !== e.feedFrom || e.to !== e.feedTo;
    if (n) {
      if (e.feedTo < today && n.to < today) continue; // What has passed stays as it was.
      const next = [ownLabel ? e.label : n.label, ownDates ? e.from : n.from, ownDates ? e.to : n.to, n.label, n.from, n.to];
      if (!e.gone && next.join("\n") === [e.label, e.from, e.to, e.feedLabel, e.feedFrom, e.feedTo].join("\n")) continue;
      // A new label clears `label_ct` by the trigger of migration 046, an unchanged one keeps it.
      await c.query("UPDATE calendar_entry SET label = $2, from_date = $3, to_date = $4, feed_label = $5, feed_from = $6, feed_to = $7, feed_gone = false WHERE id = $1", [e.id, ...next]);
    } else if (e.feedTo >= today && !file.broken) {
      if (!ownLabel && !ownDates) await c.query("DELETE FROM calendar_entry WHERE id = $1", [e.id]);
      else if (!e.gone) await c.query("UPDATE calendar_entry SET feed_gone = true WHERE id = $1", [e.id]);
    }
  }
  const skipped = new Set((await c.query("SELECT feed_key FROM calendar_feed_skip WHERE feed_id = $1", [feedId])).rows.map((r) => r.feed_key));
  const created = [...incoming.values()].filter((n) => n.to >= today && !skipped.has(n.key));
  await c.query(
    `INSERT INTO calendar_entry (from_date, to_date, label, kind, no_training, feed_id, feed_key, feed_from, feed_to, feed_label, hidden)
     SELECT f, t, l, $5, $6, $7, k, f, t, l, $8 FROM unnest($1::date[], $2::date[], $3::text[], $4::text[]) AS x(f, t, l, k)`,
    [created.map((n) => n.from), created.map((n) => n.to), created.map((n) => n.label), created.map((n) => n.key), feed.kind, feed.noTraining, feedId, feed.reviewNew]);
  await c.query("UPDATE calendar_feed SET last_checked_at = $2, last_synced_at = $2, last_error = NULL WHERE id = $1", [feedId, now()]);
}

type Run = <T>(fn: (c: pg.PoolClient) => Promise<T>) => Promise<T>;
/** Single statements through `run`, so that no transaction stays open while a file is fetched. */
const query = (run: Run) => ({ query: (sql: string, args: unknown[]) => run((c) => c.query(sql, args)) }) as unknown as Q;

/** One sync of one feed. A failure of the source changes no entry and is kept as `lastError`; `after` runs in the transaction that ends the sync either way. */
async function syncFeed(run: Run, id: string, after: (c: pg.PoolClient) => Promise<unknown> = async () => {}) {
  const url = (await run((c) => c.query("SELECT url FROM calendar_feed WHERE id = $1", [id]))).rows[0]?.url as string | undefined;
  if (url === undefined) throw new HttpError(404, "not_found");
  try {
    const file = await load(query(run), url, id);
    await run(async (c) => {
      // Removed or pointed elsewhere while the file was fetched: this file no longer counts.
      if ((await lockFeed(c, id))?.url !== url) return;
      await apply(c, id, file);
      await after(c);
    });
  } catch (e) {
    if (!(e instanceof FeedError)) throw e;
    await run(async (c) => {
      await c.query("UPDATE calendar_feed SET last_checked_at = $3, last_error = $4 WHERE id = $1 AND url = $2", [id, url, now(), e.code]);
      await after(c);
    });
  }
}

/** A failure of the source as the answer of a write that stores nothing. */
const refused = (e: unknown) => (e instanceof FeedError ? new HttpError(400, `feed_${e.code}`) : e);

const props = {
  name: { type: "string", minLength: 1, maxLength: 100, pattern: "\\S" },
  url: { type: "string", minLength: 1, maxLength: 2000 },
  kind: { type: "string", enum: ["school_holidays", "public_holiday", "hall_closed", "competition", "event"] },
  noTraining: { type: "boolean" },
  reviewNew: { type: "boolean" },
};
const cols = { name: "name", url: "url", kind: "kind", noTraining: "no_training", reviewNew: "review_new" };
type Body = { id?: string; name?: string; url?: string; kind?: string; noTraining?: boolean; reviewNew?: boolean };

/** Version 2 only. The link can be a secret address, so even reading needs head_coach. */
export function calendarFeedRoutes(api: FastifyInstance, db: Db) {
  const head = { preValidation: auth(db, "head_coach") };
  /** Refuses the feed over the limit, and serialises the creations of one club so two at once cannot both pass. */
  const checkLimit = async (c: Q) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('calendar_feeds:' || current_setting('app.club_id')))");
    if ((await c.query("SELECT count(*)::int AS n FROM calendar_feed")).rows[0].n >= MAX_FEEDS) throw new HttpError(409, "feed_limit");
  };

  api.get("/calendar/feeds", head, async () => (await db.query(`${FEED_SQL} ORDER BY f.name, f.id`)).rows);

  api.post("/calendar/feeds", {
    ...head,
    schema: { body: { type: "object", additionalProperties: false, required: ["name", "url"], properties: { id: { type: "string", format: "uuid" }, ...props } } },
  }, async (req, reply) => {
    const b = req.body as Body & { name: string; url: string };
    await tx(db, checkLimit); // Before the fetch, so a club at its limit makes the server open nothing.
    let id: string;
    try {
      checkUrl(b.url);
      const file = await load(db, b.url, null);
      id = await tx(db, async (c) => {
        await checkLimit(c);
        const id = (await idTaken(() => c.query(
          "INSERT INTO calendar_feed (id, name, url, kind, no_training, review_new) VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, COALESCE($4, 'event'), $5, $6) RETURNING id",
          [b.id ?? null, b.name.trim(), b.url.trim(), b.kind ?? null, b.noTraining ?? false, b.reviewNew ?? false]))).rows[0].id as string;
        await apply(c, id, file);
        await audit(c, req.user!, "calendar", "calendar_feed.create", { feedId: id });
        return id;
      });
    } catch (e) {
      throw refused(e);
    }
    reply.status(201);
    return feedById(db, id);
  });

  api.patch("/calendar/feeds/:id", { ...head, schema: { body: { type: "object", additionalProperties: false, properties: props } } }, async (req) => {
    const { id } = req.params as { id: string };
    const b = req.body as Body;
    const old = await feedById(db, id);
    const set = { ...b, ...(b.name !== undefined && { name: b.name.trim() }), ...(b.url !== undefined && { url: b.url.trim() }) };
    const moved = set.url !== undefined && set.url !== old.url;
    try {
      if (moved) checkUrl(set.url!);
      const file = moved ? await load(db, set.url!, id) : null;
      await tx(db, async (c) => {
        if (!(await lockFeed(c, id))) throw new HttpError(404, "not_found");
        await patchRow(c, "calendar_feed", id, set, cols);
        if (file) await apply(c, id, file);
        await audit(c, req.user!, "calendar", "calendar_feed.update", { feedId: id, fields: fields(b) });
      });
    } catch (e) {
      throw refused(e);
    }
    return feedById(db, id);
  });

  api.delete("/calendar/feeds/:id", { ...head, schema: { querystring: { type: "object", required: ["entries"], properties: { entries: { type: "string", enum: ["keep", "delete"] } } } } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const { entries } = req.query as { entries: "keep" | "delete" };
    await tx(db, async (c) => {
      if (!(await lockFeed(c, id))) throw new HttpError(404, "not_found");
      if (entries === "keep") {
        // A hidden entry would stay without anyone seeing why it exists.
        await c.query("DELETE FROM calendar_entry WHERE feed_id = $1 AND hidden", [id]);
        await c.query("UPDATE calendar_entry SET feed_id = NULL, feed_key = NULL, feed_label = NULL, feed_from = NULL, feed_to = NULL, feed_gone = false WHERE feed_id = $1", [id]);
      } else await c.query("DELETE FROM calendar_entry WHERE feed_id = $1", [id]);
      await c.query("DELETE FROM calendar_feed WHERE id = $1", [id]);
      await audit(c, req.user!, "calendar", "calendar_feed.delete", { feedId: id, entries });
    });
    return reply.status(204).send();
  });

  api.post("/calendar/feeds/:id/sync", head, async (req) => {
    const { id } = req.params as { id: string };
    await syncFeed((fn) => tx(db, fn), id, (c) => audit(c, req.user!, "calendar", "calendar_feed.sync", { feedId: id }));
    return feedById(db, id);
  });
}

/** Syncs every feed not checked for an hour, of the active clubs with the feature, one after another. One feed's failure does not stop the others. */
export async function syncDueFeeds(db: Db, at: Date, log: (e: unknown) => void = (e) => console.error("calendar feed:", logErr(e))) {
  for (const club of (await db.query("SELECT id FROM club WHERE status = 'active' AND 'trainingsplan' = ANY(features)")).rows) {
    try {
      const due = await withClub(db, club.id, (c) => c.query("SELECT id FROM calendar_feed WHERE last_checked_at IS NULL OR last_checked_at <= $1 ORDER BY last_checked_at NULLS FIRST", [new Date(at.getTime() - HOUR)]));
      for (const f of due.rows) await syncFeed((fn) => withClub(db, club.id, fn), f.id).catch(log);
    } catch (e) {
      log(e);
    }
  }
}

/** A ten-minute timer, like `startReminderWorker` in apps/api/src/reminders.ts. shortcut: one API instance, so one worker; two would only fetch twice, since a sync locks its feed: upgrade when the API runs more than once. */
export function startCalendarFeedWorker(db: Db) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await syncDueFeeds(db, now()); } catch (e) { console.error("calendar feeds:", logErr(e)); } finally { busy = false; }
  }, 600_000).unref();
}
