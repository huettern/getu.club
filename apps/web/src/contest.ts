import manifest from '../../../packets/getu/manifest.json'
import type { ClubKeys, ResourceCode } from './api'

// Contest ranking and grade input (ADR 0019). Pure, over opened values: grades are integers in hundredths. The Android and iOS copies run the same cases from packets/getu/golden/contest.json.

export type Score = { discipline: string; value: number }
export type Entry = { personId: string; category: string; disciplines: string[]; scores: Score[] }
export type Contest = { id: string; date: string; status: string; disciplines: string[]; entries: Entry[] }
export type Season = { from: string; to: string }

const PRESET = manifest.contest
export const CATEGORIES: string[] = PRESET.categories
export const MAX = PRESET.score.max

const order = (list: string[]) => (a: string, b: string) => {
  const [i, j] = [list.indexOf(a), list.indexOf(b)]
  return (i < 0 ? list.length : i) - (j < 0 ? list.length : j) || (a < b ? -1 : a > b ? 1 : 0)
}
export const byCategory = order(CATEGORIES)
export const byDiscipline = order(PRESET.disciplines)
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byDate = (a: Contest, b: Contest) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byId(a.id, b.id))

/** The entry's grades of its own disciplines. */
const grades = (e: Entry) => new Map(e.scores.filter((s) => e.disciplines.includes(s.discipline)).map((s) => [s.discipline, s.value]))
/** count = own disciplines; a missing grade counts 0 in the total; an entry without any grade has not started. */
export const stats = (e: Entry) => {
  const g = grades(e)
  return { count: new Set(e.disciplines).size, total: [...g.values()].reduce((a, b) => a + b, 0), graded: g.size, started: g.size > 0 }
}
/** total / count, rounded half up to hundredths in integers, the same on every client. */
export const average = (total: number, count: number) => Math.floor((2 * total + count) / (2 * count))

type Key = { category: string; count: number }
const byKey = (a: Key, b: Key) => byCategory(a.category, b.category) || a.count - b.count
const keyOf = (category: string, count: number) => `${category}|${count}`

/** Highest value first, equal values share a rank (1, 1, 3), then by person id. */
function ranked<T extends { personId: string }>(rows: T[], v: (r: T) => number) {
  const s = [...rows].sort((a, b) => v(b) - v(a) || byId(a.personId, b.personId))
  let rank = 0
  return s.map((r, i) => ({ ...r, rank: (rank = i > 0 && v(s[i - 1]) === v(r) ? rank : i + 1) }))
}

export type ContestRow = { rank: number | null; personId: string; total: number; graded: number }
export type ContestList = Key & { rows: ContestRow[] }
/** One list per category and count; entries that have not started follow without a rank. */
export function rankContest(c: Contest): { lists: ContestList[] } {
  const m = new Map<string, Key & { started: Omit<ContestRow, 'rank'>[]; idle: Omit<ContestRow, 'rank'>[] }>()
  for (const e of c.entries) {
    const s = stats(e)
    const l = m.get(keyOf(e.category, s.count)) ?? { category: e.category, count: s.count, started: [], idle: [] }
    m.set(keyOf(e.category, s.count), l)
    ;(s.started ? l.started : l.idle).push({ personId: e.personId, total: s.total, graded: s.graded })
  }
  return {
    lists: [...m.values()].sort(byKey).map((l) => ({
      category: l.category,
      count: l.count,
      rows: [...ranked(l.started, (r) => r.total), ...l.idle.sort((a, b) => byId(a.personId, b.personId)).map((r) => ({ ...r, rank: null }))],
    })),
  }
}

const inSeason = (c: Contest, s: Season) => c.date >= s.from && c.date <= s.to
const closed = (cs: Contest[]) => cs.filter((c) => c.status === 'closed').sort(byDate)

/** Started entries of closed contests, oldest first. */
const starts = (cs: Contest[]) => closed(cs).flatMap((c) => c.entries.map((e) => ({ c, e, ...stats(e) })).filter((x) => x.started))

