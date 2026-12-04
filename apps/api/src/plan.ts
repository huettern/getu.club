import { createHash } from "node:crypto";
import { HttpError } from "./errors.js";

// Pure schedule generation: rules + existing rows + range in, a diff out. No database, no clock (today is a parameter).

export type HallRef = { id: string; name: string };
export type Resources = Record<string, Record<string, number>>; // hall id -> discipline code -> apparatus count; a missing code counts as 0

export type Rules = {
  trainings: { id: string; name: string; color: string; pos: number; archived: boolean }[];
  times: { id: string; trainingId: string; weekday: number; start: string; end: string; hall: HallRef }[];
  groups: { id: string; trainingId: string; name: string; coachesNeeded: number; rotation: string[]; perSession: number; pos: number; archived: boolean }[];
  regular: { groupId: string; timeId: string; personId: string }[];
  calendar: { from: string; to: string; label: string; noTraining: boolean; trainingId: string | null; hallId: string | null }[];
  absencesA: { personId: string; date: string }[];
  resources: Resources;
  people: Record<string, string>; // id -> name, for the preview
};
export type ExistingSlot = { personId: string | null; origin: string | null };
export type ExistingGroupSession = { id: string; groupId: string; disciplines: string[]; status: string; edited: boolean; slots: (ExistingSlot & { id: string })[] };
export type ExistingSession = { id: string; trainingId: string; timeId: string | null; date: string; start: string; end: string; hall: HallRef; status: string; edited: boolean; groups: ExistingGroupSession[] };
export type Existing = {
  sessions: ExistingSession[]; // dates inside the range
  lastDisciplines: Record<string, string[]>; // per group: disciplines of its latest group session before the range with any
};
export type Mode = "fill" | "rebuild";

export type Op =
  | { op: "createSession"; trainingId: string; timeId: string; date: string; start: string; end: string; hallId: string; groups: { groupId: string; disciplines: string[]; slots: (string | null)[] }[] }
  | { op: "createGroupSession"; sessionId: string; groupId: string; disciplines: string[]; slots: (string | null)[] }
  | { op: "updateSession"; id: string; start: string; end: string; hallId: string }
  | { op: "updateGroupSession"; id: string; disciplines: string[]; slots?: { deleteIds: string[]; add: (string | null)[] } }
  | { op: "removeSession"; id: string };
export type Before = { disciplines: string[]; coaches: { name: string | null }[] };
export type Item = {
  action: "create" | "update" | "unchanged" | "remove" | "kept" | "conflict";
  date: string; training: string; color: string; startTime: string; endTime: string; hall: HallRef;
  groups: { group: string; action: "create" | "update" | "unchanged" | "kept" | "remove"; before: Before | null; disciplines: string[]; coaches: { name: string | null }[] }[];
  reason?: string;
};
export type Summary = { create: number; update: number; unchanged: number; remove: number; kept: number; conflicts: number; clashes: number };
export type Skipped = { date: string; training: string | null; label: string };
export type Diff = { items: Item[]; skipped: Skipped[]; summary: Summary; clashes: Clash[]; ops: Op[]; token: string };

