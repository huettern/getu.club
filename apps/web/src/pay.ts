import type { Einsatz, PayCounts, PayLeaders, PayRates, Season } from './api'
import { byName } from './names'
import { addDays, formatDay, formatShort } from './dates'

// Period, money and list helpers for Entschädigung (compensation) and Meine Einsätze. The Android copy, apps/android/app/src/main/java/ch/getu/app/logic/Pay.kt, has the same test cases.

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
/** The `year` is the season's start year or the calendar year. `from` and `to` are used only for «Eigener Zeitraum» (own period). */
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
/** Returns true when `from` is not after `to` and the two are less than MAX_DAYS apart. */
export const validRange = (from: string, to: string) => from <= to && (Date.parse(to) - Date.parse(from)) / 864e5 < MAX_DAYS

/** The current and the four seasons before it, newest first, for the season dropdown. */
export const seasonOptions = (s: Season, now: string): [string, string][] =>
  [0, 1, 2, 3, 4].map((i) => seasonStarting(s, seasonOf(s, now).year - i)).map((x) => [String(x.year), x.label])
export const yearOptions = (now: string): [string, string][] => [0, 1, 2, 3, 4].map((i) => String(+now.slice(0, 4) - i)).map((y) => [y, y])

/** Season text for the current season, e.g. «Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.» (the season ends the day before the next one starts). */
export const seasonLine = (s: Season, now: string) => {
  const x = seasonOf(s, now)
  const day = (d: string) => formatShort(d).slice(0, -5)
  // An abbreviated month («13. Feb.») already ends the sentence.
  return `Endet am Tag davor: ${day(x.to).replace(/\.$/, '')}. Aktuelle Saison ${x.label} · ${formatShort(x.from)} – ${formatShort(x.to)}.`
}

/** Formats an amount in CHF with the Swiss apostrophe as thousands separator, e.g. 3'000.00. The API's CSV keeps plain numbers, so this is for display only. */
export const chf = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, "'")

/** The calculation shown for a total, e.g. «18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00». Terms with a count of 0 are left out. */
export const formula = (c: PayCounts, r: PayRates, total: number) => {
  const terms = [c.leiter && `${c.leiter} × ${chf(r.leiter)}`, c.hilfsleiter && `${c.hilfsleiter} × ${chf(r.hilfsleiter)}`, c.fahrten && `${c.fahrten} ${c.fahrten === 1 ? 'Fahrt' : 'Fahrten'} × ${chf(r.fahrt)}`].filter(Boolean)
  return `${terms.length ? terms.join(' + ') : 'Keine Einsätze'} = CHF ${chf(total)}`
}

const minutes = (hhmm: string, add: number) => {
  const t = +hhmm.slice(0, 2) * 60 + +hhmm.slice(3) + add
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
/** The time label of a day: «18:00–20:00» for a training, «180 Min.» for a day with a duration, else «ohne Dauer» (no duration). A Lagertag (camp day) shows «ganzer Tag» (whole day). */
export const einsatzWhen = (e: Pick<Einsatz, 'kind' | 'time' | 'durationMin'>) =>
  e.kind === 'Training' ? (e.time ? (e.durationMin ? `${e.time}–${minutes(e.time, e.durationMin)}` : e.time) : 'ohne Zeit')
    : e.durationMin ? `${e.durationMin} Min.` : e.kind === 'Lagertag' ? 'ganzer Tag' : 'ohne Dauer'
export const functionLabel = (f: Einsatz['function']) => (f === 'leiter' ? 'Leitung' : 'Hilfsleitung')
export const groupNames = (e: Pick<Einsatz, 'groups'>) => e.groups.map((g) => g.name).join(', ')

/** Groups rows by month, newest first. Each entry is [«November 2026», rows]. */
export const byMonth = (rows: Einsatz[]): [string, Einsatz[]][] => {
  const out: [string, Einsatz[]][] = []
  for (const e of [...rows].sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? ''))) {
    const label = `${MONTH_NAMES[+e.date.slice(5, 7) - 1]} ${e.date.slice(0, 4)}`
    if (out[out.length - 1]?.[0] === label) out[out.length - 1][1].push(e)
    else out.push([label, [e]])
  }
  return out
}
/** A date label, e.g. «Sa, 21. Nov. 2026». */
export const einsatzDay = (date: string) => `${formatDay(date)} ${date.slice(0, 4)}`

/** Returns the number for a rate typed into a rate field: at most two decimals, from 0 to 100000. Returns null for anything else. */
export const parseRate = (s: string) => {
  const t = s.trim().replace(',', '.')
  return /^\d{1,6}(\.\d{1,2})?$/.test(t) && +t <= 100000 ? +t : null
}

// The pay overview and CSV computed from the Einsätze (ADR 0020 decision 6); the server's rules of apps/api/src/pay.ts, with its test cases.
export type PersonEinsatz = Einsatz & { personId: string; name: string }
const cents = (n: number) => Math.round(n * 100)
const fixed = (c: number) => (c / 100).toFixed(2)

