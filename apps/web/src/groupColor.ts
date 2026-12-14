/** Group colour (ADR 0017): a key or a strict lower-case `#rrggbb` becomes a CSS colour; anything else gives no dot. */
export const GROUP_KEYS = [['violet', 'Violett'], ['olive', 'Oliv'], ['stone', 'Stein'], ['wood', 'Holz']] as const

export function groupColor(v: unknown): string | null {
  if (typeof v !== 'string') return null
  if (GROUP_KEYS.some(([k]) => k === v)) return `var(--group-${v})`
  return /^#[0-9a-f]{6}$/.test(v) ? v : null
}
