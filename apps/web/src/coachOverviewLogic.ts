// «Übersicht» of the Leiterplanung (ADR 0029 §4): dates as rows, coaches as columns, built from the plan of one month.
import type { Day, Person } from './api'
import { byName } from './names'
import { hasEnded } from './leiterplanung'

export type OpenSlot = { slotId: string; group: { id: string; name: string; color?: string | null }; startTime: string; endTime: string; hall: string }
export type Cell = { groups: { id: string; name: string; color?: string | null }[]; absence?: 'A' | 'E' }
/** `open` counts the open places; `assignable` has one entry per group session that has not ended. */
export type Row = { date: string; open: number; assignable: OpenSlot[]; cells: Map<string, Cell> }

export function coachOverview(days: Day[], people: Pick<Person, 'id' | 'name' | 'roles'>[], now = new Date()) {
  const columns = new Map(people.filter((p) => p.roles.includes('coach')).map((p) => [p.id, p.name]))
  const rows: Row[] = []
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    const sessions = d.sessions.filter((s) => s.status === 'planned').sort((a, b) => a.startTime.localeCompare(b.startTime))
    if (!sessions.length) continue
    const row: Row = { date: d.date, open: 0, assignable: [], cells: new Map() }
    const cell = (id: string) => row.cells.get(id) ?? row.cells.set(id, { groups: [] }).get(id)!
    for (const s of sessions)
      for (const g of s.groups.filter((g) => g.status === 'planned')) {
        const open = g.slots.filter((x) => !x.person)
        row.open += open.length
        if (open.length && !hasEnded(s.date || d.date, s.endTime, now)) row.assignable.push({ slotId: open[0].id, group: g.group, startTime: s.startTime, endTime: s.endTime, hall: s.facility.name })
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
    summary: open ? `${places} an ${n} ${n === 1 ? 'Tag' : 'Tagen'}` : 'Keine offenen Plätze',
  }
}
