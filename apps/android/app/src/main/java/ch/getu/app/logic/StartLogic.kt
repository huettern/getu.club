package ch.getu.app.logic

import ch.getu.api.models.GroupSession
import ch.getu.api.models.TasksAttendanceInner
import java.util.UUID

// Port of apps/web/src/startLogic.ts.
enum class Phase { Upcoming, Running, Over }

/** Where a session stands at `nowDate` / `nowTime` (YYYY-MM-DD, HH:mm): the start is running, the end is over. */
fun phaseOf(date: String, start: String, end: String, nowDate: String, nowTime: String): Phase {
    val now = "${nowDate}T$nowTime"
    return if (now < "${date}T$start") Phase.Upcoming else if (now < "${date}T$end") Phase.Running else Phase.Over
}

/** Label of the Start's training card; «Vorbei» (over) asks for the attendance only when the club has that feature. */
fun nextLabel(phase: Phase, isToday: Boolean, attendance: Boolean) = when (phase) {
    Phase.Running -> "Läuft gerade"
    Phase.Over -> if (attendance) "Vorbei – Anwesenheit erfassen" else "Vorbei"
    Phase.Upcoming -> "Nächstes Training" + if (isToday) " · heute" else ""
}

/** Open attendances by date (API order), your groups (`mine`) first within a day; `onlyMine` keeps only your groups. */
fun groupGaps(gaps: List<TasksAttendanceInner>, onlyMine: Boolean): List<Pair<String, List<TasksAttendanceInner>>> =
    groupByDate(if (onlyMine) gaps.filter { it.mine == true } else gaps) { it.date.toString() }
        .map { (d, l) -> d to l.sortedByDescending { it.mine == true } }

/** The Leitung of a group: names (yours as «Du») and the number of open slots. */
data class CoachParts(val names: List<String>, val open: Int)

fun coachParts(g: GroupSession, meId: UUID) =
    CoachParts(g.slots.mapNotNull { x -> x.person?.let { if (it.id == meId) "Du" else it.name } }, g.slots.count { it.person == null })

/** The one name of a group on the Start: «Name – Stufe» (just the name when there is no level). */
fun startGroupLabel(name: String, level: String?) = if (level.isNullOrEmpty()) name else "$name – $level"

/** Consecutive rows of the same time slot, so the time is shown once per slot. */
fun <T> slotGroups(rows: List<T>, time: (T) -> String): List<Pair<String, List<T>>> =
    rows.fold(emptyList()) { acc, r ->
        val t = time(r)
        if (acc.lastOrNull()?.first == t) acc.dropLast(1) + (t to acc.last().second + r) else acc + (t to listOf(r))
    }

/** Mirrors the API's `too_late`: a Leitung can be released only more than 48 h before the session starts. */
fun canUndo(date: String, startTime: String, now: java.time.LocalDateTime = java.time.LocalDateTime.now(java.time.ZoneId.of("Europe/Zurich"))) =
    java.time.LocalDateTime.parse("${date}T$startTime").isAfter(now.plusHours(48))
