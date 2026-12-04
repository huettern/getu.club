package ch.getu.app.logic

import ch.getu.api.models.Training

// Port of apps/web/src/rules.ts.
/** "Mo, Fr 18:00–20:00" */
fun trainingTimes(t: Training): String =
    t.times.sortedBy { it.weekday }.groupBy({ "${it.startTime}–${it.endTime}" }, { it.weekday })
        .map { (k, days) -> "${days.joinToString(", ") { weekdayShort(it) }} $k" }.joinToString(" / ").ifEmpty { "Keine Trainingszeiten" }

/** "Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen" for the collapsed training row. */
fun trainingSummary(t: Training): String {
    val n = t.groups.count { !it.archived }
    return listOf(trainingTimes(t), t.times.map { it.hall.name }.distinct().joinToString(", "), if (n == 1) "1 Gruppe" else "$n Gruppen").filter { it.isNotEmpty() }.joinToString(" · ")
}
