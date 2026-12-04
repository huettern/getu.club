package ch.getu.app.logic

import ch.getu.api.models.Day
import ch.getu.api.models.DisciplineCode
import ch.getu.api.models.GroupSession
import ch.getu.api.models.Session
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingStatus
import java.util.UUID

// Port of apps/web/src/planTable.ts. Dates are the plan's `Day.date` as YYYY-MM-DD strings.

/** "all", "mine" or a training id. */
typealias Filter = String

/** Two capitals for display; the API codes stay `Ba`, `Re`, ... */
fun abbr(c: DisciplineCode) = c.value.uppercase()
/** Full names of the apparatus codes, keyed by the two-capital code (web icons.tsx apparatusName). */
fun apparatusName(c: String): String? = mapOf("BO" to "Boden", "RE" to "Reck", "BA" to "Barren", "SSB" to "Schulstufenbarren", "SR" to "Schaukelringe", "SP" to "Sprung")[c.uppercase()]
const val LEGEND = "Geräte: BA Barren · RE Reck · BO Boden · SSB Schulstufenbarren · SR Schaukelringe · SP Sprung. – = kein Training, frei = Training ohne Geräteplan."

/** Range of the two-week table and its navigator: "KW 48–49 · 23. Nov.–6. Dez.". */
fun tableRange(now: String): String {
    val m = mondayOf(now)
    val end = addDays(m, 13)
    return "KW ${isoWeek(m)}–${isoWeek(end)} · ${formatDay(m).drop(4)}–${formatDay(end).drop(4)}"
}

private val Day.iso get() = date.toString()
private fun GroupSession.holds(meId: UUID) = slots.any { it.person?.id == meId }
private fun Session.planned() = status == TrainingStatus.planned

fun filterDays(days: List<Day>, f: Filter, meId: UUID): List<Day> =
    if (f == "all") days else days.map { d ->
        d.copy(sessions = d.sessions.flatMap { s ->
            if (f != "mine") listOfNotNull(s.takeIf { it.training.id.toString() == f })
            else s.groups.filter { it.holds(meId) }.let { g -> if (g.isEmpty()) emptyList() else listOf(s.copy(groups = g)) }
        })
    }

// shortcut: digit runs compare as numbers, the rest case-insensitively (web: localeCompare 'de' numeric); upgrade when names with umlauts must sort like ICU.
fun naturalCompare(a: String, b: String): Int {
    val re = Regex("\\d+|\\D+")
    val x = re.findAll(a).map { it.value }.toList()
    val y = re.findAll(b).map { it.value }.toList()
    for (i in 0 until minOf(x.size, y.size)) {
        val c = if (x[i][0].isDigit() && y[i][0].isDigit()) x[i].toBigInteger().compareTo(y[i].toBigInteger()) else x[i].compareTo(y[i], ignoreCase = true)
        if (c != 0) return c
    }
    return x.size - y.size
}

/** Column order of trainings: earliest start, then name (the plan carries no `pos`). */
private val byStart = Comparator<TableTraining> { a, b -> a.start.compareTo(b.start).let { if (it != 0) it else naturalCompare(a.name, b.name) } }

sealed interface Cell {
    data object None : Cell
    data object Cancelled : Cell
    data class Ok(val disciplines: List<DisciplineCode>) : Cell
}

data class TableGroup(val id: UUID, val name: String, val level: String)
class TableTraining(val id: UUID, var start: String, val name: String, val color: TrainingColor, var time: String, val groups: MutableList<TableGroup> = mutableListOf())
data class Row(val date: String, val notes: List<String>, val closed: String?, val cells: Map<UUID, Cell>)
data class Week(val label: String, val rows: List<Row>)
data class Table(val trainings: List<TableTraining>, val weeks: List<Week>)

/** Columns (trainings with their groups, in order of appearance) and the rows of the current and the next ISO week. */
fun buildTable(days: List<Day>, now: String): Table {
    val trainings = LinkedHashMap<UUID, TableTraining>()
    for (d in days) for (s in d.sessions) {
        val t = trainings.getOrPut(s.training.id) { TableTraining(s.training.id, s.startTime, s.training.name, s.training.color, "${s.startTime}–${s.endTime}") }
        if (s.startTime < t.start) { t.start = s.startTime; t.time = "${s.startTime}–${s.endTime}" }
        for (g in s.groups) {
            if (t.groups.none { it.id == g.group.id }) t.groups.add(TableGroup(g.group.id, g.group.name, g.group.level))
        }
    }
    fun rowOf(d: Day): Row? {
        val closed = if (d.sessions.isEmpty()) d.calendar.firstOrNull { it.noTraining }?.label else null
        if (d.sessions.isEmpty() && closed == null) return null
        val cells = HashMap<UUID, Cell>()
        for (s in d.sessions) for (g in s.groups)
            cells[g.group.id] = if (s.status == TrainingStatus.cancelled || g.status == TrainingStatus.cancelled) Cell.Cancelled else Cell.Ok(g.disciplines)
        return Row(d.iso, d.calendar.filter { !it.noTraining }.map { it.label }, closed, cells)
    }
    val monday = mondayOf(now)
    val weeks = listOf(monday, addDays(monday, 7)).map { m ->
        Week("KW ${isoWeek(m)} · ${formatWeek(m)}", days.filter { mondayOf(it.iso) == m }.mapNotNull(::rowOf))
    }
    return Table(trainings.values.sortedWith(byStart), weeks)
}

