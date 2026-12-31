// Attendance logic for one day. The Android copy, apps/android/app/src/main/java/ch/getu/app/logic/Attendance.kt, has the same test cases.
import type { AttendanceDay, AttendanceGroup, AttendanceKind, AttendanceLogEntry, CalendarDay, CalendarEntry, Tasks } from './api'
import { addDays } from './dates'

export type GroupDiff = { groupId: string; sessionId?: string; added: string[]; removed: string[]; leaders?: string[]; empty?: boolean; skipped?: boolean }

/** The kinds of «Tätigkeit» (activity) a day can have, each with the hint shown under it in the list. */
export const KINDS: { value: AttendanceKind; hint: string }[] = [
  { value: 'Training', hint: 'Dauer je Gruppe aus dem Trainingsplan' },
  { value: 'Wettkampf', hint: 'Dauer wählen (optional), Fahrten erfassen' },
  { value: 'Trainingstag', hint: '240 oder 300 Minuten' },
  { value: 'Lagertag', hint: 'Ganzer Tag, ohne Dauer' },
]
export const TRAININGSTAG_MIN = [240, 300]
export const WETTKAMPF_MIN = [60, 75, 90, 120, 150, 180, 210, 240, 270, 300] // Allowed durations in minutes, the BASPO list

/**
 * The duration a kind may carry: the current one when the kind allows it, else the default.
 * Trainingstag (training day) defaults to 240 minutes. Wettkampf (competition) keeps only a listed duration. Training and Lagertag (camp day) have none.
 */
export const durationFor = (kind: AttendanceKind, current: number | null): number | null =>
  kind === 'Trainingstag' ? (current !== null && TRAININGSTAG_MIN.includes(current) ? current : 240)
    : kind === 'Wettkampf' && current !== null && WETTKAMPF_MIN.includes(current) ? current : null

/** Label for a duration in minutes, e.g. «240 Min. · 4 Std.» (Min. = Minuten, Std. = Stunden). */
export const durationLabel = (m: number) => `${m} Min. · ${String(m / 60).replace('.', ',')} Std.`

/** Key of a card: its group, and its session unless it holds the group's rows of the day. The sets and records of the page are keyed by it. */
export const entryKey = (g: Pick<AttendanceGroup, 'group' | 'sessionId'>) => (g.sessionId ? `${g.group.id}:${g.sessionId}` : g.group.id)

/** Key of a person on a card, so the same person on two cards of one group is marked per card. */
export const presentKey = (g: Pick<AttendanceGroup, 'group' | 'sessionId'>, id: string) => `${entryKey(g)}|${id}`

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

/**
 * The changes per card (a group session, or a group's rows of the day) against what the server returned: the members toggled, and the group's Leitung (its leaders, `leaders`, keyed by `entryKey`). Cards without a change are left out; a `readOnly` card is never sent.
 * Moved members cannot be changed here. A group's Leitung is sent only once it is in `leaders` (edited, or the plan's list confirmed per group), so the plan's pre-fill is never sent by accident.
 */
export const attendanceDiff = (loaded: AttendanceGroup[], present: Set<string>, empties: Set<string> = new Set(), leaders: Record<string, string[]> = {}, skips: Set<string> = new Set()): GroupDiff[] =>
  loaded.flatMap((g) => {
    if (g.readOnly) return []
    const key = entryKey(g)
    const ms = g.members.filter((m) => !m.moved)
    const added = ms.filter((m) => !m.present && present.has(presentKey(g, m.id))).map((m) => m.id)
    const removed = ms.filter((m) => m.present && !present.has(presentKey(g, m.id))).map((m) => m.id)
    // The «Kein Training / niemand da» mark counts only while nobody in the group is marked present, and is not sent again once saved.
    const empty = empties.has(key) && !g.empty && !ms.some((m) => present.has(presentKey(g, m.id))) && !g.members.some((m) => m.moved && present.has(presentKey(g, m.id)))
    // «Nicht erfasst» follows the same rule.
    const skipped = skips.has(key) && !g.skipped && !ms.some((m) => present.has(presentKey(g, m.id))) && !g.members.some((m) => m.moved && present.has(presentKey(g, m.id)))
    const now = leaders[key] ?? g.leaders.map((l) => l.id)
    const edited = !sameIds(now, g.leaders.map((l) => l.id))
    const send = key in leaders && (edited || g.leadersPrefilled)
    if (!added.length && !removed.length && !empty && !skipped && !send) return []
    return [{ groupId: g.group.id, ...(g.sessionId && { sessionId: g.sessionId }), added, removed, ...(send && { leaders: now }), ...(empty && { empty }), ...(skipped && { skipped }) }]
  })

