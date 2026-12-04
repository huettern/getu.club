// Dates are plain YYYY-MM-DD strings (Europe/Zurich); all arithmetic is done in UTC so DST never matters.
const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.']

const toDate = (iso: string) => new Date(iso + 'T00:00:00Z')

export const today = () => {
  const d = new Date()
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10)
}

export const addDays = (iso: string, n: number) => {
  const d = toDate(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Default end of «Plan generieren»: the next 31 July on or after `now`, capped to 365 days after `from` (the API allows 366 days) and never before `from`. */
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
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)) // the Thursday decides the ISO year
  return Math.ceil(((+d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)
}

/** "9.–15. Nov. 2026" for the week starting on `monday`. */
export const formatWeek = (monday: string) => {
  const a = toDate(monday)
  const b = toDate(addDays(monday, 6))
  const [da, db, ma, mb, ya, yb] = [a.getUTCDate(), b.getUTCDate(), MONTHS[a.getUTCMonth()], MONTHS[b.getUTCMonth()], a.getUTCFullYear(), b.getUTCFullYear()]
  if (ya !== yb) return `${da}. ${ma} ${ya}–${db}. ${mb} ${yb}`
  return ma === mb ? `${da}.–${db}. ${mb} ${yb}` : `${da}. ${ma}–${db}. ${mb} ${yb}`
}

/** "16.11.2026" */
export const formatDate = (iso: string) => iso.split('-').reverse().join('.')
/** "1. Aug. 2026" */
export const formatShort = (iso: string) => `${+iso.slice(8)}. ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`
export const weekdayShort = (n: number) => DAYS[n % 7] // 1 = Monday ... 7 = Sunday

/** Last moment to give a slot back: 48 h before the session starts, as "Mi, 11. Nov., 18:00". */
export const releaseDeadline = (date: string, start: string) => `${formatDay(addDays(date, -2))}, ${start}`
/** shortcut: browser time is taken as Europe/Zurich and DST is ignored, the API stays the authority; upgrade if coaches travel. */
export const canRelease = (date: string, start: string, now = new Date()) =>
  +new Date(`${addDays(date, -2)}T${start}:00`) > +now

/** Leiterplanung folding: days 1-7 from `now` open, days 8-14 under "Nächste Woche", the rest later. `dates` are YYYY-MM-DD. */
export const foldDates = (dates: string[], now: string) => ({
  open: dates.filter((d) => d < addDays(now, 7)),
  next: dates.filter((d) => d >= addDays(now, 7) && d < addDays(now, 14)),
  later: dates.filter((d) => d >= addDays(now, 14)),
})
