package ch.getu.app.logic

import ch.getu.api.models.Gymnast
import ch.getu.api.models.Role
import ch.getu.api.models.Training
import java.util.UUID

// Port of apps/web/src/gymnasts.ts.
data class GroupRef(val id: UUID, val name: String, val level: String, val sub: String)

/** Active groups of all active trainings in plan order; `sub` is the training and its times. */
fun groupRefs(trainings: List<Training>, times: (Training) -> String): List<GroupRef> =
    trainings.filter { !it.archived }.flatMap { t -> t.groups.filter { !it.archived }.map { GroupRef(it.id, it.name, it.level, "${t.name} · ${times(t)}") } }

/** "Tu 1 · Rookies – K1" */
fun groupLabel(name: String, level: String) = if (level.isNotEmpty()) "$name · $level" else name

/** "Leitung · Login" when the person has more than the gymnast role. */
fun also(g: Gymnast) = if (g.roles.any { it != Role.gymnast }) "Leitung · Login" else ""

fun movedText(name: String, group: String) = "$name nach $group verschoben"

/** Archived ones only when asked; `groupId` null means all groups. */
fun visible(list: List<Gymnast>, groupId: UUID?, archived: Boolean) =
    list.filter { (archived || !it.archived) && (groupId == null || it.groupId == groupId) }

/** Remembered filter if it still exists, else all groups. */
fun initialFilter(saved: String?, groupIds: List<String>) = if (saved != null && saved in groupIds) saved else "all"

/** Label of the generate button: how many dates it writes. */
fun generateLabel(n: Int) = if (n == 1) "1 Termin erzeugen" else "$n Termine erzeugen"