/**
 * The day's own fields of a save: only what differs from the day as loaded, so an old screen keeps what another coach saved meanwhile.
 * `kind` and `durationMin` go together (the server reads a `kind` alone as «no duration»). A Fahrt exists only on a Wettkampf, so another kind sends `drivers: []` for saved ones.
 */
export const dayEdits = (loaded: Pick<AttendanceDay, 'kind' | 'durationMin' | 'drivers'>, kind: AttendanceKind, durationMin: number | null, driving: string[]) => {
  const drivers = kind === 'Wettkampf' ? driving : []
  return {
    ...((kind !== loaded.kind || durationMin !== loaded.durationMin) && { kind, durationMin }),
    ...(!sameIds(drivers, loaded.drivers.map((d) => d.id)) && { drivers }),
  }
}

export const changeCount = (d: GroupDiff[]) => d.reduce((n, g) => n + g.added.length + g.removed.length + (g.empty ? 1 : 0) + (g.skipped ? 1 : 0) + (g.leaders ? 1 : 0), 0)

export const presentIds = (groups: AttendanceGroup[]) => new Set(groups.flatMap((g) => g.members.filter((m) => m.present).map((m) => presentKey(g, m.id))))

/** The status line under «Leitung» of a group, from the server data. Only «Leitung offen» (a leader slot is open) is a problem; a Leitung pre-filled from the plan is neutral. */
export const leaderStatus = (g: Pick<AttendanceGroup, 'leaders' | 'leadersPrefilled' | 'openSlots' | 'startTime'>) => {
  if (g.openSlots) return g.openSlots === 1 ? 'Leitung offen' : `${g.openSlots} Leitungen offen`
  if (!g.leadersPrefilled && g.leaders.length) return 'Gespeichert'
  if (g.leadersPrefilled) return 'Aus Plan'
  return g.startTime ? 'Noch keine Leitung' : 'Kein Plan an diesem Tag'
}

