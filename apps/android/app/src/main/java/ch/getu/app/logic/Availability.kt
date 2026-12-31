package ch.getu.app.logic

// Port of apps/web/src/availability.ts. No answer for a date leaves nothing selected.

/** Tapping an option sets it; tapping the selected one clears it (`null`, sent as DELETE). */
fun nextAnswer(current: String?, picked: String): String? = picked.takeIf { it != current }

/** The range of «Zeitraum abwesend»: both dates set, `to` not before `from`, at most 366 days (inclusive; the API's limit). */
fun rangeError(from: String, to: String): String? = when {
    from.isEmpty() || to.isEmpty() -> "Wähle Von und Bis."
    to < from -> "Bis liegt vor Von."
    java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.parse(from), java.time.LocalDate.parse(to)) + 1 > 366 -> "Höchstens 366 Tage."
    else -> null
}

fun rangeMessage(days: Int, released: Int) = "Abwesend gesetzt für $days ${if (days == 1) "Tag" else "Tage"}. $released ${if (released == 1) "Training" else "Trainings"} freigegeben."

/** «heute bis 18:00» when the 48-hour release deadline of a session falls on `now` (YYYY-MM-DD), else null. */
fun deadlineToday(date: String, start: String, now: String): String? = if (addDays(date, -2) == now) "heute bis $start" else null

/** The answers in the order they are offered. «Da» (there), not «Anwesend» (present): that word means recorded attendance. */
val ANSWERS = listOf(AbsenceKind.P to "Da", AbsenceKind.E to "Eventuell", AbsenceKind.A to "Abwesend")

/** The groups `meId` leads on the day: a slot in a planned group session. Giving one of them up asks first. */
fun leadsOn(day: ch.getu.api.models.Day?, meId: java.util.UUID): List<String> =
    day?.sessions.orEmpty().filter { it.status == TrainingStatus.planned }
        .flatMap { s -> s.groups.filter { g -> g.status == TrainingStatus.planned && g.slots.any { it.person?.id == meId } }.map { it.group.name } }.distinct()

fun giveUpQuestion(groups: List<String>) = "Du leitest ${groups.joinToString(", ")}. ${if (groups.size == 1) "Der Platz wird frei." else "Die Plätze werden frei."}"

/** The line under a day: what you lead, else what «Abwesend» just freed. */
fun dayLine(leads: List<String>, freed: List<String>) = when {
    leads.isNotEmpty() -> "Du leitest ${leads.joinToString(", ")}"
    freed.isNotEmpty() -> "${freed.joinToString(", ")} ${if (freed.size == 1) "ist" else "sind"} wieder offen"
    else -> "Kein Einsatz"
}
