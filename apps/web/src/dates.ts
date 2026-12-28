// Dates are plain YYYY-MM-DD strings in Europe/Zurich time. All arithmetic runs in UTC, so daylight saving time never shifts a day.
const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.']

const toDate = (iso: string) => new Date(iso + 'T00:00:00Z')

/** The wall clock in Europe/Zurich as "YYYY-MM-DDTHH:mm", whatever zone the browser is in. Two of these compare as strings. */
export const zurich = (now: string | Date = new Date()) => new Date(now).toLocaleString('sv-SE', { timeZone: 'Europe/Zurich' }).slice(0, 16).replace(' ', 'T')

export const today = (now?: Date) => zurich(now).slice(0, 10)

/** '' for '': a cleared date field must not throw while the page renders. */
export const addDays = (iso: string, n: number) => {
  if (!iso) return ''
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Default end of «Plan generieren» (generate plan): the next 31 July on or after `now`, capped at 365 days after `from` (the API allows 366 days), and never before `from`. */
export const seasonEnd = (now: string, from: string) => {
  const y = Number(now.slice(0, 4))
  const end = now <= `${y}-07-31` ? `${y}-07-31` : `${y + 1}-07-31`
  const cap = addDays(from, 365)
  return end < from ? from : end > cap ? cap : end
}

export const mondayOf = (iso: string) => addDays(iso, -((toDate(iso).getUTCDay() + 6) % 7))

export const formatDay = (iso: string) => {
  const d = toDate(iso)
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`
}

/** The first `count` dates of the plan with at least one planned session. */
export const trainingDates = (days: { date: string; sessions: { status: string }[] }[], count: number) =>
  days.filter((d) => d.sessions.some((s) => s.status === 'planned')).map((d) => d.date).slice(0, count)

export const groupByDate = <T>(items: T[], date: (t: T) => string) => {
  const m = new Map<string, T[]>()
  for (const i of items) m.set(date(i), [...(m.get(date(i)) ?? []), i])
  return [...m]
}

export const isoWeek = (iso: string) => {
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)) // The Thursday of the week decides its ISO year.
  return Math.ceil(((+d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)
}

/** Label for the week that starts on `monday`, e.g. "9.–15. Nov. 2026". */
export const formatWeek = (monday: string) => {
  const a = toDate(monday)
  const b = toDate(addDays(monday, 6))
  const [da, db, ma, mb, ya, yb] = [a.getUTCDate(), b.getUTCDate(), MONTHS[a.getUTCMonth()], MONTHS[b.getUTCMonth()], a.getUTCFullYear(), b.getUTCFullYear()]
  if (ya !== yb) return `${da}. ${ma} ${ya}–${db}. ${mb} ${yb}`
  return ma === mb ? `${da}.–${db}. ${mb} ${yb}` : `${da}. ${ma}–${db}. ${mb} ${yb}`
}

/** Numeric date, e.g. "16.11.2026". */
export const formatDate = (iso: string) => iso.split('-').reverse().join('.')
/** Date with the year, e.g. "1. Aug. 2026". */
export const formatShort = (iso: string) => `${+iso.slice(8)}. ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`
/** Date in a table, e.g. "01.08.2026"; `formatDate` does the same for a plain YYYY-MM-DD. */
export const numericDate = (at: string | Date) => new Date(at).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' })
/** Date and time in a table or a line, e.g. "01.08.2026, 14:05". */
export const stamp = (at: string) => new Date(at).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })
/** Date as a heading, e.g. "Samstag, 1. August". */
export const formatHeading = (iso: string) => toDate(iso).toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
export const weekdayShort = (n: number) => DAYS[n % 7] // 1 is Monday and 7 is Sunday.

/** The last moment to give a slot back, 48 hours before the session starts, e.g. "Mi, 11. Nov., 18:00". */
export const releaseDeadline = (date: string, start: string) => {
  const d = deadlineWall(date, start)
  return `${formatDay(d.slice(0, 10))}, ${d.slice(11)}`
}
/** That moment on the Zurich wall clock. */
export const deadlineWall = (date: string, start: string) => {
  const wall = Date.parse(`${date}T${start}Z`)
  const offset = Date.parse(`${zurich(new Date(wall))}Z`) - wall
  return zurich(new Date(wall - offset - 48 * 3600_000))
}
/** 48 real hours, as the API counts them (`apps/api/src/board.ts`): a clock change in between moves the deadline by one hour on the wall clock. */
export const canRelease = (date: string, start: string, now = new Date()) => `${date}T${start}` > zurich(new Date(+now + 48 * 3600_000))

/** Groups the days for the Leiterplanung page: days 1 to 7 from `now` are open, days 8 to 14 fall under "Nächste Woche" (next week), and the rest come later. `dates` are YYYY-MM-DD. */
export const foldDates = (dates: string[], now: string) => ({
  open: dates.filter((d) => d < addDays(now, 7)),
  next: dates.filter((d) => d >= addDays(now, 7) && d < addDays(now, 14)),
  later: dates.filter((d) => d >= addDays(now, 14)),
})
