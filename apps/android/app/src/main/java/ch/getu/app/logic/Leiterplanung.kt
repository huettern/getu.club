package ch.getu.app.logic

import java.time.LocalDateTime
import java.time.ZoneId

// Port of apps/web/src/leiterplanung.ts.

/** Section label by calendar week: "Diese Woche", "Nächste Woche", else "KW 50" (KW: Kalenderwoche, calendar week; the days carry their own date). */
fun weekLabel(date: String, now: String): String {
    val week = mondayOf(date)
    val here = mondayOf(now)
    return when (week) {
        here -> "Diese Woche"
        addDays(here, 7) -> "Nächste Woche"
        else -> "KW ${isoWeek(date)}"
    }
}

/** shortcut: the device clock is read as Europe/Zurich, as `canRelease` does in `apps/web/src/dates.ts`; the API stays the authority, upgrade when a club or its coaches work outside the Europe/Zurich time zone. */
fun hasEnded(date: String, end: String, now: LocalDateTime = LocalDateTime.now(ZoneId.of("Europe/Zurich"))): Boolean =
    !LocalDateTime.parse("${date}T$end").isAfter(now)

fun conflictQuestion(group: String) = "Du leitest gleichzeitig $group – trotzdem übernehmen?"

/** Shows «Leitung nur bis 19:15» (leader only until 19:15) while the leader leaves before the session ends (`HH:MM` compares as text). */
fun untilWarning(until: String?, end: String): String? = until?.takeIf { it < end }?.let { "Leitung nur bis $it" }

/** The holder of the slot, head coaches (Hauptleitung) and club admins set or clear `until`; the API refuses everybody else. */
fun canSetUntil(holder: Boolean, roles: List<String>) =
    holder || Role.head_coach in roles || Role.club_admin in roles

/** `until` must lie strictly between the start and the end of the session (the API answers 400 otherwise). */
fun untilError(until: String, start: String, end: String): String? = if (until > start && until < end) null else "Zwischen $start und $end Uhr."

/** The time the picker opens on: the current `until`, else 15 minutes before the end. */
fun untilInitial(until: String?, end: String): String =
    until ?: java.time.LocalTime.parse(end).minusMinutes(15).toString()

/** Who else leads the group session an open slot belongs to. */
fun coLeadersLine(slots: List<ch.getu.api.models.CoachSlot>): String {
    val names = slots.mapNotNull { it.person?.name }
    return if (names.isEmpty()) "Sonst niemand eingeteilt" else "Mit ${names.joinToString(", ")}"
}

/** Open days start expanded when the range holds at most 3 days. */
fun expandAll(days: Int) = days <= 3

/** Fold state of a day or of «Spätere Termine»: the default by day count, flipped when the user toggled it. */
fun isOpen(days: Int, toggled: Boolean) = expandAll(days) != toggled