export type SeasonRow = { rank: number; personId: string; total: number; contestId: string; starts: number }
export type ClubRow = { rank: number; personId: string; average: number; category: string; contestId: string; starts: number }
/** Per category and count each person's best total of the season; for the whole club each person's best average, ranked on the rounded value. Equal bests keep the earlier contest. */
export function rankSeason(cs: Contest[], s: Season) {
  const lists = new Map<string, Key & { by: Map<string, { personId: string; total: number; contestId: string; starts: number }> }>()
  const club = new Map<string, { personId: string; average: number; category: string; contestId: string; starts: number }>()
  for (const { c, e, count, total } of starts(cs.filter((x) => inSeason(x, s)))) {
    const l = lists.get(keyOf(e.category, count)) ?? { category: e.category, count, by: new Map() }
    lists.set(keyOf(e.category, count), l)
    const b = l.by.get(e.personId)
    l.by.set(e.personId, { personId: e.personId, total: b && b.total >= total ? b.total : total, contestId: b && b.total >= total ? b.contestId : c.id, starts: (b?.starts ?? 0) + 1 })
    const avg = average(total, count)
    const a = club.get(e.personId)
    club.set(e.personId, { personId: e.personId, average: a && a.average >= avg ? a.average : avg, category: a && a.average >= avg ? a.category : e.category, contestId: a && a.average >= avg ? a.contestId : c.id, starts: (a?.starts ?? 0) + 1 })
  }
  return {
    lists: [...lists.values()].sort(byKey).map((l) => ({ category: l.category, count: l.count, rows: ranked([...l.by.values()], (r) => r.total) as SeasonRow[] })),
    club: ranked([...club.values()], (r) => r.average) as ClubRow[],
  }
}

type Best = { total: number; contestId: string } | null
type BestGrade = { value: number; contestId: string } | null
/** The gymnast's started entries of closed contests: personal best (all seasons) and season best, by total per category and count and by grade per category and discipline. */
export function gymnastBests(cs: Contest[], personId: string, s: Season) {
  const mine = starts(cs).filter((x) => x.e.personId === personId)
  const totals = new Map<string, Key & { personal: Best; season: Best }>()
  const discs = new Map<string, { category: string; discipline: string; personal: BestGrade; season: BestGrade }>()
  const keep = <T extends { contestId: string }>(old: T | null, v: number, next: T, f: (t: T) => number) => (old && f(old) >= v ? old : next)
  for (const { c, e, count, total } of mine) {
    const season = inSeason(c, s)
    const t = totals.get(keyOf(e.category, count)) ?? { category: e.category, count, personal: null, season: null }
    totals.set(keyOf(e.category, count), t)
    const n = { total, contestId: c.id }
    t.personal = keep(t.personal, total, n, (x) => x.total)
    if (season) t.season = keep(t.season, total, n, (x) => x.total)
    for (const [discipline, value] of grades(e)) {
      const d = discs.get(`${e.category}|${discipline}`) ?? { category: e.category, discipline, personal: null, season: null }
      discs.set(`${e.category}|${discipline}`, d)
      const g = { value, contestId: c.id }
      d.personal = keep(d.personal, value, g, (x) => x.value)
      if (season) d.season = keep(d.season, value, g, (x) => x.value)
    }
  }
  return {
    bests: [...totals.values()].sort(byKey),
    disciplines: [...discs.values()].sort((a, b) => byCategory(a.category, b.category) || byDiscipline(a.discipline, b.discipline)),
  }
}

/** The gymnast's started entries of closed contests, newest first, for the list under the bests. */
export const gymnastHistory = (cs: Contest[], personId: string) =>
  starts(cs).filter((x) => x.e.personId === personId).reverse().map((x) => ({ contest: x.c, entry: x.e, total: x.total, count: x.count }))

/** Every grade an entry still lacks, by person and apparatus (the close dialog). */
export const missing = (c: Contest) => c.entries.flatMap((e) => { const g = grades(e); return e.disciplines.filter((d) => !g.has(d)).sort(byDiscipline).map((discipline) => ({ personId: e.personId, discipline })) })
/** «25 von 44 Noten»: the entries' own disciplines, not entries × the contest's. */
export const progress = (c: Contest) => ({ done: c.entries.reduce((n, e) => n + grades(e).size, 0), all: c.entries.reduce((n, e) => n + new Set(e.disciplines).size, 0) })

