// The areas of an API key and their scopes (docs/adr/0031-api-keys.md §4).
import type { Me } from './api'
import { keyState } from './crypto/store'

export const AREAS: [string, string][] = [
  ['people', 'Personen und Turner:innen'], ['structure', 'Trainings, Hallen und Gruppen'], ['trainingsplan', 'Trainingsplan'], ['attendance', 'Anwesenheit'],
  ['pay', 'Entschädigung'], ['js', 'J+S'], ['elements', 'Elemente'], ['lists', 'Übungen und Listen'],
]
export type Access = 'none' | 'read' | 'write'
export const ACCESS: { value: Access; label: string }[] = [{ value: 'none', label: 'Kein' }, { value: 'read', label: 'Lesen' }, { value: 'write', label: 'Lesen und Schreiben' }]

export const scopesOf = (choice: Record<string, Access>) => AREAS.flatMap(([area]) => (choice[area] && choice[area] !== 'none' ? [`${area}:${choice[area]}`] : []))

export const scopeText = (scopes: string[]) =>
  scopes.map((s) => {
    const [area, access] = s.split(':')
    return `${AREAS.find(([a]) => a === area)?.[1] ?? area}: ${ACCESS.find((x) => x.value === access)?.label ?? access}`
  }).join(', ')

/** The server makes no keys for a session that acts with a role or as a person, or in support. */
export const ownKeys = (me: Me) => !me.actingBy && !me.actingRole && !keyState().support
