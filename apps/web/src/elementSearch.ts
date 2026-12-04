import type { Element, ElementAbbreviation } from './api'
import { norm } from './search'

/** UI order, codes and names of the apparatus filter. */
export const APPARATUS = [
  ['Bo', 'Boden'], ['Re', 'Reck'], ['Ba', 'Barren'], ['SSB', 'Schulstufenbarren'], ['SR', 'Ringe/Schaukelringe'], ['Sp', 'Sprung'],
] as const
/** The catalogue marks held elements with a trailing `--`; it reads like an import error, so it is not shown. */
export const cleanTitle = (t: string) => t.replace(/\s*--(?=[\s),]|$)/g, '')
export const isHeld = (t: string) => cleanTitle(t) !== t
export const code = (a: string | null) => (a ?? '').toUpperCase()
export const appName = (a: string | null) => APPARATUS.find(([c]) => c === a)?.[1] ?? 'Ohne Gerät'

/** Lower case, umlauts and ae/oe/ue to a/o/u, ss, fractions as 1/2, punctuation to spaces, one space around. */
export const fold = (s: string) =>
  ' ' + norm(s).replace(/ae|oe|ue/g, (m) => m[0]).replace(/½/g, ' 1/2 ').replace(/¼/g, ' 1/4 ').replace(/¾/g, ' 3/4 ').replace(/⅞/g, ' 7/8 ')
    .replace(/[,.:;()'’"«»!?–-]/g, ' ').replace(/\s+/g, ' ') + ' '

export type Indexed = { e: Element; ft: string; fg: string }
export const buildIndex = (els: Element[]): Indexed[] => els.map((e) => ({ e, ft: fold(e.title), fg: fold(e.groups.join(' ')) }))

export type Filters = { app: string; sw: string[]; group: string; level: string }
export const NO_FILTERS: Filters = { app: '', sw: [], group: '', level: '' }
/** The "Ohne SW (K, B)" value of the difficulty filter. */
export const NO_SW = 'none'

type Parsed = { terms: string[]; ids: string[]; sws: string[]; exps: { from: string; to: string }[] }

function parse(q: string, abbr: Map<string, string>): Parsed {
  const p: Parsed = { terms: [], ids: [], sws: [], exps: [] }
  for (const t of fold(q).trim().split(' ').filter(Boolean)) {
    if (/^#?\d{2,4}$/.test(t)) p.ids.push(t.replace('#', ''))
    else if (/^sw[4-7]$/.test(t)) (p.sws.push(t.toUpperCase()), p.exps.push({ from: t, to: 'Schwierigkeit ' + t.toUpperCase() }))
    else if (abbr.has(t)) (p.exps.push({ from: t, to: abbr.get(t)! }), p.terms.push(fold(abbr.get(t)!).trim()))
    else p.terms.push(t)
  }
  return p
}

/** null drops the element. */
function score({ e, ft, fg }: Indexed, p: Parsed) {
  let s = 0
  for (const id of p.ids) {
    const x = String(e.id)
    if (!x.startsWith(id)) return null
    s += x === id ? 15 : 5
  }
  if (p.sws.length && !p.sws.includes(e.difficulty ?? '')) return null
  for (const t of p.terms) {
    if (ft.includes(' ' + t)) s += 3
    else if (t.length >= 3 && ft.includes(t)) s += 1.5
    else if (fg.includes(t)) s += 0.5
    else return null
  }
  if (p.terms.length && ft.startsWith(' ' + p.terms[0])) s += 2
  return s - e.title.length / 400
}

const ORDER = APPARATUS.map(([c]) => c as string)
const byDefault = (a: Element, b: Element) =>
  (a.apparatus ? ORDER.indexOf(a.apparatus) : 99) - (b.apparatus ? ORDER.indexOf(b.apparatus) : 99) ||
  (a.difficulty ?? '').localeCompare(b.difficulty ?? '') || a.title.localeCompare(b.title, 'de')

export type Result = { results: Element[]; counts: Record<string, number>; total: number; exps: { from: string; to: string }[] }

/** Gerät counts ignore the Gerät and Gruppe filters; the query and the other filters apply. */
export function searchElements(index: Indexed[], q: string, abbreviations: ElementAbbreviation[], f: Filters): Result {
  const p = parse(q, new Map(abbreviations.map((a) => [a.abbr, a.expansion])))
  const base: { e: Element; s: number }[] = []
  for (const x of index) {
    const s = score(x, p)
    if (s === null) continue
    if (f.sw.length && !f.sw.includes(x.e.difficulty ?? NO_SW)) continue
    if (f.level && !x.e.levels.includes(f.level)) continue
    base.push({ e: x.e, s })
  }
  const counts: Record<string, number> = {}
  for (const { e } of base) counts[e.apparatus ?? ''] = (counts[e.apparatus ?? ''] ?? 0) + 1
  const hit = base.filter(({ e }) => (!f.app || e.apparatus === f.app) && (!f.group || e.groups.includes(f.group)))
  hit.sort((a, b) => (p.terms.length || p.ids.length ? b.s - a.s : 0) || byDefault(a.e, b.e))
  return { results: hit.map((x) => x.e), counts, total: base.length, exps: p.exps }
}

/** What a level tag of the STV catalogue means: «B» Basiselement, «K1-W» Wahlelement im K1, «K3-P» Pflichtelement im K3; unknown tags give null. */
export const levelName = (tag: string) => {
  if (tag === 'B') return 'Basiselement'
  const m = /^(K\d)-([WP])$/.exec(tag)
  return m ? `${m[2] === 'W' ? 'Wahlelement' : 'Pflichtelement'} im ${m[1]}` : null
}
