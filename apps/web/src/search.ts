export type Item = { id: string; name: string; sub: string }

const COMBINING = /[̀-ͯ]/g
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(COMBINING, '').replace(/ß/g, 'ss')
const words = (s: string) => norm(s).split(/[^a-z0-9+]+/).filter(Boolean)

/** Damerau-Levenshtein distance (swapped neighbours count as one edit). */
function lev(a: string, b: string) {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}

/** True when the letters of `t` appear in `w` in the same order, not necessarily next to each other. */
const subseq = (t: string, w: string) => {
  let i = 0
  for (const c of w) if (c === t[i] && ++i === t.length) return true
  return false
}

function wordScore(t: string, ws: string[]) {
  let best = 0
  for (const w of ws) {
    const k = w.indexOf(t)
    let s = 0
    if (k === 0) s = 100 - (w.length - t.length)
    else if (k > 0) s = 60
    else if (t.length >= 3 && lev(t, w.slice(0, t.length)) <= 1) s = 50
    else if (t.length >= 4 && lev(t, w) <= 2) s = 45
    else if (t.length >= 3 && subseq(t, w)) s = 25
    best = Math.max(best, s)
  }
  return best
}

function score(i: Item, tokens: string[]) {
  const nw = words(i.name)
  const sw = words(i.sub)
  const compact = norm(i.name + i.sub).replace(/[^a-z0-9+]/g, '')
  let total = 0
  for (const t of tokens) {
    let s = Math.max(wordScore(t, nw), wordScore(t, sw) * 0.6)
    if (s === 0 && compact.includes(t)) s = 50
    if (s === 0) return 0
    total += s
  }
  return total
}

/** Items matching every word of the query, best first, ties by name. An empty query returns all items unchanged. */
export function search<T extends Item>(items: T[], query: string): T[] {
  const tokens = words(query)
  if (!tokens.length) return items
  return items
    .map((i) => ({ i, s: score(i, tokens) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i.name.localeCompare(b.i.name, 'de'))
    .map((x) => x.i)
}

/** Returns [before, match, after] around the first substring hit of a query word. The longest word is tried first. */
export function highlight(name: string, query: string): [string, string, string] {
  const nn = norm(name)
  for (const t of words(query).sort((a, b) => b.length - a.length)) {
    const k = nn.indexOf(t)
    if (k >= 0) return [name.slice(0, k), name.slice(k, k + t.length), name.slice(k + t.length)]
  }
  return [name, '', '']
}
