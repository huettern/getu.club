package ch.getu.app.logic

import ch.getu.api.models.TasksAttendanceInner
import ch.getu.api.models.CalendarEntry
import java.time.LocalDate
import ch.getu.api.models.AttendanceDayGroupsInner
import ch.getu.api.models.AttendanceDayGroupsInnerMembersInner
import ch.getu.api.models.AttendanceDayLogInner
import ch.getu.api.models.AttendanceCalendarDaysInner
import ch.getu.api.models.AttendanceDay
import ch.getu.api.models.SaveAttendanceRequest
import ch.getu.api.models.SaveAttendanceRequestGroupsInner
import ch.getu.api.models.SaveAttendanceRequestGroupsInnerLeaderFunctionsInner
import ch.getu.app.crypto.Field
import ch.getu.app.crypto.Fields
import java.util.UUID

// Port of apps/web/src/attendance.ts.
data class GroupDiff(val groupId: UUID, val added: List<UUID>, val removed: List<UUID>, val leaders: List<UUID>? = null, val empty: Boolean = false, val skipped: Boolean = false, val sessionId: UUID? = null)

/** Tätigkeit (activity kind) with the line each option carries in the list. */
val ATTENDANCE_KINDS = listOf(
    AttendanceKind.Training to "Dauer je Gruppe aus dem Trainingsplan",
    AttendanceKind.Wettkampf to "Dauer wählen (optional), Fahrten erfassen",
    AttendanceKind.Trainingstag to "240 oder 300 Minuten",
    AttendanceKind.Lagertag to "Ganzer Tag, ohne Dauer",
)
val TRAININGSTAG_MIN = listOf(240, 300)
val WETTKAMPF_MIN = listOf(60, 75, 90, 120, 150, 180, 210, 240, 270, 300) // Minutes from the BASPO (Federal Office of Sport) list.

/** The duration a Tätigkeit kind may carry: kept when allowed. A Trainingstag (training day) needs one (240 by default); Training and Lagertag (camp day) have none. */
fun durationFor(kind: String, current: Int?): Int? = when (kind) {
    AttendanceKind.Trainingstag -> if (current != null && current in TRAININGSTAG_MIN) current else 240
    AttendanceKind.Wettkampf -> if (current != null && current in WETTKAMPF_MIN) current else null
    else -> null
}

/** «240 Min. · 4 Std.» (minutes, hours), «90 Min. · 1,5 Std.» */
fun durationLabel(m: Int) = "$m Min. · ${(m / 60.0).toString().removeSuffix(".0").replace('.', ',')} Std."

private fun sameIds(a: List<UUID>, b: List<UUID>) = a.size == b.size && a.all { it in b }

/** Key of a card: its group, and its session unless it holds the group's rows of the day. The sets and maps of the screen are keyed by it. */
fun entryKey(g: AttendanceDayGroupsInner) = if (g.sessionId != null) "${g.group.id}:${g.sessionId}" else g.group.id.toString()

/** Key of a person on a card, so the same person on two cards of one group is marked per card. */
fun presentKey(g: AttendanceDayGroupsInner, id: UUID) = "${entryKey(g)}|$id"

/**
 * For each card (a group session, or a group's rows of the day): the members toggled against what the server returned, and its Leitung (`leaders`: the ids now shown, keyed by `entryKey`). Cards without a change are left out; a `readOnly` card is never sent.
 * A `moved` member cannot be changed. A card's Leitung is sent only once it is in `leaders`, after an edit or a confirmation of the plan's list: the plan's pre-fill is never sent implicitly.
 */
