// Plan logic of the GeTu packet: pure functions on codes and times, no names, no I/O, no clock (ADR 0013 decision 3).

export { sealedFields } from "./sealed.js";

export type Settings = { rotation: string[]; perSession: number };

/** The next `perSession` entries of the ring after the last resource held; start at the first entry when there is none. */
export function next(settings: Settings | null, last: string[] | undefined): string[] {
  if (!settings?.rotation.length || !settings.perSession) return [];
  const { rotation, perSession } = settings;
  const prev = last?.length ? rotation.indexOf(last[last.length - 1]) : -1;
  return Array.from({ length: perSession }, (_, k) => rotation[(prev + 1 + k) % rotation.length]);
}

/** One group session; `who` is carried to the output untouched. `planned` false items are ignored. */
export type ClashInput<W> = { date: string; facility: string; start: string; end: string; resources: string[]; planned: boolean; who: W };
export type Clash<W> = { date: string; facility: string; resource: string; from: string; to: string; capacity: number; who: W[] };
export type Capacity = Record<string, Record<string, number>>; // facility id -> resource code -> count; a missing code counts as 0

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(Math.round(m) / 60)).padStart(2, "0")}:${String(Math.round(m) % 60).padStart(2, "0")}`;
const fix = (m: number) => Math.round(m * 1e6) / 1e6; // block borders are fractions of minutes; equal borders must compare equal

/** Resources are ordered blocks of equal length. Per date, facility and resource: every maximal time span in which more planned group sessions are on the resource than the facility has of it. Touching ends do not overlap. */
export function clashes<W>(items: ClashInput<W>[], capacity: Capacity): Clash<W>[] {
  const out: Clash<W>[] = [];
  const planned = items.filter((g) => g.planned);
  for (const key of new Set(planned.map((g) => `${g.date}|${g.facility}`))) {
    const mine = planned.filter((g) => `${g.date}|${g.facility}` === key);
    const blocks = mine.flatMap((g) => {
      const a = mins(g.start), d = (mins(g.end) - a) / (g.resources.length || 1);
      return g.resources.map((resource, k) => ({ resource, from: fix(a + k * d), to: fix(a + (k + 1) * d), who: g.who }));
    });
    for (const resource of new Set(blocks.map((b) => b.resource))) {
      const bs = blocks.filter((b) => b.resource === resource);
      const cap = capacity[mine[0].facility]?.[resource] ?? 0;
      const cuts = [...new Set(bs.flatMap((b) => [b.from, b.to]))].sort((a, b) => a - b);
      let span: { from: number; to: number; who: W[] } | null = null;
      for (let i = 0; i < cuts.length - 1; i++) {
        const active = bs.filter((b) => b.from <= cuts[i] && b.to >= cuts[i + 1]);
        if (active.length <= cap) { span = null; continue; }
        if (!span) {
          span = { from: cuts[i], to: cuts[i + 1], who: [] };
          out.push({ date: mine[0].date, facility: mine[0].facility, resource, from: "", to: "", capacity: cap, who: span.who });
        }
        span.to = cuts[i + 1];
        for (const b of active) if (!span.who.includes(b.who)) span.who.push(b.who);
        Object.assign(out[out.length - 1], { from: hhmm(span.from), to: hhmm(span.to) });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from) || a.resource.localeCompare(b.resource));
}