/**
 * The tag of a person's result in a closed contest, against their earlier started entries of closed contests in the same category and count:
 * the first start there, a personal best over all seasons, or a best of the contest's own season. `all` is every contest of every season.
 */
export function bestLabel(all: Contest[], c: Contest, personId: string, season: Season): 'Erster Start' | 'Bestleistung' | 'Saisonbest' | '' {
  const e = c.entries.find((x) => x.personId === personId)
  if (!e || !stats(e).started) return ''
  const { count, total } = stats(e)
  const before = starts(all).filter((x) => x.e.personId === personId && x.e.category === e.category && x.count === count && byDate(x.c, c) < 0)
  if (!before.length) return 'Erster Start'
  if (total > Math.max(...before.map((x) => x.total))) return 'Bestleistung'
  const inS = before.filter((x) => inSeason(x.c, season))
  return inSeason(c, season) && inS.length && total > Math.max(...inS.map((x) => x.total)) ? 'Saisonbest' : ''
}

// ---- grade input ----

/** 9.35 as «9.35». */
export const fmt = (v: number) => `${Math.floor(v / 100)}.${String(v % 100).padStart(2, '0')}`
export type Parsed = { value: number } | { clear: true } | { error: string }
export const RANGE = `Noten gehen von 0.00 bis ${fmt(MAX)}.`
/**
 * «935», «9.35» and «9,35» give 9.35. Digits alone are hundredths from three digits on; one or two digits are whole points («9» is 9.00, «10» is 10.00),
 * so a half-typed grade never saves as 0.09. The range is checked here, before sealing.
 */
export function parseGrade(text: string): Parsed {
  const t = text.trim()
  if (!t) return { clear: true }
  const sep = /^(\d{1,2})[.,](\d{0,2})$/.exec(t)
  const v = sep ? +sep[1] * 100 + +sep[2].padEnd(2, '0') : /^\d{1,2}$/.test(t) ? +t * 100 : /^\d{3,4}$/.test(t) ? +t : NaN
  return Number.isNaN(v) ? { error: 'Tippe die Note so: 935 oder 9.35.' } : v > MAX ? { error: RANGE } : { value: v }
}

/** Enter moves down to the next person who competes on that apparatus; `avail[row][col]` says so. Null at the end. */
export const nextDown = (avail: boolean[][], r: number, c: number): [number, number] | null => {
  for (let i = r + 1; i < avail.length; i++) if (avail[i][c]) return [i, c]
  return null
}

// ---- keys ----

/** Why this club cannot store contests yet, from `GET /club/keys` and whether this tab holds the keys; '' when it can. */
export function keyProblem(keys: ClubKeys | undefined, unlocked: boolean): string {
  if (!keys) return ''
  const has = (n: number) => keys.scopes.some((s) => s.scope === n)
  if (!has(1)) return 'Der Verein hat die Schlüssel noch nicht eingerichtet. Ein Vereinsadmin richtet sie unter «Optionen › Schlüssel» ein. Erst dann lassen sich Wettkämpfe speichern.'
  if (!has(2) || keys.keyedAdmins < 2) return 'Für Noten und Kategorien braucht der Verein mindestens zwei Admins mit Schlüssel. Ein Vereinsadmin richtet das unter «Optionen › Schlüssel» ein.'
  return unlocked ? '' : 'locked'
}

/** «vor 8 Sekunden» for the live ranking's refresh note. */
export const agoText = (seconds: number) => {
  const n = Math.max(0, Math.floor(seconds))
  return n < 60 ? `vor ${n} ${n === 1 ? 'Sekunde' : 'Sekunden'}` : n < 3600 ? `vor ${Math.floor(n / 60)} ${n < 120 ? 'Minute' : 'Minuten'}` : 'vor über einer Stunde'
}
/** The highest grade per apparatus among rows, to mark it in a list. */
export const topGrades = (rows: { code: string; value?: number }[][]) => {
  const m = new Map<string, number>()
  for (const r of rows) for (const c of r) if (c.value !== undefined && c.value > (m.get(c.code) ?? -1)) m.set(c.code, c.value)
  return m
}

