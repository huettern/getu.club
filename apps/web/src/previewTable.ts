import type { DisciplineCode, GroupAction, PlanPreview, TrainingColor } from './api'
import { addDays } from './dates'
import { byStart } from './planTable'

export type PCell = { action: GroupAction; now: DisciplineCode[]; before: DisciplineCode[] | null }
export type PRow = { date: string; cells: Map<string, PCell>; labels: string[]; closed: boolean }
export type PCol = { name: string; color: TrainingColor; time: string; start: string; groups: { key: string; name: string }[] }

export const STATUS: Record<GroupAction, string> = {
  create: '+ Neu',
  update: '≠ Wird überschrieben',
  unchanged: '= Bleibt',
  kept: 'Von Hand geändert, bleibt',
  remove: '− Entfällt',
}

/** Columns in the order of the plan table and one row per date of the range. Cells are keyed `training|group`. */
export function buildPreview(p: PlanPreview, from: string, to: string) {
  const cols = new Map<string, PCol>()
  const cells = new Map<string, Map<string, PCell>>()
  for (const it of p.items) {
    const c = cols.get(it.training) ?? { name: it.training, color: it.color, time: `${it.startTime}–${it.endTime}`, start: it.startTime, groups: [] }
    if (it.startTime < c.start) (c.start = it.startTime), (c.time = `${it.startTime}–${it.endTime}`)
    cols.set(it.training, c)
    const day = cells.get(it.date) ?? new Map<string, PCell>()
    for (const g of it.groups) {
      const key = `${it.training}|${g.group}`
      if (!c.groups.some((x) => x.key === key)) c.groups.push({ key, name: g.group })
      // shortcut: two sessions of one training on one date show only the last, upgrade if the club trains twice a day
      day.set(key, { action: g.action, now: g.disciplines, before: g.before?.disciplines ?? null })
    }
    cells.set(it.date, day)
  }
  const rows: PRow[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const skipped = p.skipped.filter((s) => s.date === d)
    const own = cells.get(d) ?? new Map<string, PCell>()
    if (own.size === 0 && skipped.length === 0) continue
    rows.push({ date: d, cells: own, labels: skipped.map((s) => s.label), closed: own.size === 0 && skipped.some((s) => s.training === null) })
  }
  return { columns: [...cols.values()].sort(byStart), rows }
}

/** Discipline sub-cells of one group cell; on `update` a changed one carries the old discipline, `remove` shows only old ones. */
export function subCells(c: PCell): { text: DisciplineCode | ''; old?: DisciplineCode }[] {
  if (c.action === 'remove') return (c.before ?? c.now).map((d) => ({ text: '', old: d }))
  if (c.action !== 'update' || !c.before) return c.now.map((text) => ({ text }))
  const before = c.before
  return Array.from({ length: Math.max(c.now.length, before.length) }, (_, i) => ({
    text: c.now[i] ?? '',
    old: before[i] !== c.now[i] ? before[i] : undefined,
  }))
}
