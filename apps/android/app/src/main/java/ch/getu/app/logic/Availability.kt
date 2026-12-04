package ch.getu.app.logic

import ch.getu.api.models.AbsenceKind

// Port of apps/web/src/availability.ts. No answer for a date is «keine Angabe» (nothing selected).

/** Tapping an option sets it; tapping the selected one clears it (`null`, DELETE). */
fun nextAnswer(current: AbsenceKind?, picked: AbsenceKind): AbsenceKind? = picked.takeIf { it != current }

/** The range of «Zeitraum abwesend»: both dates set, `to` not before `from`, at most 366 days (inclusive; the API's limit). */
fun rangeError(from: String, to: String): String? = when {
    from.isEmpty() || to.isEmpty() -> "Wähle Von und Bis."
    to < from -> "Bis liegt vor Von."
    java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.parse(from), java.time.LocalDate.parse(to)) + 1 > 366 -> "Höchstens 366 Tage."
    else -> null
}

fun rangeMessage(days: Int, released: Int) = "Abwesend gesetzt für $days ${if (days == 1) "Tag" else "Tage"}. $released ${if (released == 1) "Training" else "Trainings"} freigegeben."

/** «heute bis 18:00» when the 48 h release deadline of a session falls on `now` (YYYY-MM-DD), else null. */
fun deadlineToday(date: String, start: String, now: String): String? = if (addDays(date, -2) == now) "heute bis $start" else null

/** True when `meId` holds a slot in a planned group session of the day (shown as «eingeteilt» in the availability list; no write). */
fun leadsOn(day: ch.getu.api.models.Day?, meId: java.util.UUID) =
    day?.sessions?.any { s -> s.status == ch.getu.api.models.TrainingStatus.planned && s.groups.any { g -> g.status == ch.getu.api.models.TrainingStatus.planned && g.slots.any { it.person?.id == meId } } } == true
