// «Übersicht» of the Leiterplanung (ADR 0029 §4): dates as rows, groups or coaches as columns, built from the plan of one month.
import type { Day, Person, ResourceCode } from './api'
import { today } from './dates'
import { byName } from './names'
import { hasEnded } from './leiterplanung'
import { buildTable, calendarText } from './planTable'

export type OpenSlot = { slotId: string; group: { id: string; name: string; color?: string | null }; startTime: string; endTime: string; hall: string }
export type Cell = { groups: { id: string; name: string; color?: string | null }[]; absence?: 'A' | 'E' }
/** One group session in a cell of the group view; `slot` is null when nothing is open or the training has ended. */
export type GroupEntry = { id: string; names: string[]; open: number; slot: OpenSlot | null; resources: ResourceCode[] }
/** `open` counts the open places; `assignable` has one entry per group session that has not ended; `cells` is by person, `byGroup` by group. */
export type Row = { date: string; open: number; assignable: OpenSlot[]; cells: Map<string, Cell>; byGroup: Map<string, GroupEntry[]>; absences: Day['absences'] }

export function coachOverview(days: Day[], people: Pick<Person, 'id' | 'name' | 'roles'>[], now = new Date()) {
  const columns = new Map(people.filter((p) => p.roles.includes('coach')).map((p) => [p.id, p.name]))
  const rows: Row[] = []
  const closed: { date: string; text: string }[] = []
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    const sessions = d.sessions.filter((s) => s.status === 'planned').sort((a, b) => a.startTime.localeCompare(b.startTime))
    if (!sessions.length) {
      const off = d.calendar.find((c) => c.noTraining && !c.groups?.length) ?? d.calendar.find((c) => c.noTraining)
      if (off) closed.push({ date: d.date, text: off.groups?.length ? calendarText(off) : `${off.label}, kein Training` })
      continue
    }
    const row: Row = { date: d.date, open: 0, assignable: [], cells: new Map(), byGroup: new Map(), absences: d.absences }
    const cell = (id: string) => row.cells.get(id) ?? row.cells.set(id, { groups: [] }).get(id)!
    for (const s of sessions)
      for (const g of s.groups.filter((g) => g.status === 'planned')) {
        const open = g.slots.filter((x) => !x.person)
        row.open += open.length
        const slot = open.length && !hasEnded(s.date || d.date, s.endTime, now) ? { slotId: open[0].id, group: g.group, startTime: s.startTime, endTime: s.endTime, hall: s.facility.name } : null
        if (slot) row.assignable.push(slot)
        row.byGroup.set(g.group.id, [...(row.byGroup.get(g.group.id) ?? []), { id: g.id, names: g.slots.flatMap((x) => (x.person ? [x.person.name] : [])), open: open.length, slot, resources: g.resources }])
        for (const x of g.slots) {
          if (!x.person) continue
          if (!columns.has(x.person.id)) columns.set(x.person.id, x.person.name)
          cell(x.person.id).groups.push(g.group)
        }
      }
    for (const a of d.absences) cell(a.person.id).absence = a.kind
    rows.push(row)
  }
  const open = rows.reduce((n, r) => n + r.open, 0)
  const places = `${open} ${open === 1 ? 'offener Platz' : 'offene Plätze'}`
  const n = rows.filter((r) => r.open).length
  return {
    columns: [...columns].map(([id, name]) => ({ id, name })).sort((a, b) => byName(a.name, b.name) || a.id.localeCompare(b.id)),
    rows,
    closed,
    /** The group columns, in the order of the Trainingsplan table. */
    groups: buildTable(days, today(now)).trainings.flatMap((t) => t.groups),
    summary: open ? `${places} an ${n} ${n === 1 ? 'Tag' : 'Tagen'}` : 'Keine offenen Plätze',
  }
}

export type Candidate = { id: string; name: string; text: string }

/**
 * Who could lead one group session: coaches without an entry first, then «Eventuell», each by fewest slots in the loaded month, then name.
 * `cannot` are the absent and those with a slot in an overlapping session (the server's `already_coaching` rule, `apps/api/src/board.ts`).
 */
export function candidates(days: Day[], people: Pick<Person, 'id' | 'name' | 'roles'>[], groupSessionId: string, month: string) {
  const held = days.flatMap((d) => d.sessions.filter((s) => s.status === 'planned').flatMap((s) =>
    s.groups.filter((g) => g.status === 'planned').flatMap((g) => g.slots.flatMap((x) => (x.person ? [{ person: x.person.id, gs: g.id, date: d.date, start: s.startTime, end: s.endTime, group: g.group.name }] : [])))))
  const day = days.find((d) => d.sessions.some((s) => s.groups.some((g) => g.id === groupSessionId)))
  const t = day?.sessions.find((s) => s.groups.some((g) => g.id === groupSessionId))
  const free: (Candidate & { e: boolean; n: number })[] = []
  const absent: string[] = []
  const busy: string[] = []
  const here: string[] = []
  for (const p of people.filter((p) => day && t && p.roles.includes('coach'))) {
    const mine = held.filter((h) => h.person === p.id)
    const evening = mine.filter((h) => h.date === day!.date)
    const kind = day!.absences.find((a) => a.person.id === p.id)?.kind
    if (kind === 'A') absent.push(p.name)
    else if (mine.some((h) => h.gs === groupSessionId)) here.push(p.name)
    else if (evening.some((h) => h.start < t!.endTime && h.end > t!.startTime)) busy.push(p.name)
    else {
      const e = kind === 'E'
      const also = evening.map((h) => `leitet ${h.start >= t!.endTime ? 'danach' : 'davor'} ${h.group}`)
      const count = `${mine.length} ${mine.length === 1 ? 'Einsatz' : 'Einsätze'} im ${month}`
      free.push({ id: p.id, name: p.name, e, n: mine.length, text: [...(e ? ['Eventuell'] : []), count, ...also].join(', ') })
    }
  }
  free.sort((a, b) => Number(a.e) - Number(b.e) || a.n - b.n || byName(a.name, b.name))
  const list = (names: string[]) => names.sort(byName).join(', ').replace(/, ([^,]*)$/, ' und $1')
  const reasons = [
    busy.length ? `${list(busy)} ${busy.length === 1 ? 'leitet' : 'leiten'} zur selben Zeit eine andere Gruppe.` : '',
    here.length ? `${list(here)} ${here.length === 1 ? 'ist' : 'sind'} hier schon eingeteilt.` : '',
    absent.length ? `${list(absent)} ${absent.length === 1 ? 'ist' : 'sind'} abwesend.` : '',
  ].filter(Boolean).join(' ')
  const n = busy.length + here.length + absent.length
  return { free: free.map(({ id, name, text }): Candidate => ({ id, name, text })), cannot: n ? { summary: n === 1 ? '1 weitere Person kann nicht' : `${n} weitere können nicht`, reasons } : null }
}