fun attendanceDiff(loaded: List<AttendanceDayGroupsInner>, present: Set<String>, empties: Set<String> = emptySet(), leaders: Map<String, List<UUID>> = emptyMap(), skips: Set<String> = emptySet()): List<GroupDiff> =
    loaded.mapNotNull { g ->
        if (g.readOnly == true) return@mapNotNull null
        val key = entryKey(g)
        val on = { id: UUID -> presentKey(g, id) in present }
        val ms = g.members.filter { it.moved != true }
        val added = ms.filter { !it.present && on(it.id) }.map { it.id }
        val removed = ms.filter { it.present && !on(it.id) }.map { it.id }
        // Same rule as `apps/web/src/attendance.ts`: «Kein Training / niemand da» (no training, nobody there) counts only while nobody of the card is marked present, and is not sent again once saved.
        val empty = key in empties && !g.empty && g.members.none { on(it.id) }
        val skipped = key in skips && g.skipped != true && g.members.none { on(it.id) }
        val now = leaders[key] ?: g.leaders.map { it.id }
        val edited = !sameIds(now, g.leaders.map { it.id })
        val send = key in leaders && (edited || g.leadersPrefilled)
        if (added.isEmpty() && removed.isEmpty() && !empty && !skipped && !send) null
        else GroupDiff(g.group.id, added, removed, now.takeIf { send }, empty, skipped, g.sessionId)
    }

fun presentIds(groups: List<AttendanceDayGroupsInner>): Set<String> = groups.flatMap { g -> g.members.filter { it.present }.map { presentKey(g, it.id) } }.toSet()

/** The presence marks of a day loaded again (`fresh`), with what was toggled here (`local` against `loaded`) applied on top. */
fun reapply(fresh: Set<String>, loaded: Set<String>, local: Set<String>): Set<String> = fresh + (local - loaded) - (loaded - local)

/** The line under «Leitung» of a group, from what the server returned. Only «Leitung offen» is a problem; the plan's Leitung is a neutral pre-fill. */
fun leaderStatus(g: AttendanceDayGroupsInner): String = when {
    g.openSlots > 0 -> if (g.openSlots == 1) "Leitung offen" else "${g.openSlots} Leitungen offen"
    !g.leadersPrefilled && g.leaders.isNotEmpty() -> "Gespeichert"
    g.leadersPrefilled -> "Aus Plan"
    else -> ""
}

data class FahrtRow(val id: UUID, val name: String, val groups: String)

/** Everybody who leads a group today, once, with the groups: the rows of the Fahrten (paid trips) card, sorted by name. */
fun fahrtRows(groups: List<AttendanceDayGroupsInner>, leaders: Map<String, List<UUID>>, names: Map<UUID, String>): List<FahrtRow> {
    val by = LinkedHashMap<UUID, List<String>>()
    for (g in groups) for (id in leaders[entryKey(g)] ?: g.leaders.map { it.id }) by[id] = (by[id] ?: emptyList()) + g.group.name
    return by.map { (id, gs) -> FahrtRow(id, names[id].orEmpty(), gs.joinToString(", ")) }.sortedWith { a, b -> java.text.Collator.getInstance(java.util.Locale.GERMAN).compare(a.name, b.name) }
}

/** A planned group nobody has recorded yet (and not edited here): the card is highlighted. Days without a plan highlight nothing. */
fun needsRecording(g: AttendanceDayGroupsInner, changed: Boolean) = g.startTime != null && g.recordedBy == null && !changed

enum class DayState { None, Planned, Open, Tracked }

/** Calendar cell of a date: nothing, still to come, a training with a group not recorded yet, or everything recorded. */
fun dayState(d: AttendanceCalendarDaysInner?, date: String, today: String) = when {
    d == null -> DayState.None
    date > today -> DayState.Planned
    d.open > 0 -> DayState.Open
    else -> DayState.Tracked
}

/** The calendar day as «Nur meine Gruppen» sees it: `open` is `openMine`, `planned` is `plannedMine` (an older server without them: all); none of my groups: no day. */
fun dayFor(d: AttendanceCalendarDaysInner?, mine: Boolean) =
    if (mine && d != null) d.takeIf { it.plannedMine != 0 }?.copy(open = d.openMine ?: d.open, planned = d.plannedMine ?: d.planned) else d

/** «7 offen»: groups still open that day. */
fun openLabel(d: AttendanceCalendarDaysInner?) = if (d != null && d.open > 0) "${d.open} offen" else ""

