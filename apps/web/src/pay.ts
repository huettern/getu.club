import type { Einsatz, PayCounts, PayRates, Season } from './api'
import { addDays, formatDay, formatShort } from './dates'

// Period, money and list helpers for Entschädigung and Meine Einsätze. Android mirrors this in Pay.kt with the same test cases.

export const DEFAULT_SEASON: Season = { startMonth: 8, startDay: 1 }
export const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
/** The API takes at most this many days between `from` and `to`. */
export const MAX_DAYS = 400

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

/** The season that begins in year `year`: ends the day before one year later, labelled «2026/27» (a season from 1 January is just «2026»). */
export const seasonStarting = (s: Season, year: number) => ({
  year,
  from: iso(year, s.startMonth, s.startDay),
  to: addDays(iso(year + 1, s.startMonth, s.startDay), -1),
  label: s.startMonth === 1 && s.startDay === 1 ? String(year) : `${year}/${String((year + 1) % 100).padStart(2, '0')}`,
})
/** The season that contains `date`. */
export const seasonOf = (s: Season, date: string) => seasonStarting(s, +date.slice(0, 4) - (date < iso(+date.slice(0, 4), s.startMonth, s.startDay) ? 1 : 0))

export type PeriodKind = 'season' | 'year' | 'custom'
/** `year`: the season's start year or the calendar year; `from`/`to` only for «Eigener Zeitraum». */
export type Period = { kind: PeriodKind; year: number; from: string; to: string }

export const initialPeriod = (s: Season, now: string): Period => ({ kind: 'season', year: seasonOf(s, now).year, from: seasonOf(s, now).from, to: now })
/** Another segment: the current season or year, or from the season start up to today. */
export const withKind = (p: Period, kind: PeriodKind, s: Season, now: string): Period =>
  kind === 'custom' ? { ...p, kind, from: seasonOf(s, now).from, to: now } : { ...p, kind, year: kind === 'season' ? seasonOf(s, now).year : +now.slice(0, 4) }

/** The days to ask for, and the title («Saison 2026/27», «Jahr 2026», or the two dates). */
export const resolve = (p: Period, s: Season) => {
  if (p.kind === 'season') { const x = seasonStarting(s, p.year); return { from: x.from, to: x.to, label: `Saison ${x.label}`, range: `${formatShort(x.from)} – ${formatShort(x.to)}` } }
  if (p.kind === 'year') return { from: iso(p.year, 1, 1), to: iso(p.year, 12, 31), label: `Jahr ${p.year}`, range: `1. Jan. ${p.year} – 31. Dez. ${p.year}` }
  return { from: p.from, to: p.to, label: `${formatShort(p.from)} – ${formatShort(p.to)}`, range: '' }
}
/** From not after to, and not more than MAX_DAYS apart. */
export const validRange = (from: string, to: string) => from <= to && (Date.parse(to) - Date.parse(from)) / 864e5 < MAX_DAYS

/** The current and the four seasons before it, newest first, for the Select. */
export const seasonOptions = (s: Season, now: string): [string, string][] =>
  [0, 1, 2, 3, 4].map((i) => seasonStarting(s, seasonOf(s, now).year - i)).map((x) => [String(x.year), x.label])
export const yearOptions = (now: string): [string, string][] => [0, 1, 2, 3, 4].map((i) => String(+now.slice(0, 4) - i)).map((y) => [y, y])

/** «Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.» */
export const seasonLine = (s: Season, now: string) => {
  const x = seasonOf(s, now)
  const day = (d: string) => formatShort(d).slice(0, -5)
  return `Endet am Tag davor: ${day(x.to)}. Aktuelle Saison ${x.label} · ${formatShort(x.from)} – ${formatShort(x.to)}.`
}

/** CHF with the Swiss apostrophe: 3'000.00 (the CSV from the API has plain numbers). */
export const chf = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, "'")

/** «18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00»; terms with a count of 0 are left out. */
export const formula = (c: PayCounts, r: PayRates, total: number) => {
  const terms = [c.leiter && `${c.leiter} × ${chf(r.leiter)}`, c.hilfsleiter && `${c.hilfsleiter} × ${chf(r.hilfsleiter)}`, c.fahrten && `${c.fahrten} ${c.fahrten === 1 ? 'Fahrt' : 'Fahrten'} × ${chf(r.fahrt)}`].filter(Boolean)
  return `${terms.length ? terms.join(' + ') : 'Keine Einsätze'} = CHF ${chf(total)}`
}

const minutes = (hhmm: string, add: number) => {
  const t = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3) + add
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
/** «18:00–20:00» for a training, «180 Min.» for a day with a duration, else «ohne Dauer» (Lagertag: «ganzer Tag»). */
export const einsatzWhen = (e: Pick<Einsatz, 'kind' | 'time' | 'durationMin'>) =>
  e.kind === 'Training' ? (e.time ? (e.durationMin ? `${e.time}–${minutes(e.time, e.durationMin)}` : e.time) : 'ohne Zeit')
    : e.durationMin ? `${e.durationMin} Min.` : e.kind === 'Lagertag' ? 'ganzer Tag' : 'ohne Dauer'
export const functionLabel = (f: Einsatz['function']) => (f === 'leiter' ? 'Leitung' : 'Hilfsleitung')
export const groupNames = (e: Pick<Einsatz, 'groups'>) => e.groups.map((g) => g.name).join(', ')

/** Newest first, grouped by month: [«November 2026», rows][]. */
export const byMonth = (rows: Einsatz[]): [string, Einsatz[]][] => {
  const out: [string, Einsatz[]][] = []
  for (const e of [...rows].sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? ''))) {
    const label = `${MONTH_NAMES[+e.date.slice(5, 7) - 1]} ${e.date.slice(0, 4)}`
    if (out[out.length - 1]?.[0] === label) out[out.length - 1][1].push(e)
    else out.push([label, [e]])
  }
  return out
}
/** «Sa, 21. Nov. 2026» */
export const einsatzDay = (date: string) => `${formatDay(date)} ${date.slice(0, 4)}`

/** The rate fields hold text: a number with at most two decimals, 0 to 100000; null when it is not one. */
export const parseRate = (s: string) => {
  const t = s.trim().replace(',', '.')
  return /^\d{1,6}(\.\d{1,2})?$/.test(t) && +t <= 100000 ? +t : null
}