/** One apparatus switched in a person's list, in `order`; the last one stays. */
export const toggled = (cur: string[], d: string, order: string[]) =>
  cur.includes(d) ? (cur.length > 1 ? cur.filter((x) => x !== d) : cur) : [...cur, d].sort((a, b) => order.indexOf(a) - order.indexOf(b))

/** An entry as the contest form edits it, and as it was loaded (with the stored entry's id). */
export type Start = { category: string; disciplines: string[] }
export type Loaded = Record<string, Start & { id: string }>
const sameList = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join()

/**
 * What the user did to the loaded list, by person id: only that is sent, so what others changed meanwhile stays.
 * `discs` are the contest's apparatus; `newId` gives the id of an added entry and keeps it over retries.
 */
export function entryChanges(loaded: Loaded, starts: Record<string, Start>, discs: string[], newId: (personId: string) => string) {
  const upsert = Object.entries(starts).flatMap(([personId, s]) => {
    const disciplines = s.disciplines.filter((d) => discs.includes(d)) as ResourceCode[]
    const old = loaded[personId]
    if (!old) return [{ id: newId(personId), personId, category: s.category, disciplines, added: true }]
    const moved = !sameList(old.disciplines, disciplines)
    return moved || old.category !== s.category ? [{ id: old.id, personId, category: s.category, ...(moved && { disciplines }) }] : []
  })
  return { upsert, remove: Object.keys(loaded).filter((pid) => !starts[pid]) }
}

/** The user's changes on top of a freshly read list. `gone`: changed people whom somebody else removed; they stay removed. */
export function rebase(loaded: Loaded, starts: Record<string, Start>, fresh: Loaded) {
  const next: Record<string, Start> = Object.fromEntries(Object.entries(fresh).map(([pid, e]) => [pid, { category: e.category, disciplines: e.disciplines }]))
  const gone: string[] = []
  for (const [pid, s] of Object.entries(starts)) {
    const old = loaded[pid]
    if (!old) next[pid] = s
    else {
      const category = s.category !== old.category
      const disciplines = !sameList(s.disciplines, old.disciplines)
      if (!category && !disciplines) continue
      if (!fresh[pid]) gone.push(pid)
      else next[pid] = { category: category ? s.category : fresh[pid].category, disciplines: disciplines ? s.disciplines : fresh[pid].disciplines }
    }
  }
  for (const pid of Object.keys(loaded)) if (!starts[pid]) delete next[pid]
  return { starts: next, gone }
}

/** How many stored grades go when the contest drops an apparatus: of every stored entry, also of people already removed in the form. */
export const gradesOn = (entries: { scores: { discipline: string }[] }[], discipline: string) => entries.reduce((n, e) => n + e.scores.filter((s) => s.discipline === discipline).length, 0)

type Sent = { upsert: { id: string; personId: string; category: string; disciplines?: string[]; added?: boolean }[]; remove: string[] }
/**
 * After a save of the entries whose answer never came: `fresh` is the list read again, `sent` what that save carried. The server applies it as a whole or not at all.
 * `theirs` is false when `fresh` differs by nothing but our own save: then the form's starts stand as they are on top of it.
 */
export function settle(loaded: Loaded, sent: Sent, starts: Record<string, Start>, fresh: Loaded, discs: string[]) {
  const applied: Loaded = { ...loaded }
  for (const pid of sent.remove) delete applied[pid]
  for (const e of sent.upsert) applied[e.personId] = { id: e.id, category: e.category, disciplines: e.disciplines ?? loaded[e.personId]?.disciplines ?? [] }
  // A removed contest apparatus is gone from every entry, whoever's save that was.
  const key = (l: Loaded) => Object.keys(l).sort().map((p) => [p, l[p].id, l[p].category, l[p].disciplines.filter((d) => discs.includes(d)).sort()])
  const same = (a: Loaded, b: Loaded) => JSON.stringify(key(a)) === JSON.stringify(key(b))
  // An added entry's id is ours alone, so finding it proves the save arrived even if somebody changed the list since.
  const arrived = same(applied, fresh) || sent.upsert.some((e) => e.added && fresh[e.personId]?.id === e.id)
  const base = arrived ? applied : loaded
  return same(base, fresh) ? { starts, gone: [], theirs: false } : { ...rebase(base, starts, fresh), theirs: true }
}

