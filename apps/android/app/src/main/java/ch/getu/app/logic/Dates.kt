package ch.getu.app.logic

import ch.getu.api.models.Day
import ch.getu.api.models.TrainingStatus
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.temporal.IsoFields
import java.time.temporal.TemporalAdjusters

// Port of apps/web/src/dates.ts. Dates are plain YYYY-MM-DD strings in Europe/Zurich, as the API and the web use.
private val ZURICH = ZoneId.of("Europe/Zurich")
private val DAYS = listOf("So", "Mo", "Di", "Mi", "Do", "Fr", "Sa")
private val MONTHS = listOf("Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez.")

fun today(): String = LocalDate.now(ZURICH).toString()

fun addDays(iso: String, n: Long): String = LocalDate.parse(iso).plusDays(n).toString()

/** Default end of the plan generation: the next 31 July on or after `now`, capped to 365 days after `from` and never before `from`. */
fun seasonEnd(now: String, from: String): String {
    val n = LocalDate.parse(now)
    val end = LocalDate.of(n.year, 7, 31).let { if (n.isAfter(it)) it.plusYears(1) else it }
    val f = LocalDate.parse(from)
    return maxOf(f, minOf(end, f.plusDays(365))).toString()
}

fun mondayOf(iso: String): String = LocalDate.parse(iso).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).toString()

/** "Fr, 13. Nov." */
fun formatDay(iso: String): String = LocalDate.parse(iso).let { "${DAYS[it.dayOfWeek.value % 7]}, ${it.dayOfMonth}. ${MONTHS[it.monthValue - 1]}" }

/** The first `count` dates of the plan with at least one planned session. */
fun trainingDates(days: List<Day>, count: Int): List<String> =
    days.filter { d -> d.sessions.any { it.status == TrainingStatus.planned } }.map { it.date.toString() }.take(count)

fun <T> groupByDate(items: List<T>, date: (T) -> String): List<Pair<String, List<T>>> = items.groupBy(date).toList()

fun isoWeek(iso: String): Int = LocalDate.parse(iso).get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)

/** "9.–15. Nov. 2026" for the week starting on `monday`. */
fun formatWeek(monday: String): String {
    val a = LocalDate.parse(monday)
    val b = a.plusDays(6)
    val (ma, mb) = MONTHS[a.monthValue - 1] to MONTHS[b.monthValue - 1]
    return when {
        a.year != b.year -> "${a.dayOfMonth}. $ma ${a.year}–${b.dayOfMonth}. $mb ${b.year}"
        ma == mb -> "${a.dayOfMonth}.–${b.dayOfMonth}. $mb ${b.year}"
        else -> "${a.dayOfMonth}. $ma–${b.dayOfMonth}. $mb ${b.year}"
    }
}

/** 2026-12-27 -> 27.12.2026 */
fun formatDate(iso: String): String = iso.split('-').reversed().joinToString(".")

fun weekdayShort(n: Int): String = DAYS[n % 7] // 1 = Monday ... 7 = Sunday

/** Last moment to give a slot back: 48 h before the session starts, as "Mi, 11. Nov., 18:00". */
fun releaseDeadline(date: String, start: String) = "${formatDay(addDays(date, -2))}, $start"

/** shortcut: DST is ignored (48 h = 2 calendar days), the API stays the authority; upgrade if a session ever starts within a DST night. */
fun canRelease(date: String, start: String, now: LocalDateTime = LocalDateTime.now(ZURICH)): Boolean =
    LocalDateTime.parse("${addDays(date, -2)}T$start").isAfter(now)

data class Folded(val open: List<String>, val next: List<String>, val later: List<String>)

/** Leiterplanung folding: days 1-7 from `now` open, days 8-14 under "Nächste Woche", the rest later. */
fun foldDates(dates: List<String>, now: String) = Folded(
    dates.filter { it < addDays(now, 7) },
    dates.filter { it >= addDays(now, 7) && it < addDays(now, 14) },
    dates.filter { it >= addDays(now, 14) },
)

fun lockMinutes(retryAfterSeconds: Int): Int = maxOf(1, Math.ceil(retryAfterSeconds / 60.0).toInt())