/** The day the page opens on: today when it has a training, else the latest day up to today with a group still open, else today. */
fun defaultDate(days: List<AttendanceCalendarDaysInner>, today: String) =
    if (days.any { it.date.toString() == today && it.planned > 0 }) today
    else days.filter { it.date.toString() < today && it.open > 0 }.maxOfOrNull { it.date.toString() } ?: today

/** The training day (up to `max`) closest to `date`, for the jump link on a day without training; a tie goes to the earlier day. */
fun nearestTraining(days: List<AttendanceCalendarDaysInner>, date: String, max: String): String? {
    val at = java.time.LocalDate.parse(date).toEpochDay()
    return days.filter { it.date.toString() != date && it.date.toString() <= max && it.planned > 0 }
        .sortedWith(compareBy({ kotlin.math.abs(it.date.toEpochDay() - at) }, { it.date }))
        .firstOrNull()?.date?.toString()
}

/** The days of a month 'YYYY-MM' as ISO dates, with `null` for the blanks before the 1st (weeks start on Monday). */
fun monthGrid(month: String): List<String?> {
    val first = java.time.LocalDate.parse("$month-01")
    return List(first.dayOfWeek.value - 1) { null } + (1..first.lengthOfMonth()).map { "$month-${it.toString().padStart(2, '0')}" }
}

fun addMonths(month: String, n: Int) = java.time.YearMonth.parse(month).plusMonths(n.toLong()).toString()

private val ATT_MONTH_NAMES = listOf("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember")
fun monthLabel(month: String) = "${ATT_MONTH_NAMES[month.drop(5).toInt() - 1]} ${month.take(4)}"

/** Something unsaved: any group change, the day's Tätigkeit or the Fahrten. */
fun hasEdits(diff: List<GroupDiff>, dayChanged: Boolean, driversChanged: Boolean) = dayChanged || driversChanged || diff.isNotEmpty()

/** What the unsaved-changes dialog will write: «Ti 4: 1 anwesend · Leitung bei 1 Gruppe». One group is named; several are summed. */
fun saveSummary(groups: List<AttendanceDayGroupsInner>, diff: List<GroupDiff>, dayChanged: Boolean, driversChanged: Boolean): String {
    val lead = diff.count { it.leaders != null }
    val added = diff.sumOf { it.added.size }
    val removed = diff.sumOf { it.removed.size }
    val empty = diff.count { it.empty }
    val skipped = diff.count { it.skipped }
    val parts = listOfNotNull(
        "$added anwesend".takeIf { added > 0 }, "$removed abwesend".takeIf { removed > 0 }, "Kein Training".takeIf { empty > 0 }, "Nicht erfasst".takeIf { skipped > 0 },
        "Leitung bei $lead ${if (lead == 1) "Gruppe" else "Gruppen"}".takeIf { lead > 0 },
        "Tätigkeit".takeIf { dayChanged }, "Fahrten".takeIf { driversChanged },
    )
    val who = if (diff.size == 1) groups.first { it.group.id == diff[0].groupId && it.sessionId == diff[0].sessionId }.group.name + ": " else ""
    return if (parts.isEmpty()) "Keine Änderungen" else who + parts.joinToString(" · ")
}

enum class GroupTone { Changed, Done, Empty, Skipped, Need, None }

/** One group's status line: `text` is empty when `action` (the «Kein Training / niemand da» link) shows instead, never both. */
data class GroupStatus(val tone: GroupTone, val text: String, val action: Boolean)

/**
 * With names: «✓ Erfasst: N von M da» (or the unsaved count). Nobody there: the saved «Kein Training / niemand da» or «Nicht erfasst», or the actions that mark them.
 * The server never keeps a group recorded with nobody and not marked empty (it returns to not recorded), so the action always covers that case.
 */
