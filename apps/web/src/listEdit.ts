import type { Element, ElementListInput } from './api'
import { numericDate } from './dates'

export const MAX_ITEMS = 60
export type Item = { id?: string; element: Element; note: string }

/** Moves item `i` by `d` (-1 up, +1 down). A move out of range returns the same array. */
export function move<T>(a: T[], i: number, d: -1 | 1): T[] {
  const j = i + d
  if (j < 0 || j >= a.length) return a
  const b = [...a]
  ;[b[i], b[j]] = [b[j], b[i]]
  return b
}

/** Indexes of items whose element has already appeared earlier in the list. */
export const duplicates = (items: Item[]): Set<number> => {
  const seen = new Set<number>()
  return new Set(items.flatMap((x, i) => (seen.has(x.element.id) ? [i] : (seen.add(x.element.id), []))))
}

/** Returns the German message for the first problem the API would reject, or null. */
export function validate(d: Pick<ElementListInput, 'kind' | 'name' | 'apparatus'> & { items: unknown[] }): string | null {
  if (!d.name.trim()) return 'Gib einen Namen ein.'
  if (d.kind === 'routine' && !d.apparatus) return 'Eine Übung braucht ein Gerät.'
  if (d.items.length > MAX_ITEMS) return `Höchstens ${MAX_ITEMS} Elemente.`
  return null
}

/** Time label «heute 19:12» (today), «gestern 08:05» (yesterday), or a full date for older times, e.g. «03.11.2026 19:12». */
export function when(iso: string, now = new Date()): string {
  const t = new Date(iso)
  const day = (x: Date) => Math.floor(new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() / 864e5)
  const hm = t.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
  const diff = day(now) - day(t)
  return diff === 0 ? `heute ${hm}` : diff === 1 ? `gestern ${hm}` : `${numericDate(t)} ${hm}`
}

export const CAT_LABEL: Record<string, string> = { K1: 'K1', K2: 'K2', K3: 'K3', K4: 'K4', K5: 'K5', K6: 'K6', K7: 'K7', DH: 'K D/H' }
