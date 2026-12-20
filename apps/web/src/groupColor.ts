/** Group colour (docs/adr/0017-group-colour.md): a colour key or a strict lower-case `#rrggbb` becomes a CSS colour. Anything else gives no dot. */
export const GROUP_KEYS = [['violet', 'Violett'], ['olive', 'Oliv'], ['stone', 'Stein'], ['wood', 'Holz']] as const

export function groupColor(v: unknown): string | null {
  if (typeof v !== 'string') return null
  if (GROUP_KEYS.some(([k]) => k === v)) return `var(--group-${v})`
  return /^#[0-9a-f]{6}$/.test(v) ? v : null
}

const channel = (n: number) => { const v = n / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const luminance = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255) }

/** The WCAG contrast ratio (1 to 21) of two strict `#rrggbb` colours. WCAG is the Web Content Accessibility Guidelines. */
export function contrastRatio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