export const count = (es: Pick<Einsatz, 'function' | 'drove'>[]): PayCounts => ({ leiter: es.filter((e) => e.function === 'leiter').length, hilfsleiter: es.filter((e) => e.function === 'hilfsleiter').length, fahrten: es.filter((e) => e.drove).length })
/** Amount in CHF: count times rate, rounded to cents, summed in cents. */
export const total = (c: PayCounts, r: PayRates) => (c.leiter * cents(r.leiter) + c.hilfsleiter * cents(r.hilfsleiter) + c.fahrten * cents(r.fahrt)) / 100

/** One row per person with an Einsatz (by name) and the sums. */
export function computePay(es: PersonEinsatz[], r: PayRates) {
  const by = new Map<string, PersonEinsatz[]>()
  for (const e of es) by.set(e.personId, [...(by.get(e.personId) ?? []), e])
  const rows = [...by.values()].map((p) => { const c = count(p); return { person: { id: p[0].personId, name: p[0].name }, ...c, total: total(c, r) } })
  rows.sort((a, b) => byName(a.person.name, b.person.name) || a.person.id.localeCompare(b.person.id))
  const sum = rows.reduce((s, x) => ({ leiter: s.leiter + x.leiter, hilfsleiter: s.hilfsleiter + x.hilfsleiter, fahrten: s.fahrten + x.fahrten }), { leiter: 0, hilfsleiter: 0, fahrten: 0 })
  return { rows, sum: { ...sum, total: total(sum, r) } }
}

// A leading =, +, - or @ would run as a formula in Excel and Sheets.
const field = (s: string) => { const v = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v }
/** The export of the contract: `;`, a byte order mark, CRLF, plain amounts. `full`: full names by person id, because the file leaves the app. */
export function buildPayCsv(es: PersonEinsatz[], r: PayRates, from: string, to: string, full = new Map<string, string>()) {
  const { rows, sum } = computePay(es, r)
  const ordered = [...es].sort((a, b) => byName(a.name, b.name) || a.personId.localeCompare(b.personId) || a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
  const lines: string[][] = [
    [`Abrechnung ${from} bis ${to}`], [],
    ['Name', 'Einsätze Leiter/in', 'Ansatz Leiter/in', 'Einsätze Hilfsleiter/in', 'Ansatz Hilfsleiter/in', 'Fahrten', 'Ansatz Fahrt', 'Total CHF'],
    ...rows.map((x) => [full.get(x.person.id) ?? x.person.name, x.leiter, fixed(cents(r.leiter)), x.hilfsleiter, fixed(cents(r.hilfsleiter)), x.fahrten, fixed(cents(r.fahrt)), fixed(cents(x.total))].map(String)),
    ['Total', sum.leiter, fixed(cents(r.leiter)), sum.hilfsleiter, fixed(cents(r.hilfsleiter)), sum.fahrten, fixed(cents(r.fahrt)), fixed(cents(sum.total))].map(String), [],
    ['Name', 'Datum', 'Tätigkeit', 'Gruppen', 'Zeit', 'Dauer', 'Als', 'Fahrt'],
    ...ordered.map((e) => [full.get(e.personId) ?? e.name, e.date, e.kind, e.groups.map((g) => g.name).join(', '), e.time ?? '', e.durationMin?.toString() ?? '', e.function === 'leiter' ? 'Leiter/in' : 'Hilfsleiter/in', e.drove ? 'ja' : '']),
  ]
  return '\uFEFF' + lines.map((l) => l.map(field).join(';')).join('\r\n') + '\r\n'
}

/** Same rules as `einsaetze` in apps/api/src/pay.ts; names come from the opened lists. */
export function einsaetze(f: Pick<PayLeaders, 'leaders' | 'drivers'>, name: (personId: string) => string, group: (groupId: string) => string): PersonEinsatz[] {
  const m = new Map<string, PersonEinsatz>()
  for (const r of f.leaders) {
    const training = r.kind === 'Training'
    const key = [r.personId, r.date, training ? r.time ?? '' : ''].join('|')
    let e = m.get(key)
    if (!e) m.set(key, (e = { personId: r.personId, name: name(r.personId), date: r.date, kind: r.kind, time: training ? r.time : null, durationMin: r.durationMin, groups: [], function: r.function, drove: false }))
    if (!e.groups.some((g) => g.id === r.groupId)) e.groups.push({ id: r.groupId, name: group(r.groupId) })
    if (r.function === 'leiter') e.function = 'leiter'
  }
  const drove = new Set(f.drivers.map((d) => `${d.personId}|${d.date}`))
  return [...m.values()]
    .map((e) => ({ ...e, groups: e.groups.sort((a, b) => byName(a.name, b.name)), drove: e.kind === 'Wettkampf' && drove.has(`${e.personId}|${e.date}`) }))
    .sort((a, b) => byName(a.name, b.name) || a.personId.localeCompare(b.personId) || a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
}
