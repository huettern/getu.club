import { createHash } from "node:crypto";
import vm from "node:vm";
import ICAL from "ical.js";
import { addDays } from "./plan.js";

// Reads an iCalendar file (RFC 5545) into calendar entries with whole days (ADR 0032). The file is untrusted: every loop is bounded.

/** The codes a feed can fail with: `lastError` of a feed, and after `feed_` the problem code of a refused write. */
export type FeedErrorCode = "not_allowed" | "unreachable" | "http_status" | "too_large" | "not_ics" | "empty" | "too_many";
export class FeedError extends Error {
  constructor(public code: FeedErrorCode) { super(code); }
}

/** One entry of the file: `from` and `to` are days in Europe/Zurich, both inside the entry. */
export type FeedEvent = { key: string; from: string; to: string; label: string };

const MAX_ENTRIES = 2000;
const MAX_STEPS = 100_000; // Occurrences looked at in one file, including those long past.
const MAX_MS = 5000;
const ZURICH = "Europe/Zurich";

const sha = (s: string) => createHash("sha256").update(s).digest("base64url");

const formats = new Map<string, Intl.DateTimeFormat | null>();
/** The formatter of an IANA (time zone database) zone, or null when `tz` is not one. */
const formatOf = (tz: string) => {
  let f = formats.get(tz);
  if (f === undefined) {
    try { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch { f = null; }
    if (formats.size < 500) formats.set(tz, f); // The names come from the file, so the cache is bounded.
  }
  return f;
};
/** The wall clock of `tz` at an instant, as the milliseconds of the same reading in UTC. */
const wallIn = (tz: string, at: number) => {
  const p: Record<string, string> = {};
  for (const x of formatOf(tz)!.formatToParts(at)) p[x.type] = x.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
};
const dayOf = (t: ICAL.Time) => `${String(t.year).padStart(4, "0")}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
const utcOf = (t: ICAL.Time) => new Date(0).setUTCFullYear(t.year, t.month - 1, t.day) + (t.hour * 3600 + t.minute * 60 + t.second) * 1000;

/** The instant of a timed value: UTC, the IANA zone of its TZID, the file's own VTIMEZONE, else («floating») Zurich time. */
const instantOf = (t: ICAL.Time, tzid?: string) => {
  const wall = utcOf(t);
  if (t.zone?.tzid === "UTC") return wall;
  const tz = tzid && formatOf(tzid) ? tzid : t.zone && t.zone.tzid !== "floating" ? null : ZURICH;
  if (!tz) return t.toUnixTime() * 1000;
  const guess = wall - (wallIn(tz, wall) - wall);
  return wall - (wallIn(tz, guess) - guess); // The second pass settles the hours around a change to or from summer time.
};
const zurichDay = (at: number) => new Date(wallIn(ZURICH, at)).toISOString().slice(0, 10);

/** What identifies one occurrence of a series: its original day, or its original instant, so that a zone spelling does not matter. */
const idOf = (t: ICAL.Time, tzid?: string) => (t.isDate ? dayOf(t) : new Date(instantOf(t, tzid)).toISOString());

const tzidOf = (p: ICAL.Property | null) => (p?.getParameter("tzid") as string | undefined) || undefined;

type Item = {
  uid: string; label: string; cancelled: boolean;
  start: ICAL.Time; tzid?: string; id: string;
  /** Length in days after the first one (all-day), or in milliseconds (timed). */
  length: number;
  recurrenceId?: string;
  component: ICAL.Component;
};

const read = (component: ICAL.Component): Item => {
  const startProp = component.getFirstProperty("dtstart")!;
  const start = startProp.getFirstValue() as ICAL.Time;
  const tzid = tzidOf(startProp);
  const endProp = component.getFirstProperty("dtend");
  const duration = component.getFirstPropertyValue("duration") as ICAL.Duration | null;
  let end = endProp?.getFirstValue() as ICAL.Time | undefined;
  if (!end && duration) { end = start.clone(); end.addDuration(duration); }
  let length = 0;
  if (start.isDate) length = end ? Math.max(0, (utcOf(end) - utcOf(start)) / 86400_000 - 1) : 0; // The end day of iCalendar is exclusive.
  else if (end) length = Math.max(0, instantOf(end, endProp ? tzidOf(endProp) : tzid) - instantOf(start, tzid));
  if (!Number.isFinite(length) || !Number.isFinite(utcOf(start))) throw new Error("bad time");
  // Control characters would break the database (NUL) or the layout.
  const clean = (v: unknown) => String(v ?? "").replace(/[\x00-\x1f\x7f\s]+/g, " ").trim();
  const summary = clean(component.getFirstPropertyValue("summary"));
  const label = Array.from(summary).slice(0, 200).join("").trim() || "Ohne Titel";
  const id = idOf(start, tzid);
  const uid = clean(component.getFirstPropertyValue("uid")) || `nouid:${sha(`${summary}\n${id}`)}`;
  const recurrence = component.getFirstProperty("recurrence-id");
  return {
    uid, label, start, tzid, id, length, component,
    cancelled: clean(component.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED",
    recurrenceId: recurrence ? idOf(recurrence.getFirstValue() as ICAL.Time, tzidOf(recurrence)) : undefined,
  };
};

const daysOf = (start: ICAL.Time, tzid: string | undefined, length: number) => {
  if (start.isDate) return { from: dayOf(start), to: addDays(dayOf(start), length) };
  const at = instantOf(start, tzid);
  // An event that ends at midnight does not take the next day.
  return { from: zurichDay(at), to: zurichDay(length > 0 ? at + length - 1 : at) };
};

function parse(text: string, onBroken: () => void): ICAL.Component[] {
  let jcal: any;
  try {
    jcal = ICAL.parse(text);
  } catch {
    onBroken();
    // One event with a broken line must not lose the rest: leave out the events that cannot be read alone.
    const ok = (block: string) => { try { ICAL.parse(`BEGIN:VCALENDAR\r\n${block}\r\nEND:VCALENDAR`); return true; } catch { return false; } };
    try { jcal = ICAL.parse(text.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT[ \t]*$/gm, (b) => (ok(b) ? b : ""))); } catch { throw new FeedError("not_ics"); }
  }
  return (Array.isArray(jcal[0]) ? jcal : [jcal]).map((j: any) => new ICAL.Component(j));
}

function expand(text: string, today: string, known: Set<string>) {
  const body = text.replace(/^\uFEFF/, "").trimStart();
  if (!/^BEGIN:VCALENDAR/i.test(body)) throw new FeedError("not_ics");
  const horizon = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`; // Events start within 24 months.
  const series = new Map<string, { masters: Item[]; overrides: Map<string, Item> }>();
  let broken = false; // Something could not be read, so a missing key does not mean that the source removed it.
  for (const calendar of parse(body, () => { broken = true; })) {
    for (const component of calendar.getAllSubcomponents("vevent")) {
      try {
        const item = read(component);
        const s = series.get(item.uid) ?? { masters: [], overrides: new Map<string, Item>() };
        series.set(item.uid, s);
        if (item.recurrenceId) s.overrides.set(item.recurrenceId, item);
        else s.masters.push(item);
      } catch { broken = true; }
    }
  }

  const out = new Map<string, FeedEvent>();
  let current = 0;
  let steps = 0;
  const step = () => { if (++steps > MAX_STEPS) throw new FeedError("too_many"); };
  const keyOf = (key: string) => (key.length > 250 ? `sha256:${sha(key)}` : key);
  const emit = (rawKey: string, days: { from: string; to: string }, label: string) => {
    const key = keyOf(rawKey);
    const { from, to } = days;
    // A past event is only of interest when an entry to come has its key: the source moved it into the past.
    if (!known.has(key) && (to < today || from >= horizon)) return;
    if (!/^(19|[2-9]\d)\d\d-/.test(from) || to.length !== 10) return;
    if (!out.has(key) && to >= today && ++current > MAX_ENTRIES) throw new FeedError("too_many");
    out.set(key, { key, from, to, label });
  };
  const knownUids = new Set([...known].map((k) => k.split(" /")[0]));
  const soon = addDays(today, -3);
  const late = addDays(horizon, 3);

  for (const [uid, { masters, overrides }] of series) {
    const used = new Set<string>();
    for (const m of masters) {
      step();
      // Some exports repeat a UID for different events: their start then tells them apart.
      const base = masters.length > 1 ? `${uid} /${m.id}` : uid;
      try {
        const rules = m.component.getAllProperties("rrule").map((p) => p.getFirstValue() as ICAL.Recur);
        const rdates = m.component.getAllProperties("rdate").flatMap((p) => p.getValues().map((v: any) => ({ time: (v.start ?? v) as ICAL.Time, tzid: tzidOf(p) })));
        if (!rules.length && !rdates.length) {
          if (!m.cancelled) emit(base, daysOf(m.start, m.tzid, m.length), m.label);
          continue;
        }
        const excluded = new Set(m.component.getAllProperties("exdate").flatMap((p) => p.getValues().map((v: any) => idOf(v, tzidOf(p)))));
        const occurrence = (start: ICAL.Time, tzid: string | undefined) => {
          step();
          // Skips the costly time zone work for what is long past.
          if (!knownUids.has(uid) && start.isDate === m.start.isDate && addDays(dayOf(start), start.isDate ? m.length : Math.ceil(m.length / 86400_000)) < soon) return;
          const id = idOf(start, tzid);
          const override = overrides.get(id);
          if (override) used.add(id);
          const item = override ?? m;
          if (item.cancelled || (!override && (excluded.has(id) || excluded.has(dayOf(start))))) return;
          emit(`${base} /${id}`, override ? daysOf(override.start, override.tzid, override.length) : daysOf(start, tzid, m.length), item.label);
        };
        occurrence(m.start, m.tzid);
        for (const r of rdates) occurrence(r.time, r.tzid);
        for (const rule of rules) {
          const iterator = rule.iterator(m.start);
          for (let t = iterator.next(); t && dayOf(t) <= late; t = iterator.next()) occurrence(t, m.tzid);
        }
      } catch (e) {
        if (e instanceof FeedError) throw e;
        broken = true;
      }
    }
    // shortcut: RANGE=THISANDFUTURE of RECURRENCE-ID is not read, such an override changes one occurrence; upgrade when a source uses it.
    for (const [id, o] of overrides) {
      if (used.has(id) || o.cancelled) continue;
      step();
      try { emit(`${uid} /${id}`, daysOf(o.start, o.tzid, o.length), o.label); } catch (e) { if (e instanceof FeedError) throw e; broken = true; }
    }
  }
  return { events: [...out.values()], broken };
}

/**
 * The entries of a file: those that end today or later and start within 24 months, and those of `known` keys whatever their date.
 * `broken` says that some events could not be read and are missing. Throws `FeedError` (`not_ics`, `too_many`).
 * The time limit is the backstop for a rule that makes the recurrence library loop without ever returning (such as every 30 February):
 * only the virtual machine module of Node can interrupt synchronous code.
 */
export function parseIcs(text: string, today: string, known: Set<string> = new Set()): { events: FeedEvent[]; broken: boolean } {
  try {
    return vm.runInNewContext("run()", { run: () => expand(text, today, known) }, { timeout: MAX_MS });
  } catch (e: any) {
    if (e instanceof FeedError) throw e;
    // A stack overflow from absurd nesting ends up here too.
    throw new FeedError(e?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT" ? "too_many" : "not_ics");
  }
}