export type ClashInput = { date: string; hall: HallRef; start: string; end: string; training: string; group: string; disciplines: string[]; planned: boolean };
export type Clash = { date: string; hall: HallRef; discipline: string; from: string; to: string; capacity: number; groups: { training: string; group: string }[] };

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(Math.round(m) / 60)).padStart(2, "0")}:${String(Math.round(m) % 60).padStart(2, "0")}`;
const fix = (m: number) => Math.round(m * 1e6) / 1e6; // block borders are fractions of minutes; equal borders must compare equal

/** Disciplines are ordered blocks of equal length. Per date, hall and discipline: every maximal time span in which more planned group sessions are on the discipline than the hall has of it. Touching ends do not overlap. */
export function findClashes(items: ClashInput[], resources: Resources): Clash[] {
  const out: Clash[] = [];
  const planned = items.filter((g) => g.planned);
  for (const key of new Set(planned.map((g) => `${g.date}|${g.hall.id}`))) {
    const mine = planned.filter((g) => `${g.date}|${g.hall.id}` === key);
    const blocks = mine.flatMap((g) => {
      const a = mins(g.start), d = (mins(g.end) - a) / (g.disciplines.length || 1);
      return g.disciplines.map((discipline, k) => ({ discipline, from: fix(a + k * d), to: fix(a + (k + 1) * d), who: { training: g.training, group: g.group } }));
    });
    for (const discipline of new Set(blocks.map((b) => b.discipline))) {
      const bs = blocks.filter((b) => b.discipline === discipline);
      const capacity = resources[mine[0].hall.id]?.[discipline] ?? 0;
      const cuts = [...new Set(bs.flatMap((b) => [b.from, b.to]))].sort((a, b) => a - b);
      let span: { from: number; to: number; groups: { training: string; group: string }[] } | null = null;
      for (let i = 0; i < cuts.length - 1; i++) {
        const active = bs.filter((b) => b.from <= cuts[i] && b.to >= cuts[i + 1]);
        if (active.length <= capacity) { span = null; continue; }
        if (!span) {
          span = { from: cuts[i], to: cuts[i + 1], groups: [] };
          out.push({ date: mine[0].date, hall: mine[0].hall, discipline, from: "", to: "", capacity, groups: span.groups });
        }
        span.to = cuts[i + 1];
        for (const b of active) if (!span.groups.some((g) => g.training === b.who.training && g.group === b.who.group)) span.groups.push(b.who);
        Object.assign(out[out.length - 1], { from: hhmm(span.from), to: hhmm(span.to) });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from) || a.discipline.localeCompare(b.discipline));
}

/** ISO weekday of a YYYY-MM-DD date, 1 = Monday. */
export const isoWeekday = (d: string) => ((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

const sameSlots = (a: (string | null)[], b: (string | null)[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** The next `perSession` entries of the ring after the last discipline held; start at the first entry when there is none. */
export function nextDisciplines(rotation: string[], perSession: number, last: string[] | undefined): string[] {
  if (!rotation.length || !perSession) return [];
  const prev = last?.length ? rotation.indexOf(last[last.length - 1]) : -1;
  return Array.from({ length: perSession }, (_, k) => rotation[(prev + 1 + k) % rotation.length]);
}

export function computeDiff(rules: Rules, existing: Existing, range: { from: string; to: string; mode?: Mode }, today: string): Diff {
  const { from, to } = range;
  const mode = range.mode ?? "fill";
  if (!(from >= today) || to < from || to > addDays(from, 366)) throw new HttpError(400, "validation");

  const training = new Map(rules.trainings.map((t) => [t.id, t]));
  const person = (id: string | null) => ({ name: id ? rules.people[id] ?? id : null });
  const absent = new Set(rules.absencesA.map((a) => `${a.personId}|${a.date}`));
  const last = new Map(Object.entries(existing.lastDisciplines));
  const items: Item[] = [];
  const skipped: Skipped[] = [];
  const ops: Op[] = [];
  const finals: ClashInput[] = []; // the plan as it will be after applying
  const seen = new Set<string>(); // existing session ids the rules still produce
  const holds = (g: ExistingGroupSession) => g.slots.some((s) => s.origin === "claimed" || s.origin === "assigned");

  const expectedSlots = (g: Rules["groups"][number], timeId: string, date: string, keep: (string | null)[]) => {
    const slots = rules.regular.filter((r) => r.groupId === g.id && r.timeId === timeId && !keep.includes(r.personId)).map((r) => (absent.has(`${r.personId}|${date}`) ? null : r.personId));
    while (slots.length + keep.length < g.coachesNeeded) slots.push(null);
    return slots;
  };

  for (let date = from; date <= to; date = addDays(date, 1)) {
    const onDay = rules.times.filter((t) => t.weekday === isoWeekday(date) && !training.get(t.trainingId)!.archived);
    const off = rules.calendar.filter((c) => c.noTraining && c.from <= date && date <= c.to);
    // an entry covers a time when it has no scope, or its training or hall is the time's
    const covers = (c: Rules["calendar"][number], t: Rules["times"][number]) => (c.trainingId ? c.trainingId === t.trainingId : c.hallId ? c.hallId === t.hall.id : true);
    for (const c of off) {
      if (c.hallId) for (const name of new Set(onDay.filter((t) => covers(c, t)).map((t) => training.get(t.trainingId)!.name))) skipped.push({ date, training: name, label: c.label }); // a hall entry names each training it stops
      else if (onDay.some((t) => covers(c, t))) skipped.push({ date, training: c.trainingId ? training.get(c.trainingId)?.name ?? null : null, label: c.label });
    }
    const expected = onDay
      .filter((t) => !off.some((c) => covers(c, t)))
      .sort((a, b) => a.start.localeCompare(b.start) || training.get(a.trainingId)!.pos - training.get(b.trainingId)!.pos);

    for (const t of expected) {
      const tr = training.get(t.trainingId)!;
      const groups = rules.groups.filter((g) => g.trainingId === t.trainingId && !g.archived).sort((a, b) => a.pos - b.pos);
      const ex = existing.sessions.find((s) => s.trainingId === t.trainingId && s.date === date && (s.timeId === t.id || s.start === t.start));
      if (ex) seen.add(ex.id);

      // rebuild brings a generated, un-edited session in line with its time
      const sessionFix = !!ex && mode === "rebuild" && !ex.edited && !!ex.timeId && (ex.start !== t.start || ex.end !== t.end || ex.hall.id !== t.hall.id);
      const eff = ex && !sessionFix ? { hall: ex.hall, start: ex.start, end: ex.end, planned: ex.status === "planned" } : { hall: t.hall, start: t.start, end: t.end, planned: ex ? ex.status === "planned" : true };
      const rows: Item["groups"] = [];
      const gsOps: Op[] = [];
      const newGroups: Extract<Op, { op: "createSession" }>["groups"] = [];
      for (const g of groups) {
        const eg = ex?.groups.find((x) => x.groupId === g.id);
        const keptSlots = eg ? eg.slots.filter((s) => s.origin === "claimed" || s.origin === "assigned") : [];
        const cur: Before | null = eg ? { disciplines: eg.disciplines, coaches: eg.slots.map((s) => person(s.personId)) } : null;
        let disciplines: string[];
        let slots: (string | null)[];
        let action: Item["groups"][number]["action"];
        let before: Before | null = null;
        if (eg && (mode === "fill" || eg.edited || ex!.edited)) {
          // untouched: existing row; it still feeds the rotation
          disciplines = eg.disciplines;
          slots = eg.slots.map((s) => s.personId);
          action = mode === "rebuild" && (eg.edited || ex!.edited || holds(eg)) ? "kept" : "unchanged";
        } else {
          disciplines = nextDisciplines(g.rotation, g.perSession, last.get(g.id));
          const exp = expectedSlots(g, t.id, date, keptSlots.map((s) => s.personId));
          slots = [...keptSlots.map((s) => s.personId), ...exp];
          action = "create";
          if (!eg) {
            if (ex) gsOps.push({ op: "createGroupSession", sessionId: ex.id, groupId: g.id, disciplines, slots });
            else newGroups.push({ groupId: g.id, disciplines, slots });
          } else {
            const replaceable = eg.slots.filter((s) => s.origin !== "claimed" && s.origin !== "assigned");
            const same = sameSlots(replaceable.map((s) => s.personId), exp);
            if (!same || JSON.stringify(disciplines) !== JSON.stringify(eg.disciplines)) {
              gsOps.push({ op: "updateGroupSession", id: eg.id, disciplines, slots: same ? undefined : { deleteIds: replaceable.map((s) => s.id), add: exp } });
              action = "update";
              before = cur;
            } else action = holds(eg) ? "kept" : "unchanged";
          }
        }
        const planned = eff.planned && (eg?.status ?? "planned") === "planned";
        if (disciplines.length && planned) last.set(g.id, disciplines); // cancelled rows do not advance the rotation
        rows.push({ group: g.name, action, before, disciplines, coaches: slots.map(person) });
        finals.push({ date, ...eff, planned, training: tr.name, group: g.name, disciplines });
      }

      if (!ex) {
        ops.push({ op: "createSession", trainingId: t.trainingId, timeId: t.id, date, start: t.start, end: t.end, hallId: t.hall.id, groups: newGroups });
        items.push({ action: "create", date, training: tr.name, color: tr.color, startTime: t.start, endTime: t.end, hall: t.hall, groups: rows });
        continue;
      }
      if (sessionFix) {
        ops.push({ op: "updateSession", id: ex.id, start: t.start, end: t.end, hallId: t.hall.id });
        for (const r of rows) if (r.action === "unchanged") Object.assign(r, { action: "update", before: { disciplines: r.disciplines, coaches: r.coaches } });
      }
      ops.push(...gsOps);
      const action: Item["action"] = mode === "rebuild" && ex.edited ? "kept"
        : rows.some((r) => r.action === "create" || r.action === "update") ? "update" : rows.some((r) => r.action === "kept") ? "kept" : "unchanged";
      items.push({
        action, date, training: tr.name, color: tr.color, startTime: eff.start, endTime: eff.end, hall: eff.hall, groups: rows,
        ...(action === "kept" && { reason: ex.edited || ex.groups.some((g) => g.edited) ? "edited" : "has claimed or assigned slots" }),
      });
    }
  }

  if (mode === "rebuild") {
    for (const s of existing.sessions.filter((s) => s.timeId && !seen.has(s.id))) {
      const tr = training.get(s.trainingId);
      const head = { date: s.date, training: tr?.name ?? "", color: tr?.color ?? "petrol", startTime: s.start, endTime: s.end, hall: s.hall };
      const rows = (action: "remove" | "kept") => s.groups.map((g) => {
        const now = { disciplines: g.disciplines, coaches: g.slots.map((x) => person(x.personId)) };
        return { group: rules.groups.find((x) => x.id === g.groupId)?.name ?? "", action, before: action === "remove" ? now : null, ...now };
      });
      const held = s.edited || s.groups.some((g) => g.edited || holds(g));
      if (held) items.push({ action: "conflict", ...head, groups: rows("kept"), reason: s.edited || s.groups.some((g) => g.edited) ? "edited" : "has claimed or assigned slots" });
      else {
        ops.push({ op: "removeSession", id: s.id });
        items.push({ action: "remove", ...head, groups: rows("remove") });
      }
    }
  }

  const removed = new Set(ops.flatMap((o) => (o.op === "removeSession" ? [o.id] : [])));
  for (const x of existing.sessions.filter((x) => !seen.has(x.id) && !removed.has(x.id)))
    for (const g of x.groups) finals.push({ date: x.date, hall: x.hall, start: x.start, end: x.end, planned: x.status === "planned" && g.status === "planned", training: training.get(x.trainingId)?.name ?? "", group: rules.groups.find((r) => r.id === g.groupId)?.name ?? "", disciplines: g.disciplines });
  const clashes = [...new Set(finals.map((f) => f.date))].sort().flatMap((d) => findClashes(finals.filter((f) => f.date === d), rules.resources));

  items.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)); // stable: ties keep training order
  skipped.sort((a, b) => a.date.localeCompare(b.date));
  const n = (a: Item["groups"][number]["action"]) => items.filter((i) => i.action !== "conflict").flatMap((i) => i.groups).filter((g) => g.action === a).length;
  const conflicts = items.filter((i) => i.action === "conflict").reduce((sum, i) => sum + i.groups.length, 0);
  const summary = { create: n("create"), update: n("update"), unchanged: n("unchanged"), remove: n("remove"), kept: n("kept"), conflicts, clashes: clashes.length };
  return { items, skipped, summary, clashes, ops, token: createHash("sha256").update(JSON.stringify({ items, skipped, summary, clashes, ops })).digest("hex") };
}
