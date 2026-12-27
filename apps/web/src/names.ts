// Display names and name order, computed here because the server no longer sees names (ADR 0020 decision 6). Same rule as migration 039 and the cases of apps/api/test/names.test.ts.

/** What shows in place of a value that does not open. */
export const UNREADABLE = '(nicht lesbar)'
export const NOT_GRANTED = '(nicht freigegeben)'
/** A value this client cannot show; it must never be parsed or saved. */
export const isHidden = (v: unknown) => v === UNREADABLE || v === NOT_GRANTED
export type NameParts = { id: string; firstName: string; lastName: string }
/** The order of every list by name. */
export const byName = (a: string, b: string) => a.localeCompare(b, 'de')

const cps = (s: string) => Array.from(s)
const key = (s: string) => s.trim().normalize('NFKC')
/** Length of the longest common start of two names, ignoring case. */
const lcp = (a: string[], b: string[]) => {
  let i = 0
  while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++
  return i
}

/** The first name alone, or with the shortest start of the last name that sets it apart from everybody with the same first name («Noa M.»). Whole name when the start reaches it, so identical names show in full. */
export function displayNames(people: NameParts[]): Map<string, string> {
  const rows = people.map((p) => ({ ...p, l: cps(key(p.lastName)), fk: key(p.firstName).toLowerCase() }))
  const byFirst = new Map<string, typeof rows>()
  for (const r of rows) byFirst.set(r.fk, [...(byFirst.get(r.fk) ?? []), r])
  return new Map(rows.map((r) => {
    const others = byFirst.get(r.fk)!.filter((o) => o.id !== r.id)
    const m = Math.max(0, ...others.map((o) => lcp(r.l, o.l)))
    const n = !others.length || !r.l.length ? r.firstName : m + 1 >= r.l.length ? `${r.firstName} ${r.l.join('')}` : `${r.firstName} ${r.l.slice(0, m + 1).join('')}.`
    return [r.id, n]
  }))
}
