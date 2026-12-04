package ch.getu.app.logic

import java.time.LocalDate

// Texts and checks for Admin › J+S (season, courses, people in a course, NDS export); same cases as apps/web/src/jsCourse.test.ts.

data class SeasonRange(val start: String, val end: String, val label: String)

private val SHORT_MONTHS = listOf("Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez.")
private fun dayMonth(iso: String) = LocalDate.parse(iso).let { "${it.dayOfMonth}. ${SHORT_MONTHS[it.monthValue - 1]}" }

/** "1. Aug. 2026" */
fun formatLong(iso: String) = "${dayMonth(iso)} ${iso.take(4)}"

/** First and last day of the season that contains [on], and its label: "2026/27", or "2026" when it is a calendar year. */
fun seasonRange(startMonth: Int, startDay: Int, on: String): SeasonRange {
    val y = on.take(4).toInt()
    fun first(year: Int) = "%04d-%02d-%02d".format(year, startMonth, startDay)
    val startYear = if (on >= first(y)) y else y - 1
    val end = addDays(first(startYear + 1), -1)
    val endYear = end.take(4).toInt()
    return SeasonRange(first(startYear), end, if (endYear == startYear) "$startYear" else "$startYear/${(endYear % 100).toString().padStart(2, '0')}")
}

/** The line under the season card. */
fun seasonText(startMonth: Int, startDay: Int, on: String): String {
    val r = seasonRange(startMonth, startDay, on)
    return "Endet am Tag davor: ${dayMonth(r.end)}. Aktuelle Saison ${r.label} · ${formatLong(r.start)} – ${formatLong(r.end)}."
}

/** The new course form starts with the current season: from to to. */
fun newCourseDefaults(startMonth: Int, startDay: Int, on: String) = seasonRange(startMonth, startDay, on).let { it.start to it.end }

private fun plural(n: Int, one: String, many: String) = "$n ${if (n == 1) one else many}"

/** «34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen» */
fun countsLine(days: Int, groups: Int, gymnasts: Int, leaders: Int) =
    listOf(plural(days, "Tag", "Tage"), plural(groups, "Gruppe", "Gruppen"), plural(gymnasts, "Turner:in", "Turner:innen"), plural(leaders, "Leitung", "Leitungen")).joinToString(" · ")

/** The kinds of the preview that occurred, as count to label. */
fun kindTiles(trainings: Int, competitions: Int, trainingDays: Int, camps: Int) =
    listOf(trainings to "Trainings", competitions to "Wettkämpfe", trainingDays to "Trainingstage", camps to (if (camps == 1) "Lagertag" else "Lagertage")).filter { it.first > 0 }

/** "Mi, 18. Nov. 2026", "Di, 3. Nov. und Fr, 6. Nov. 2026": the year once at the end, or on every date when they differ. */
fun dateList(dates: List<String>): String {
    val years = dates.map { it.take(4) }.toSet()
    val list = if (years.size == 1) dates.map(::formatDay) else dates.map { "${formatDay(it)} ${it.take(4)}" }
    val text = if (list.size > 1) "${list.dropLast(1).joinToString(", ")} und ${list.last()}" else list.firstOrNull().orEmpty()
    return if (years.size == 1) "$text ${years.first()}" else text
}

/** One warning of the export preview; [kind] is `no_number`, `no_leader` or `not_recorded`. */
fun jsWarningText(kind: String, dates: List<String>, groupName: String?, names: List<String>) = when (kind) {
    "no_number" -> "${names.joinToString(", ")}: keine J+S-Nummer, werden weggelassen."
    "no_leader" -> "${dateList(dates)} · $groupName: keine Leitung erfasst."
    else -> "${dateList(dates)} · $groupName: Training laut Plan, keine Anwesenheit erfasst."
}

/** The date a warning opens in the attendance, null for a missing number (fixed in the people list above). */
fun warningDate(kind: String, dates: List<String>): String? = if (kind == "no_number") null else dates.firstOrNull()

fun courseStatus(missing: Int) = if (missing > 0) "$missing fehlen" else "Vollständig"

/** «41 Personen · 5 Nummern fehlen» */
fun peopleHead(people: Int, missing: Int) =
    "${plural(people, "Person", "Personen")} · " + when (missing) { 0 -> "alle Nummern vorhanden"; 1 -> "1 Nummer fehlt"; else -> "$missing Nummern fehlen" }

/** `gymnast`, `leiter` or `hilfsleiter` as the course table says it. */
fun roleInCourse(v: String) = when (v) { "leiter" -> "Leitung"; "hilfsleiter" -> "Hilfsleitung"; else -> "Turner:in" }

/** "" when the text can be saved as a J+S number (empty clears it). */
fun numberError(v: String) = if (v.isBlank() || Regex("\\d{4,10}").matches(v.trim())) "" else "4 bis 10 Ziffern."

/** Default period of an export: the course start to its end, or today when the course is still running. */
fun exportBounds(courseFrom: String, courseTo: String, today: String) = courseFrom to (if (courseTo < today) courseTo else today)

/** "" when the period can be exported (inside the course, not in the future, at most 365 days). */
fun exportRangeError(courseFrom: String, courseTo: String, from: String, to: String, today: String) = when {
    from.isEmpty() || to.isEmpty() -> "Wähle Start- und Enddatum."
    from > to -> "Das Startdatum liegt nach dem Enddatum."
    from < courseFrom || to > courseTo -> "Der Zeitraum liegt ausserhalb des Kurses."
    to > today -> "Das Enddatum liegt in der Zukunft."
    addDays(from, 365) < to -> "Der Zeitraum ist länger als ein Jahr."
    else -> ""
}

/** The course's people, optionally only those without a number (rows just filled stay while [keep] holds their id). */
fun <T> shownPeople(people: List<T>, onlyGaps: Boolean, keep: Set<String>, id: (T) -> String, number: (T) -> String?) =
    if (onlyGaps) people.filter { number(it).isNullOrEmpty() || id(it) in keep } else people
