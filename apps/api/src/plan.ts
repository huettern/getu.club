import { createHash } from "node:crypto";
import { isV2 } from "./codes.js";
import { HttpError } from "./errors.js";
import { packets, type PacketId } from "./packets.js";

// Pure schedule generation: rules + existing rows + range in, a diff out. No database, no clock (today is a parameter).

export type Recurrence = { everyWeeks?: number; startsOn?: string | null; endsOn?: string | null };
export type HallRef = { id: string; name: string };
export type Resources = Record<string, Record<string, number>>; // Hall id, then discipline code, then apparatus count; a missing code counts as 0.

export type Rules = {
  trainings: { id: string; name: string; color: string; pos: number; archived: boolean; packet?: PacketId }[]; // The packet defaults to "getu", the only one v1 writes.
  times: { id: string; trainingId: string; weekday: number; start: string; end: string; hall: HallRef }[];
  groups: { id: string; trainingId: string; name: string; coachesNeeded: number; rotation: string[]; perSession: number; pos: number; archived: boolean }[];
  regular: ({ groupId: string; timeId: string; personId: string } & Recurrence)[];
  calendar: { id?: string; from: string; to: string; label: string; noTraining: boolean; trainingId: string | null; hallId: string | null; groupIds?: string[] }[]; // `groupIds` empty or absent: the entry is not limited to groups.
  absencesA: { personId: string; date: string }[];
  resources: Resources;
  people: Record<string, string>; // Person id to name, for the preview.
};
export type ExistingSlot = { personId: string | null; origin: string | null };
export type ExistingGroupSession = { id: string; groupId: string; disciplines: string[]; status: string; edited: boolean; slots: (ExistingSlot & { id: string })[] };
export type ExistingSession = { id: string; trainingId: string; timeId: string | null; date: string; start: string; end: string; hall: HallRef; status: string; edited: boolean; groups: ExistingGroupSession[] };
export type Existing = {
  sessions: ExistingSession[]; // Sessions with dates inside the range.
  lastDisciplines: Record<string, string[]>; // Per group: the disciplines of its latest group session before the range, if any.
};
export type Mode = "fill" | "rebuild";

export type Op =
  | { op: "createSession"; trainingId: string; timeId: string; date: string; start: string; end: string; hallId: string; groups: { groupId: string; disciplines: string[]; slots: (string | null)[] }[] }
  | { op: "createGroupSession"; sessionId: string; groupId: string; disciplines: string[]; slots: (string | null)[] }
  | { op: "updateSession"; id: string; start: string; end: string; hallId: string }
  | { op: "updateGroupSession"; id: string; disciplines: string[]; slots?: { deleteIds: string[]; add: (string | null)[] } }
  | { op: "removeSession"; id: string }
  | { op: "removeGroupSession"; id: string };
export type Before = { disciplines: string[]; coaches: { personId?: string | null; name: string | null }[] };
export type Item = {
  action: "create" | "update" | "unchanged" | "remove" | "kept" | "conflict";
  date: string; trainingId?: string; training: string; color: string; startTime: string; endTime: string; hall: HallRef;
  groups: { groupId?: string; group: string; action: "create" | "update" | "unchanged" | "kept" | "remove"; before: Before | null; disciplines: string[]; coaches: { personId?: string | null; name: string | null }[] }[];
  reason?: string;
};
export type Summary = { create: number; update: number; unchanged: number; remove: number; kept: number; conflicts: number; clashes: number };
export type Skipped = { date: string; calendarEntryId?: string; trainingId?: string | null; training: string | null; label: string; groups?: { id: string; name: string }[] };
export type Diff = { items: Item[]; skipped: Skipped[]; summary: Summary; clashes: Clash[]; ops: Op[]; token: string };

export type ClashInput = { packet?: PacketId; date: string; hall: HallRef; start: string; end: string; training: string; group: string; trainingId?: string; groupId?: string; disciplines: string[]; planned: boolean };
export type Clash = { date: string; hall: HallRef; discipline: string; from: string; to: string; capacity: number; groups: { trainingId?: string; groupId?: string; training: string; group: string }[] };