data class RotCell(val cell: Cell, val gsId: UUID?, val mine: Boolean)
data class RotWeek(val label: String, val span: Int)
data class RotDate(val date: String, val closed: String?)
data class RotGroup(val id: UUID, val name: String, val cells: List<RotCell>)
data class RotTraining(val id: UUID, val name: String, val color: TrainingColor, val time: String, val groups: List<RotGroup>)
data class Rotated(val weeks: List<RotWeek>, val dates: List<RotDate>, val trainings: List<RotTraining>)

/** Phone table: trainings → groups → one cell per date column. `onlyMine` keeps only groups where `meId` holds a slot on any of the dates. */
fun buildRotated(days: List<Day>, now: String, meId: UUID, onlyMine: Boolean = false): Rotated {
    val t = buildTable(days, now)
    val rows = t.weeks.flatMap { it.rows }
    val dates = rows.map { RotDate(it.date, it.closed) }
    val info = HashMap<String, Pair<UUID, Boolean>>() // date|groupId
    val times = HashMap<UUID, LinkedHashMap<String, String>>() // training → weekday → "18:00–20:00"
    val mineGroups = HashSet<UUID>()
    for (d in days.filter { d -> dates.any { it.date == d.iso } }) for (s in d.sessions) {
        times.getOrPut(s.training.id) { LinkedHashMap() }[formatDay(d.iso).take(2)] = "${s.startTime}–${s.endTime}"
        for (g in s.groups) {
            val mine = g.holds(meId)
            if (mine) mineGroups.add(g.group.id)
            info["${d.iso}|${g.group.id}"] = g.id to mine
        }
    }
    val colDays = dates.map { formatDay(it.date).take(2) }.toSet()
    fun timeLabel(id: UUID): String {
        val m = times[id] ?: emptyMap()
        val distinct = m.values.toSet()
        return if (distinct.size == 1 && m.size == colDays.size) distinct.first() else m.entries.joinToString(" · ") { "${it.key} ${it.value}" }
    }
    return Rotated(
        t.weeks.filter { it.rows.isNotEmpty() }.map { RotWeek("KW ${isoWeek(mondayOf(it.rows[0].date))}", it.rows.size) },
        dates,
        t.trainings.mapNotNull { x ->
            val groups = x.groups.filter { !onlyMine || it.id in mineGroups }.map { g ->
                RotGroup(g.id, g.name, rows.map { r ->
                    val i = info["${r.date}|${g.id}"]
                    RotCell(r.cells[g.id] ?: Cell.None, i?.first, i?.second ?: false)
                })
            }
            if (groups.isEmpty()) null else RotTraining(x.id, x.name, x.color, timeLabel(x.id), groups)
        },
    )
}

data class Upcoming(val day: Day, val session: Session, val group: GroupSession)

/** Your planned group sessions from `now` on, in time order. */
fun myUpcoming(days: List<Day>, now: String, meId: UUID): List<Upcoming> =
    days.filter { it.iso >= now }.sortedBy { it.iso }.flatMap { day ->
        day.sessions.sortedBy { it.startTime }.flatMap { s ->
            s.groups.filter { s.planned() && it.status == TrainingStatus.planned && it.holds(meId) }.map { Upcoming(day, s, it) }
        }
    }

/** Your next planned group session from `now` on. */
fun nextTraining(days: List<Day>, now: String, meId: UUID) = myUpcoming(days, now, meId).firstOrNull()

data class SessionGroup(val session: Session, val group: GroupSession)
data class NextDay(val day: Day, val rows: List<SessionGroup>)

/** The first date from `now` with a planned group session, with every planned group of it in time order. */
fun nextTrainingDay(days: List<Day>, now: String): NextDay? {
    for (day in days.filter { it.iso >= now }.sortedBy { it.iso }) {
        val rows = day.sessions.sortedBy { it.startTime }.flatMap { s ->
            if (s.planned()) s.groups.filter { it.status == TrainingStatus.planned }.map { SessionGroup(s, it) } else emptyList()
        }
        if (rows.isNotEmpty()) return NextDay(day, rows)
    }
    return null
}

/** Mirrors the API's `already_coaching`: an open slot, and you hold no slot in any session of that day that overlaps in time (the same session included). */
fun canTake(day: Day, s: Session, g: GroupSession, meId: UUID) =
    s.planned() && g.status == TrainingStatus.planned && g.slots.any { it.person == null } &&
        day.sessions.none { x -> x.startTime < s.endTime && x.endTime > s.startTime && x.groups.any { it.holds(meId) } }
