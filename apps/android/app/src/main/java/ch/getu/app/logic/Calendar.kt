package ch.getu.app.logic

import ch.getu.api.models.CalendarEntry
import ch.getu.api.models.CalendarKind
import java.util.UUID

// Port of apps/web/src/calendar.ts.
val CALENDAR_KINDS = listOf(
    CalendarKind.school_holidays to "Schulferien", CalendarKind.public_holiday to "Feiertag", CalendarKind.hall_closed to "Halle gesperrt",
    CalendarKind.competition to "Wettkampf", CalendarKind.event to "Anlass",
)

/** Holidays default to «Kein Training» (the trainings are skipped when generating); the rest keeps its effect. */
fun defaultNoTraining(k: CalendarKind) = k == CalendarKind.school_holidays || k == CalendarKind.public_holiday

enum class Period { upcoming, past, all }

/** "Gilt für" value: `all`, `t:<trainingId>` or `h:<hallId>`. */
fun scopeValue(trainingId: UUID?, hallId: UUID?) = if (trainingId != null) "t:$trainingId" else if (hallId != null) "h:$hallId" else "all"

/** Inverse of scopeValue as (trainingId, hallId); both are always given so switching scope clears the other. */
fun scopeBody(v: String): Pair<UUID?, UUID?> = (if (v.startsWith("t:")) UUID.fromString(v.drop(2)) else null) to (if (v.startsWith("h:")) UUID.fromString(v.drop(2)) else null)

fun filterEntries(list: List<CalendarEntry>, period: Period, kind: CalendarKind?, today: String) =
    list.filter { e ->
        val to = e.to.toString()
        (period == Period.all || (if (period == Period.past) to < today else to >= today)) && (kind == null || e.kind == kind)
    }
