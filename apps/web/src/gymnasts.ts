import type { Gymnast, Training } from './api'

export type GroupRef = { id: string; name: string; level: string; sub: string }

/** Active groups of all active trainings in plan order; `sub` is the training and its times. */
export const groupRefs = (trainings: Training[], times: (t: Training) => string): GroupRef[] =>
  trainings.filter((t) => !t.archived).flatMap((t) => t.groups.filter((g) => !g.archived).map((g) => ({ id: g.id, name: g.name, level: g.level, sub: `${t.name} · ${times(t)}` })))

/** "Tu 1 · Rookies – K1" */
export const groupLabel = (g: { name: string; level: string }) => (g.level ? `${g.name} · ${g.level}` : g.name)

/** "Leitung · Login" when the person has more than the gymnast role. */
export const also = (g: Pick<Gymnast, 'roles'>) => (g.roles.some((r) => r !== 'gymnast') ? 'Leitung · Login' : '')

export const movedText = (name: string, group: string) => `${name} nach ${group} verschoben`

/** Archived ones only when asked; `groupId` null means all groups. */
export const visible = (list: Gymnast[], groupId: string | null, archived: boolean) =>
  list.filter((g) => (archived || !g.archived) && (groupId === null || g.groupId === groupId))

/** Remembered filter if it still exists, else all groups. */
export const initialFilter = (saved: string | null, groupIds: string[]) => (saved && groupIds.includes(saved) ? saved : 'all')

/** Label of the generate button: how many dates it writes. */
export const generateLabel = (n: number) => (n === 1 ? '1 Termin erzeugen' : `${n} Termine erzeugen`)