fun groupStatus(recorded: Boolean, empty: Boolean, there: Int, total: Int, changed: Boolean, need: Boolean, skipped: Boolean = false): GroupStatus = when {
    there > 0 && changed -> GroupStatus(GroupTone.Changed, "$there von $total da · noch nicht gespeichert", false)
    there > 0 && recorded -> GroupStatus(GroupTone.Done, "✓ Erfasst: $there von $total da", false)
    there > 0 -> GroupStatus(GroupTone.None, "$there von $total da", false)
    recorded && empty -> GroupStatus(GroupTone.Empty, "Kein Training / niemand da", false)
    recorded && skipped -> GroupStatus(GroupTone.Skipped, "Nicht erfasst: Training fand statt", false)
    else -> GroupStatus(if (need) GroupTone.Need else GroupTone.None, "", true)
}

/** «vor 6 Std.» from the age in milliseconds. */
fun relTime(ms: Long): String {
    val m = ms / 60_000
    return when { m < 1 -> "gerade eben"; m < 60 -> "vor $m Min."; m < 1440 -> "vor ${m / 60} Std."; else -> "vor ${m / 1440} Tg." }
}

/**
 * A log entry in plain language (table in docs/adr/0012-server-written-text.md); `name` resolves a person id.
 * `entryKind` «drivers» is an entry of the Fahrt (ride) list, «group» one on the attendance, the Leitung or «Kein Training» of `group`.
 */
fun logSentence(e: AttendanceDayLogInner, name: (UUID) -> String): String {
    fun names(ids: List<UUID>) = ids.map(name).sortedWith { a, b -> byName(a, b) }.joinToString(", ")
    if (e.entryKind == "drivers") return e.driverIds?.takeIf { it.isNotEmpty() }?.let { "Fahrt: ${names(it)}" } ?: "Fahrt: keine Fahrt erfasst"
    val who = name(e.by.id) + e.actingPersonId?.let { " als ${name(it)}" }.orEmpty()
    val group = e.group?.name ?: "gelöschte Gruppe"
    val out = listOfNotNull(
        e.present?.takeIf { it > 0 }?.let { "$who hat $group erfasst: $it anwesend" },
        "$who hat die Erfassung von $group aufgehoben".takeIf { e.present == 0 && e.empty != true && e.skipped != true },
        "$who hat $group als «Kein Training» erfasst".takeIf { e.empty == true },
        "$who hat $group als «Nicht erfasst» markiert".takeIf { e.skipped == true },
        e.leaderIds?.let { if (it.isEmpty()) "$who hat die Leitung von $group entfernt" else "$who hat die Leitung von $group auf ${names(it)} gesetzt" },
    )
    return if (out.isEmpty()) "$who hat $group gespeichert" else out.joinToString("; ")
}

/** Example label: "Tu 1 · K1" (name, then level). */
fun groupLabel(name: String, level: String) = if (level.isNotEmpty()) "$name · $level" else name


private fun minutes(t: String?) = t?.let { it.substring(0, 2).toInt() * 60 + it.substring(3, 5).toInt() }

/** The move rule (ADR 0015 and the contract: sessions overlap in time, touching does not; a session and the rows of the day overlap). The text is silent on two day-row cards; ADR 0015 decision 1: two day-row cards do not overlap each other. */
private fun overlap(a: AttendanceDayGroupsInner, b: AttendanceDayGroupsInner): Boolean {
    val (sa, ea, sb, eb) = listOf(minutes(a.startTime), minutes(a.endTime), minutes(b.startTime), minutes(b.endTime))
    return if (sa == null || sb == null) (sa == null) != (sb == null) else ea != null && eb != null && sa < eb && sb < ea
}

/** An entry whose list a save changes, with everyone present in it after the save. */
class EntryList(val entry: AttendanceDayGroupsInner, val ids: List<UUID>)

/**
 * The entries whose list a save changes (ADR 0020 decision 6), the move rule applied to the entries of the day (a person added to one
 * entry leaves every entry that overlaps it, `readOnly` entries take no part), and every entry newly marked «Kein Training» or «nicht erfasst» (an empty list).
 */