/** Clashes among planned group sessions. Each packet checks only its own trainings' group sessions (decision 3 of ADR 0013, an architecture decision record). */
export function findClashes(items: ClashInput[], resources: Resources): Clash[] {
  const who = new Map<string, { trainingId?: string; groupId?: string; training: string; group: string }>(); // One object per training and group, so a packet lists each once.
  const intern = (i: ClashInput) => {
    const key = `${i.training}\0${i.group}`;
    if (!who.has(key)) who.set(key, { ...(isV2() && { trainingId: i.trainingId, groupId: i.groupId }), training: i.training, group: i.group });
    return who.get(key)!;
  };
  const halls = new Map(items.map((i) => [i.hall.id, i.hall]));
  return [...new Set(items.map((i) => i.packet ?? "getu"))].flatMap((id) =>
    packets[id].clashes(items.filter((i) => (i.packet ?? "getu") === id).map((i) => ({ date: i.date, facility: i.hall.id, start: i.start, end: i.end, resources: i.disciplines, planned: i.planned, who: intern(i) })), resources)
      .map((c) => ({ date: c.date, hall: halls.get(c.facility)!, discipline: c.resource, from: c.from, to: c.to, capacity: c.capacity, groups: c.who })));
}

/** ISO weekday of a YYYY-MM-DD date, 1 = Monday. */
export const isoWeekday = (d: string) => ((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7) + 1;
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

const monday = (d: string) => Date.parse(addDays(d, 1 - isoWeekday(d)) + "T00:00:00Z");
/** Whether a regular coach is planned on `date` (ADR 0029). Weeks are counted from the week of `startsOn`, never by week number, which jumps after a year with 53 weeks. */
export const isDue = (r: Recurrence, date: string) =>
  !(r.startsOn && date < r.startsOn) && !(r.endsOn && date > r.endsOn) && ((r.everyWeeks ?? 1) === 1 || ((monday(date) - monday(r.startsOn!)) / (7 * 86400_000)) % r.everyWeeks! === 0);

const sameSlots = (a: (string | null)[], b: (string | null)[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

export function computeDiff(rules: Rules, existing: Existing, range: { from: string; to: string; mode?: Mode }, today: string): Diff {
  const { from, to } = range;
  const mode = range.mode ?? "fill";
  if (!(from >= today) || to < from || to > addDays(from, 366)) throw new HttpError(400, "validation");

  const training = new Map(rules.trainings.map((t) => [t.id, t]));
  const person = (id: string | null) => ({ ...(isV2() && { personId: id }), name: id ? rules.people[id] ?? id : null });
  const absent = new Set(rules.absencesA.map((a) => `${a.personId}|${a.date}`));
  const last = new Map(Object.entries(existing.lastDisciplines));
  const items: Item[] = [];
  const skipped: Skipped[] = [];
  const ops: Op[] = [];
  const finals: ClashInput[] = []; // The plan as it will be after applying.
  const seen = new Set<string>(); // Existing session ids that the rules still produce.
  const holds = (g: ExistingGroupSession) => g.slots.some((s) => s.origin === "claimed" || s.origin === "assigned");

  const expectedSlots = (g: Rules["groups"][number], timeIds: string[], date: string, keep: (string | null)[]) => {
    const regular = new Set(rules.regular.filter((r) => r.groupId === g.id && timeIds.includes(r.timeId) && isDue(r, date) && !keep.includes(r.personId)).map((r) => r.personId));
    const slots = [...regular].map((p) => (absent.has(`${p}|${date}`) ? null : p));
    while (slots.length + keep.length < g.coachesNeeded) slots.push(null);
    return slots;
  };

  for (let date = from; date <= to; date = addDays(date, 1)) {
    const onDay = rules.times.filter((t) => t.weekday === isoWeekday(date) && !training.get(t.trainingId)!.archived);
    const off = rules.calendar.filter((c) => c.noTraining && c.from <= date && date <= c.to);
    const scoped = off.filter((c) => c.groupIds?.length);
    const whole = off.filter((c) => !c.groupIds?.length);
    const skips = (groupId: string) => scoped.some((c) => c.groupIds!.includes(groupId));
    const activeGroups = (trainingId: string) => rules.groups.filter((g) => g.trainingId === trainingId && !g.archived).sort((a, b) => a.pos - b.pos);
    // An entry without groups covers a time when it has no scope, or when its training or hall is the time's.
    const covers = (c: Rules["calendar"][number], t: Rules["times"][number]) => (c.trainingId ? c.trainingId === t.trainingId : c.hallId ? c.hallId === t.hall.id : true);
    // Entries with groups close a training only when together they skip all of its active groups.
    const allSkipped = (trainingId: string) => activeGroups(trainingId).length > 0 && activeGroups(trainingId).every((g) => skips(g.id));
    const closed = (t: Rules["times"][number]) => whole.some((c) => covers(c, t)) || allSkipped(t.trainingId);
    for (const c of scoped) {
      for (const tid of new Set(onDay.map((t) => t.trainingId))) {
        const names = activeGroups(tid).filter((g) => c.groupIds!.includes(g.id)).map((g) => ({ id: g.id, name: g.name }));
        if (names.length) skipped.push({ date, ...(isV2() && { calendarEntryId: c.id, trainingId: tid }), training: training.get(tid)!.name, label: c.label, ...(isV2() && { groups: names }) });
      }
    }
    for (const c of whole) {
      if (c.hallId) for (const tid of new Set(onDay.filter((t) => covers(c, t)).map((t) => t.trainingId))) { const name = training.get(tid)!.name; skipped.push({ date, ...(isV2() && { calendarEntryId: c.id, trainingId: tid }), training: name, label: c.label, ...(isV2() && { groups: [] }) }); } // A hall entry names each training it stops.
      else if (onDay.some((t) => covers(c, t))) skipped.push({ date, ...(isV2() && { calendarEntryId: c.id, trainingId: c.trainingId }), training: c.trainingId ? training.get(c.trainingId)?.name ?? null : null, label: c.label, ...(isV2() && { groups: [] }) });
    }
    // A training has one session per date and start: stored times that share both count as one, with the regular coaches of all of them.
    // The time an existing session was generated from stands for them, else the lowest id.
    const times = new Map<string, Rules["times"][number][]>();
    const linked = (t: Rules["times"][number]) => Number(existing.sessions.some((s) => s.date === date && s.timeId === t.id));
    for (const t of onDay.filter((t) => !closed(t)).sort((a, b) => linked(b) - linked(a) || a.id.localeCompare(b.id))) {
      const k = `${t.trainingId}|${t.start}`;
      times.set(k, [...(times.get(k) ?? []), t]);
    }
    const expected = [...times.values()].map((v) => v[0])
      .sort((a, b) => a.start.localeCompare(b.start) || training.get(a.trainingId)!.pos - training.get(b.trainingId)!.pos);

    for (const t of expected) {
      const tr = training.get(t.trainingId)!;
      const groups = activeGroups(t.trainingId);
      const ex = existing.sessions.find((s) => s.trainingId === t.trainingId && s.date === date && (s.timeId === t.id || s.start === t.start));
      if (ex) seen.add(ex.id);

      // A rebuild brings a generated, unedited session in line with its time.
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
        const skip = skips(g.id);
        if (skip && !eg) continue;
        if (skip && mode === "rebuild" && !(eg!.edited || ex!.edited || holds(eg!))) {
          gsOps.push({ op: "removeGroupSession", id: eg!.id });
          rows.push({ ...(isV2() && { groupId: g.id }), group: g.name, action: "remove", before: cur, disciplines: eg!.disciplines, coaches: eg!.slots.map((s) => person(s.personId)) });
          continue;
        }
        if (eg && (mode === "fill" || eg.edited || ex!.edited)) {
          // Untouched: an existing row that still feeds the rotation.
          disciplines = eg.disciplines;
          slots = eg.slots.map((s) => s.personId);
          action = mode === "rebuild" && (eg.edited || ex!.edited || holds(eg)) ? "kept" : "unchanged";
        } else {
          disciplines = packets[tr.packet ?? "getu"].next({ rotation: g.rotation, perSession: g.perSession }, last.get(g.id));
          const exp = expectedSlots(g, times.get(`${t.trainingId}|${t.start}`)!.map((x) => x.id), date, keptSlots.map((s) => s.personId));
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
        if (disciplines.length && planned && !skip) last.set(g.id, disciplines); // Cancelled rows do not advance the rotation.
        rows.push({ ...(isV2() && { groupId: g.id }), group: g.name, action, before, disciplines, coaches: slots.map(person) });
        finals.push({ packet: tr.packet, date, ...eff, planned, training: tr.name, group: g.name, trainingId: tr.id, groupId: g.id, disciplines });
      }

      if (!ex) {
        ops.push({ op: "createSession", trainingId: t.trainingId, timeId: t.id, date, start: t.start, end: t.end, hallId: t.hall.id, groups: newGroups });
        items.push({ action: "create", date, ...(isV2() && { trainingId: tr.id }), training: tr.name, color: tr.color, startTime: t.start, endTime: t.end, hall: t.hall, groups: rows });
        continue;
      }
      if (sessionFix) {
        ops.push({ op: "updateSession", id: ex.id, start: t.start, end: t.end, hallId: t.hall.id });
        for (const r of rows) if (r.action === "unchanged") Object.assign(r, { action: "update", before: { disciplines: r.disciplines, coaches: r.coaches } });
      }
      ops.push(...gsOps);
      const action: Item["action"] = mode === "rebuild" && ex.edited ? "kept"
        : rows.some((r) => r.action === "create" || r.action === "update" || r.action === "remove") ? "update" : rows.some((r) => r.action === "kept") ? "kept" : "unchanged";
      items.push({
        action, date, ...(isV2() && { trainingId: tr.id }), training: tr.name, color: tr.color, startTime: eff.start, endTime: eff.end, hall: eff.hall, groups: rows,
        ...(action === "kept" && { reason: ex.edited || ex.groups.some((g) => g.edited) ? "edited" : "has claimed or assigned slots" }),
      });
    }
  }

  if (mode === "rebuild") {
    for (const s of existing.sessions.filter((s) => s.timeId && !seen.has(s.id))) {
      const tr = training.get(s.trainingId);
      const head = { date: s.date, ...(isV2() && { trainingId: s.trainingId }), training: tr?.name ?? "", color: tr?.color ?? "petrol", startTime: s.start, endTime: s.end, hall: s.hall };
      const rows = (action: "remove" | "kept") => s.groups.map((g) => {
        const now = { disciplines: g.disciplines, coaches: g.slots.map((x) => person(x.personId)) };
        return { ...(isV2() && { groupId: g.groupId }), group: rules.groups.find((x) => x.id === g.groupId)?.name ?? "", action, before: action === "remove" ? now : null, ...now };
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
    for (const g of x.groups) finals.push({ packet: training.get(x.trainingId)?.packet, date: x.date, hall: x.hall, start: x.start, end: x.end, planned: x.status === "planned" && g.status === "planned", training: training.get(x.trainingId)?.name ?? "", group: rules.groups.find((r) => r.id === g.groupId)?.name ?? "", trainingId: x.trainingId, groupId: g.groupId, disciplines: g.disciplines });
  const clashes = [...new Set(finals.map((f) => f.date))].sort().flatMap((d) => findClashes(finals.filter((f) => f.date === d), rules.resources));

  items.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)); // Stable sort: ties keep the training order.
  skipped.sort((a, b) => a.date.localeCompare(b.date));
  const n = (a: Item["groups"][number]["action"]) => items.filter((i) => i.action !== "conflict").flatMap((i) => i.groups).filter((g) => g.action === a).length;
  const conflicts = items.filter((i) => i.action === "conflict").reduce((sum, i) => sum + i.groups.length, 0);
  const summary = { create: n("create"), update: n("update"), unchanged: n("unchanged"), remove: n("remove"), kept: n("kept"), conflicts, clashes: clashes.length };
  return { items, skipped, summary, clashes, ops, token: createHash("sha256").update(JSON.stringify({ items, skipped, summary, clashes, ops })).digest("hex") };
}
