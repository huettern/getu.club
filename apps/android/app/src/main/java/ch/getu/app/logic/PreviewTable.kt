package ch.getu.app.logic

import ch.getu.api.models.DisciplineCode
import ch.getu.api.models.PlanItemGroupsInner.Action
import ch.getu.api.models.PlanPreview
import ch.getu.api.models.TrainingColor

// Port of apps/web/src/previewTable.ts.
data class PCell(val action: Action, val now: List<DisciplineCode>, val before: List<DisciplineCode>?)
data class PRow(val date: String, val cells: Map<String, PCell>, val labels: List<String>, val closed: Boolean)
data class PGroup(val key: String, val name: String)
class PCol(val name: String, val color: TrainingColor, var time: String, var start: String, val groups: MutableList<PGroup> = mutableListOf())
data class PreviewTable(val columns: List<PCol>, val rows: List<PRow>)

val STATUS = mapOf(
    Action.create to "+ Neu", Action.update to "≠ Wird überschrieben", Action.unchanged to "= Bleibt", Action.kept to "Von Hand geändert, bleibt", Action.remove to "− Entfällt",
)

/** Columns in the order of the plan table and one row per date of the range. Cells are keyed `training|group`. */
fun buildPreview(p: PlanPreview, from: String, to: String): PreviewTable {
    val cols = LinkedHashMap<String, PCol>()
    val cells = HashMap<String, MutableMap<String, PCell>>()
    for (it in p.items) {
        val c = cols.getOrPut(it.training) { PCol(it.training, it.color, "${it.startTime}–${it.endTime}", it.startTime) }
        if (it.startTime < c.start) { c.start = it.startTime; c.time = "${it.startTime}–${it.endTime}" }
        val day = cells.getOrPut(it.date.toString()) { LinkedHashMap() }
        for (g in it.groups) {
            val key = "${it.training}|${g.group}"
            if (c.groups.none { x -> x.key == key }) c.groups.add(PGroup(key, g.group))
            // shortcut: two sessions of one training on one date show only the last, upgrade if the club trains twice a day
            day[key] = PCell(g.action, g.disciplines, g.before?.disciplines)
        }
    }
    val rows = ArrayList<PRow>()
    var d = from
    while (d <= to) {
        val skipped = p.skipped.filter { it.date.toString() == d }
        val own = cells[d].orEmpty()
        if (own.isNotEmpty() || skipped.isNotEmpty()) rows.add(PRow(d, own, skipped.map { it.label }, own.isEmpty() && skipped.any { it.training == null }))
        d = addDays(d, 1)
    }
    return PreviewTable(cols.values.sortedWith { a, b -> a.start.compareTo(b.start).let { c -> if (c != 0) c else naturalCompare(a.name, b.name) } }, rows)
}

data class Sub(val text: DisciplineCode?, val old: DisciplineCode? = null)

/** Discipline sub-cells of one group cell; on `update` a changed one carries the old discipline, `remove` shows only old ones. */
fun subCells(c: PCell): List<Sub> {
    if (c.action == Action.remove) return (c.before ?: c.now).map { Sub(null, it) }
    val before = c.before
    if (c.action != Action.update || before == null) return c.now.map { Sub(it) }
    return List(maxOf(c.now.size, before.size)) { i -> Sub(c.now.getOrNull(i), before.getOrNull(i).takeIf { it != c.now.getOrNull(i) }) }
}