/** Each person who leads a group today, once, with their groups: the rows of the Fahrten (rides) card, sorted by name. */
export const fahrtRows = (groups: AttendanceGroup[], leaders: Record<string, string[]>, names: Map<string, string>) => {
  const by = new Map<string, string[]>()
  for (const g of groups) for (const id of leaders[entryKey(g)] ?? g.leaders.map((l) => l.id)) by.set(id, [...(by.get(id) ?? []), g.group.name])
  return [...by].map(([id, gs]) => ({ id, name: names.get(id) ?? '', groups: gs.join(', ') })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

/** A planned group that nobody has recorded yet, and that is not edited here, gets a highlighted card. Days without a plan highlight nothing. */
export const needsRecording = (g: Pick<AttendanceGroup, 'startTime' | 'recordedBy'>, changed: boolean) => g.startTime !== null && !g.recordedBy && !changed

export type DayState = 'none' | 'planned' | 'open' | 'tracked'

/** State of a calendar cell: none, planned (in the future), open (a group is not recorded yet) or tracked (everything recorded). */
export const dayState = (d: CalendarDay | undefined, date: string, today: string): DayState =>
  !d ? 'none' : date > today ? 'planned' : d.open > 0 ? 'open' : 'tracked'

/** Label for the open groups of a day, e.g. «7 offen» (7 open). Empty when none is open. */
export const openLabel = (d: CalendarDay | undefined) => (d && d.open > 0 ? `${d.open} offen` : '')

/** The day the page opens on: today if it has a training, else the latest past day with a group still open, else today. */
export const defaultDate = (days: CalendarDay[], today: string) =>
  days.some((d) => d.date === today && d.planned > 0) ? today : days.filter((d) => d.date < today && d.open > 0).map((d) => d.date).sort().at(-1) ?? today

/** The training day closest to `date`, up to `max`, for the jump link on a day without training. A tie goes to the earlier day. */
export const nearestTraining = (days: CalendarDay[], date: string, max: string) =>
  days.filter((d) => d.date !== date && d.date <= max && d.planned > 0).map((d) => d.date)
    .sort((a, b) => Math.abs(Date.parse(a) - Date.parse(date)) - Math.abs(Date.parse(b) - Date.parse(date)) || (a < b ? -1 : 1))[0]

/** The days of a month 'YYYY-MM' as ISO dates, with `null` for the blanks before the 1st (weeks start on Monday). */
export const monthGrid = (month: string): (string | null)[] => {
  const first = new Date(`${month}-01T00:00:00Z`)
  const n = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return [...Array((first.getUTCDay() + 6) % 7).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
}

export const addMonths = (month: string, n: number) => {
  const d = new Date(`${month}-01T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}

const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
export const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`

/** Whether anything is unsaved: a group change, the day's Tätigkeit or the Fahrten. */
export const hasEdits = (diff: GroupDiff[], dayChanged: boolean, driversChanged: boolean) => dayChanged || driversChanged || diff.length > 0

/** The summary the unsaved-changes dialog shows, e.g. «Ti 4: 1 anwesend · Leitung bei 1 Gruppe». The group is named only for a single group; otherwise the counts are summed. */
export const saveSummary = (groups: AttendanceGroup[], diff: GroupDiff[], dayChanged: boolean, driversChanged: boolean) => {
  const sum = (f: (d: GroupDiff) => number) => diff.reduce((n, d) => n + f(d), 0)
  const lead = sum((d) => (d.leaders ? 1 : 0))
  const [added, removed, empty, skipped] = [sum((d) => d.added.length), sum((d) => d.removed.length), sum((d) => (d.empty ? 1 : 0)), sum((d) => (d.skipped ? 1 : 0))]
  const parts = [added && `${added} anwesend`, removed && `${removed} abwesend`, empty && 'Kein Training', skipped && 'Nicht erfasst', lead && `Leitung bei ${lead} ${lead === 1 ? 'Gruppe' : 'Gruppen'}`, dayChanged && 'Tätigkeit', driversChanged && 'Fahrten'].filter(Boolean)
  const who = diff.length === 1 ? `${groups.find((g) => g.group.id === diff[0].groupId && (g.sessionId ?? undefined) === diff[0].sessionId)!.group.name}: ` : ''
  return parts.length ? who + parts.join(' · ') : 'Keine Änderungen'
}

export type GroupTone = 'changed' | 'done' | 'empty' | 'skipped' | 'need' | 'none'

/**
 * The status line of a group card. With people there: «✓ Erfasst: N von M da» (N of M present), or the unsaved count. With nobody there: the saved «Kein Training / niemand da», or else `action` is true with empty text, which shows the link that marks it.
 * The server never keeps a group recorded with nobody and not marked empty (it returns to not recorded), so `action` always covers that case.
 */
export const groupStatus = (recorded: boolean, empty: boolean, there: number, total: number, changed: boolean, need: boolean, skipped = false): { tone: GroupTone; text: string; action: boolean } =>
  there > 0 ? (changed ? { tone: 'changed', text: `${there} von ${total} da · noch nicht gespeichert`, action: false }
    : recorded ? { tone: 'done', text: `✓ Erfasst: ${there} von ${total} da`, action: false } : { tone: 'none', text: `${there} von ${total} da`, action: false })
    : recorded && empty ? { tone: 'empty', text: 'Kein Training / niemand da', action: false }
      // The training took place, but who was there is not known. Unlike «Kein Training», it stays open for a correction.
      : recorded && skipped ? { tone: 'skipped', text: 'Nicht erfasst: Training fand statt', action: true }
      : { tone: need ? 'need' : 'none', text: '', action: true }

/** Relative age label from milliseconds, e.g. «vor 6 Std.» (6 hours ago). */
export const relTime = (ms: number) => {
  const m = Math.floor(ms / 60_000)
  return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.floor(m / 60)} Std.` : `vor ${Math.floor(m / 1440)} Tg.`
}

/**
 * A log entry in plain language (table in docs/adr/0012-server-written-text.md); `name` resolves a person id.
 * `entryKind` «drivers» is an entry of the Fahrt (ride) list, «group» one on the attendance, the Leitung or «Kein Training» of `group`.
 */
export const logSentence = (e: AttendanceLogEntry, name: (id: string) => string) => {
  const names = (ids: string[]) => ids.map(name).sort((a, b) => a.localeCompare(b, 'de')).join(', ')
  if (e.entryKind === 'drivers') return e.driverIds?.length ? `Fahrt: ${names(e.driverIds)}` : 'Fahrt: keine Fahrt erfasst'
  const who = e.actingPersonId ? `${name(e.by.id)} als ${name(e.actingPersonId)}` : name(e.by.id)
  const g = e.group?.name ?? 'gelöschte Gruppe'
  const out = [
    !!e.present && `${who} hat ${g} erfasst: ${e.present} anwesend`,
    e.present === 0 && !e.empty && !e.skipped && `${who} hat die Erfassung von ${g} aufgehoben`,
    e.empty && `${who} hat ${g} als «Kein Training» erfasst`,
    e.skipped && `${who} hat ${g} als «Nicht erfasst» markiert`,
    e.leaderIds && (e.leaderIds.length ? `${who} hat die Leitung von ${g} auf ${names(e.leaderIds)} gesetzt` : `${who} hat die Leitung von ${g} entfernt`),
  ].filter(Boolean)
  return out.length ? out.join('; ') : `${who} hat ${g} gespeichert`
}

/** The calendar day as seen with «Nur meine Gruppen» (only my groups): the open and planned counts are the caller's own (`openMine`, `plannedMine`). An older server sends neither, so the totals are kept. A day without own groups is empty. */
export const dayFor = (d: CalendarDay | undefined, onlyMine: boolean): CalendarDay | undefined =>
  d && onlyMine ? d.plannedMine === 0 ? undefined : { ...d, open: d.openMine ?? d.open, planned: d.plannedMine ?? d.planned } : d

export type OpenDay = { date: string; items: Tasks['attendance'] }

/** The «Offen» (open) list: the open groups from `/me/tasks?catchUp=true`, per date in the server's order (newest first). With «Nur meine Gruppen» only the entries with `mine` are kept. */
export const openDays = (entries: Tasks['attendance'], onlyMine: boolean): OpenDay[] => {
  const days: OpenDay[] = []
  for (const e of entries) {
    if (onlyMine && !e.mine) continue
    const last = days[days.length - 1]
    last?.date === e.date ? last.items.push(e) : days.push({ date: e.date, items: [e] })
  }
  return days
}

type OpenItem = Tasks['attendance'][number]

/** The names of a day's missing groups; a group listed twice is told apart by its start time. */
export const missingGroups = (items: OpenItem[]) =>
  items.map((e) => (items.filter((o) => o.group.name === e.group.name).length > 1 ? `${e.group.name} ${e.startTime}` : e.group.name)).join(', ')

/** The «Kein Training» calendar entry that covers the day and every listed group; an entry limited to a facility cannot be matched, the list does not name it. */
export const closedEntry = (entries: CalendarEntry[], date: string, items: OpenItem[]) =>
  entries.find((c) => c.noTraining && c.from <= date && date <= c.to && !c.facilityId
    && items.every((e) => (!c.trainingId || c.trainingId === e.training.id) && (!c.groupIds?.length || c.groupIds.includes(e.group.id))))

/** The line under the missing groups: the holiday, else how many of the day's groups are recorded, else nothing. */
export const openNote = (closed: CalendarEntry | undefined, d: CalendarDay | undefined) => {
  if (closed) return /ferien$/i.test(closed.label) ? `Liegt in den ${closed.label}` : closed.label
  const n = d ? d.planned - d.open : 0
  return n <= 0 ? '' : n === 1 ? '1 andere Gruppe ist erfasst' : `${n} andere Gruppen sind erfasst`
}

/** `GET /attendance/calendar` takes at most 62 days: the fewest such ranges that hold all `dates`. */
export const calendarWindows = (dates: string[]) => {
  const out: [string, string][] = []
  for (const d of [...dates].sort()) {
    const last = out.at(-1)
    if (last && d <= addDays(last[0], 61)) last[1] = d
    else out.push([d, d])
  }
  return out
}

type Stored = AttendanceGroup & { rowId?: string | null }

/** «Kein Training» for exactly the listed groups, from the day as just read; null when one of them was recorded meanwhile, is gone or cannot be written. */
export const noTrainingEntries = (day: Pick<AttendanceDay, 'groups'>, items: Pick<OpenItem, 'sessionId' | 'group'>[]) => {
  const free = items.every((e) => {
    const g = day.groups.find((x) => x.group.id === e.group.id && x.sessionId === e.sessionId)
    return g && !g.readOnly && !g.recordedAt && !g.recordedBy
  })
  return free ? items.map((e) => ({ groupId: e.group.id, sessionId: e.sessionId, added: [] as string[], removed: [] as string[], empty: true })) : null
}

/** «Rückgängig»: `presentCount: 0` with the stored row as the save answered it makes a group open again; the server refuses it (409 `list_stale`) once somebody saved after us. */
export const undoEntries = (answer: Pick<AttendanceDay, 'groups'>, sent: { groupId: string; sessionId: string }[]) =>
  sent.map(({ groupId, sessionId }) => {
    const g = answer.groups.find((x) => x.group.id === groupId && x.sessionId === sessionId) as Stored
    return { groupId, sessionId, added: [] as string[], removed: [] as string[], presentCount: 0, rowId: g.rowId!, recordedAt: g.recordedAt }
  })

/** The save bar: nothing without edits or a result; the retry button only while edits are still there. */
export const saveBar = (s: { edited: boolean; busy: boolean; saved: boolean; error: string }, summary: string) =>
  !(s.edited || s.busy || s.saved || s.error)
    ? null
    : { kind: s.error ? ('error' as const) : ('status' as const), text: s.error ? `${s.error} Deine Änderungen sind noch da.` : s.busy ? 'Wird gespeichert …' : s.saved && !s.edited ? '✓ Gespeichert' : summary, button: s.edited ? (s.error ? 'Erneut versuchen' : 'Speichern') : '' }

type Member = AttendanceGroup['members'][number]

/** «Alle» marks everybody who is not announced as absent and turns into «Keine» once all of them are there (ADR 0029). `ids` are the members the button changes. */
export const allButton = (members: Member[], present: (id: string) => boolean) => {
  const here = members.filter((m) => !m.moved)
  const expected = here.filter((m) => m.absence !== 'A')
  const all = expected.length ? expected.every((m) => present(m.id)) : here.some((m) => present(m.id))
  return { all, ids: (all ? here : expected).map((m) => m.id) }
}

/** The word on a name tile for a planned absence. */
export const ABSENCE_WORD = { A: 'abgemeldet', E: 'eventuell' } as const

/** «1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.», or '' without planned absences. */
export const absenceNote = (members: Member[]) => {
  const n = (k: 'A' | 'E') => members.filter((m) => !m.moved && m.absence === k).length
  const parts = (['A', 'E'] as const).flatMap((k) => (n(k) ? [`${n(k)} ${ABSENCE_WORD[k]}`] : []))
  return parts.length ? `${parts.join(', ')}.${n('A') ? ' «Alle» lässt Abgemeldete aus.' : ''}` : ''
}