fun listsAfter(loaded: List<AttendanceDayGroupsInner>, present: Set<String>, diff: List<GroupDiff>): List<EntryList> {
    val live = loaded.filter { it.readOnly != true }
    fun diffOf(g: AttendanceDayGroupsInner) = diff.find { it.groupId == g.group.id && it.sessionId == g.sessionId }
    return live.mapNotNull { g ->
        val d = diffOf(g)
        val movedOut = live.filter { it !== g && overlap(it, g) }.flatMap { diffOf(it)?.added.orEmpty() }.toSet() - d?.added.orEmpty().toSet()
        val ids = g.members.map { it.id }.filter { presentKey(g, it) in present && it !in movedOut }
        val marked = d?.empty == true || d?.skipped == true
        val changed = ids.toSet() != g.members.filter { it.present }.map { it.id }.toSet()
        if (changed || marked) EntryList(g, ids) else null
    }
}

/**
 * The `groups` of a save: the plain deltas as before, and where [seal] gives a ciphertext (null: no key yet) the present list, its row and count, and the
 * Leitung functions sealed. A new or prefilled leader's function is the one of the course function in the day, else [functionOf] (the coach's own).
 * An entry that ends up not recorded (nobody left, not marked) has no list: it goes with `presentCount` 0, with or without a key.
 */
fun saveGroups(loaded: List<AttendanceDayGroupsInner>, present: Set<String>, diff: List<GroupDiff>, functionOf: (UUID) -> String?, seal: (Field, UUID, String) -> String?): List<SaveAttendanceRequestGroupsInner> {
    fun key(groupId: UUID, sessionId: UUID?) = if (sessionId != null) "$groupId:$sessionId" else groupId.toString()
    val lists = listsAfter(loaded, present, diff).associateBy { entryKey(it.entry) }
    val byKey = diff.associateBy { key(it.groupId, it.sessionId) }
    return (byKey.keys + lists.keys).mapNotNull { k ->
        val d = byKey[k]
        val l = lists[k]
        val g = (l?.entry ?: loaded.first { entryKey(it) == k })
        val row = g.rowId ?: UUID.randomUUID()
        val cleared = l != null && l.ids.isEmpty() && d?.empty != true && d?.skipped != true
        val ct = l?.takeIf { !cleared }?.let { seal(Fields.PRESENT, row, Fields.idList(it.ids)) }
        val listed = cleared || ct != null
        if (d == null && !listed) return@mapNotNull null
        val fns = d?.leaders?.mapNotNull { p ->
            val kept = g.leaders.find { it.id == p }
            val lrow = kept?.rowId ?: UUID.randomUUID()
            val f = (kept?.takeIf { it.rowId != null }?.function ?: g.courseFunctions?.find { it.personId == p }?.function ?: functionOf(p)).orEmpty()
            if (f.isEmpty()) null else seal(Fields.LEADER_FUNCTION, lrow, f)?.let { SaveAttendanceRequestGroupsInnerLeaderFunctionsInner(p, lrow, it) }
        }
        SaveAttendanceRequestGroupsInner(
            groupId = g.group.id, sessionId = g.sessionId, added = d?.added.orEmpty(), removed = d?.removed.orEmpty(), leaders = d?.leaders,
            empty = if (d?.empty == true) true else null, skipped = if (d?.skipped == true) true else null,
            rowId = row.takeIf { listed }, presentCt = ct, presentCount = l?.ids?.size.takeIf { listed }, recordedAt = g.recordedAt.takeIf { listed },
            leaderFunctions = fns?.takeIf { it.isNotEmpty() },
        )
    }
}

/**
 * The body of a save. Kind, duration and drivers go out only when they differ from the day as `loaded`, so an old screen keeps what others saved.
 * Kind and duration go together: a missing `durationMin` beside a `kind` means none.
 */
