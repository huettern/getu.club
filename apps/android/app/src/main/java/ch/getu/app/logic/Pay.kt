package ch.getu.app.logic

import ch.getu.api.models.Einsatz
import ch.getu.api.models.Season
import java.time.LocalDate

// Port of apps/web/src/pay.ts (period, money and list helpers of Entschädigung (pay) and Meine Einsätze (own assignments)); apps/web/src/pay.test.ts has the same cases.
val DEFAULT_SEASON = Season(startMonth = 8, startDay = 1)
val MONTH_NAMES = listOf("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember")
private val SHORT = listOf("Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez.")
/** The API takes at most this many days between `from` and `to`. */
const val MAX_DAYS = 400

/** "1. Aug. 2026" */
fun formatShort(iso: String): String = LocalDate.parse(iso).let { "${it.dayOfMonth}. ${SHORT[it.monthValue - 1]} ${it.year}" }

private fun iso(y: Int, m: Int, d: Int) = "%04d-%02d-%02d".format(y, m, d)

data class SeasonSpan(val year: Int, val from: String, val to: String, val label: String)

/** The season that begins in year `year`: ends the day before one year later, labelled «2026/27» (a season from 1 January is just «2026»). */
fun seasonStarting(s: Season, year: Int) = SeasonSpan(
    year, iso(year, s.startMonth, s.startDay), addDays(iso(year + 1, s.startMonth, s.startDay), -1),
    if (s.startMonth == 1 && s.startDay == 1) "$year" else "$year/${"%02d".format((year + 1) % 100)}",
)

/** The season that contains `date`. */
fun seasonOf(s: Season, date: String): SeasonSpan {
    val y = date.take(4).toInt()
    return seasonStarting(s, if (date < iso(y, s.startMonth, s.startDay)) y - 1 else y)
}

enum class PeriodKind { season, year, custom }

/** `year`: the season's start year or the calendar year; `from`/`to` only for «Eigener Zeitraum». */
data class PayPeriod(val kind: PeriodKind, val year: Int, val from: String, val to: String)

fun initialPeriod(s: Season, now: String) = seasonOf(s, now).let { PayPeriod(PeriodKind.season, it.year, it.from, now) }

/** Another segment: the current season or year, or from the season start up to today. */
fun withKind(p: PayPeriod, kind: PeriodKind, s: Season, now: String) =
    if (kind == PeriodKind.custom) p.copy(kind = kind, from = seasonOf(s, now).from, to = now)
    else p.copy(kind = kind, year = if (kind == PeriodKind.season) seasonOf(s, now).year else now.take(4).toInt())

data class Resolved(val from: String, val to: String, val label: String, val range: String)

/** The days to ask for, and the title («Saison 2026/27», «Jahr 2026», or the two dates). */
fun resolve(p: PayPeriod, s: Season): Resolved = when (p.kind) {
    PeriodKind.season -> seasonStarting(s, p.year).let { Resolved(it.from, it.to, "Saison ${it.label}", "${formatShort(it.from)} – ${formatShort(it.to)}") }
    PeriodKind.year -> Resolved(iso(p.year, 1, 1), iso(p.year, 12, 31), "Jahr ${p.year}", "1. Jan. ${p.year} – 31. Dez. ${p.year}")
    PeriodKind.custom -> Resolved(p.from, p.to, "${formatShort(p.from)} – ${formatShort(p.to)}", "")
}

/** From not after to, and not more than MAX_DAYS apart. */
fun validRange(from: String, to: String) = from <= to && java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to)) < MAX_DAYS

/** The current and the four seasons before it, newest first. */
fun seasonOptions(s: Season, now: String): List<Pair<String, String>> =
    (0..4).map { seasonStarting(s, seasonOf(s, now).year - it) }.map { it.year.toString() to it.label }
fun yearOptions(now: String): List<Pair<String, String>> = (0..4).map { (now.take(4).toInt() - it).toString() }.map { it to it }

/** «Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.» */
fun seasonLine(s: Season, now: String): String {
    val x = seasonOf(s, now)
    return "Endet am Tag davor: ${formatShort(x.to).dropLast(5)}. Aktuelle Saison ${x.label} · ${formatShort(x.from)} – ${formatShort(x.to)}."
}

/** CHF with the Swiss apostrophe: 3'000.00 (the CSV from the API has plain numbers). */
fun chf(n: Double): String = "%.2f".format(java.util.Locale.ROOT, n).replace(Regex("\\B(?=(\\d{3})+\\.)"), "'")

/** «18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00»; terms with a count of 0 are left out. */
fun formula(leiter: Int, hilfsleiter: Int, fahrten: Int, rl: Double, rh: Double, rf: Double, total: Double): String {
    val terms = listOfNotNull(
        if (leiter > 0) "$leiter × ${chf(rl)}" else null,
        if (hilfsleiter > 0) "$hilfsleiter × ${chf(rh)}" else null,
        if (fahrten > 0) "$fahrten ${if (fahrten == 1) "Fahrt" else "Fahrten"} × ${chf(rf)}" else null,
    )
    return "${if (terms.isEmpty()) "Keine Einsätze" else terms.joinToString(" + ")} = CHF ${chf(total)}"
}

private fun plus(hhmm: String, add: Int): String {
    val t = hhmm.take(2).toInt() * 60 + hhmm.drop(3).toInt() + add
    return "%02d:%02d".format(t / 60 % 24, t % 60)
}

/** «18:00–20:00» for a training, «180 Min.» for a day with a duration, else «ohne Dauer» (Lagertag: «ganzer Tag»). */
fun einsatzWhen(kind: String, time: String?, durationMin: Int?): String =
    if (kind == "Training") (if (time == null) "ohne Zeit" else if (durationMin != null) "$time–${plus(time, durationMin)}" else time)
    else durationMin?.let { "$it Min." } ?: if (kind == "Lagertag") "ganzer Tag" else "ohne Dauer"
fun einsatzWhen(e: Einsatz) = einsatzWhen(e.kind, e.time, e.durationMin)
fun functionLabel(f: String) = if (f == CoachFunction.leiter) "Leitung" else "Hilfsleitung"
fun groupNames(e: Einsatz) = e.groups.joinToString(", ") { it.name }

/** Newest first, grouped by month: «November 2026» to rows. */
fun byMonth(rows: List<Einsatz>): List<Pair<String, List<Einsatz>>> =
    rows.sortedWith(compareByDescending<Einsatz> { it.date.toString() }.thenByDescending { it.time ?: "" })
        .groupBy { "${MONTH_NAMES[it.date.monthValue - 1]} ${it.date.year}" }.toList()

/** «Sa, 21. Nov. 2026» */
fun einsatzDay(date: String) = "${formatDay(date)} ${date.take(4)}"

/** The rate fields hold text: a number with at most two decimals, 0 to 100000; null when it is not one. */
fun parseRate(s: String): Double? {
    val t = s.trim().replace(',', '.')
    return if (Regex("\\d{1,6}(\\.\\d{1,2})?").matches(t) && t.toDouble() <= 100000) t.toDouble() else null
}