fun saveRequest(loaded: AttendanceDay, kind: String, duration: Int?, driving: List<UUID>, groups: List<SaveAttendanceRequestGroupsInner>): SaveAttendanceRequest {
    val day = kind != loaded.kind || duration != loaded.durationMin
    // Only a Wettkampf has drivers: leaving it clears the saved ones with an empty list.
    val drivers = if (kind == AttendanceKind.Wettkampf) driving else emptyList()
    return SaveAttendanceRequest(
        groups = groups, kind = kind.takeIf { day }, durationMin = duration.takeIf { day },
        drivers = drivers.takeIf { it.toSet() != loaded.drivers.map { d -> d.id }.toSet() },
    )
}


/** «Alle» leaves out whoever is announced as absent (ADR 0029); it is «Keine» once everybody else is there. The ids are those the button sets. */
fun allButton(members: List<AttendanceDayGroupsInnerMembersInner>, present: (UUID) -> Boolean): Pair<Boolean, List<UUID>> {
    val here = members.filter { it.moved != true }
    val expected = here.filter { it.absence != AbsenceKind.A }
    val all = if (expected.isEmpty()) here.any { present(it.id) } else expected.all { present(it.id) }
    return all to (if (all) here else expected).map { it.id }
}

/** The word on a name tile for a planned absence. */
fun absenceWord(kind: String?) = when (kind) { AbsenceKind.A -> "abgemeldet"; AbsenceKind.E -> "eventuell"; else -> null }

/** «1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.», or "" without planned absences. */
fun absenceNote(members: List<AttendanceDayGroupsInnerMembersInner>): String {
    fun count(k: String) = members.count { it.moved != true && it.absence == k }
    val parts = listOf(AbsenceKind.A, AbsenceKind.E).mapNotNull { k -> count(k).takeIf { it > 0 }?.let { "$it ${absenceWord(k)}" } }
    if (parts.isEmpty()) return ""
    return parts.joinToString(", ") + "." + if (count(AbsenceKind.A) > 0) " «Alle» lässt Abgemeldete aus." else ""
}

/**
 * «Kein Training» on an open line: each of the line's gaps as empty, judged on the freshly read day.
 * Null when one of them is gone or recorded meanwhile: nothing must be written then.
 */
fun noTrainingDiff(loaded: List<AttendanceDayGroupsInner>, gaps: List<TasksAttendanceInner>): List<GroupDiff>? = gaps.map { t ->
    val g = loaded.find { it.group.id == t.group.id && it.sessionId == t.sessionId }
    if (g == null || g.readOnly == true || g.recordedAt != null || g.members.any { it.present }) return null
    GroupDiff(g.group.id, emptyList(), emptyList(), empty = true, sessionId = g.sessionId)
}

/** «Rückgängig»: the entries just sent as not recorded again, with the row and time the save answered. */
fun undoEntries(sent: List<SaveAttendanceRequestGroupsInner>, answer: List<AttendanceDayGroupsInner>) = sent.map { e ->
    val g = answer.first { it.group.id == e.groupId && it.sessionId == e.sessionId }
    SaveAttendanceRequestGroupsInner(groupId = e.groupId, sessionId = e.sessionId, added = emptyList(), removed = emptyList(), rowId = g.rowId, presentCount = 0, recordedAt = g.recordedAt)
}

/** The «Kein Training» entry that covers the day and every listed group; an entry limited to a facility cannot be matched, the list does not name it. Mirrors `closedEntry` of apps/web/src/attendance.ts. */
fun closedEntry(entries: List<CalendarEntry>, date: LocalDate, items: List<TasksAttendanceInner>) = entries.find { c ->
    c.noTraining && date >= c.from && date <= c.to && c.facilityId == null &&
        items.all { (c.trainingId == null || c.trainingId == it.training.id) && (c.groupIds.isNullOrEmpty() || it.group.id in c.groupIds.orEmpty()) }
}

/** Under the groups of an open line: the holiday, else how many other entries are recorded. */
fun openNote(closed: CalendarEntry?, others: Int) = when {
    closed != null -> if (closed.label.endsWith("ferien", ignoreCase = true)) "Liegt in den ${closed.label}" else closed.label
    others <= 0 -> null
    others == 1 -> "1 andere Gruppe ist erfasst"
    else -> "$others andere Gruppen sind erfasst"
}
