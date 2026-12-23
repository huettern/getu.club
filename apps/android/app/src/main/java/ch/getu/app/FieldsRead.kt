package ch.getu.app

import ch.getu.api.models.AttendanceDay
import ch.getu.api.models.Day
import ch.getu.api.models.ElementDetail
import ch.getu.api.models.ElementList
import ch.getu.api.models.ElementListInputItemsInner
import ch.getu.api.models.ElementListSummary
import ch.getu.api.models.PersonRef
import ch.getu.app.crypto.Fields
import ch.getu.app.crypto.KeyFlow
import ch.getu.app.crypto.UNREADABLE
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.LocalDate
import java.util.UUID

// Sealed fields of the daily tasks (ADR 0020 pull request 9): opened where a screen loads them, sealed where it saves them.
// Until the contract release a response carries the plaintext beside the envelope; a value shows the opened envelope, else the plaintext, and a failed open shows as an error.

/** The plan with the names the owning lists seal opened: copies in the plan carry no envelope (core «Sealed fields»). A list that fails to load leaves the plaintext copies. */
suspend fun planDays(api: Api, keys: KeyFlow, from: LocalDate, to: LocalDate): List<Day> {
    val days = api.call { api.schedule.getPlan(from, to) }
    if (keys.clubKeys.isEmpty()) return days
    suspend fun <T> list(f: suspend () -> retrofit2.Response<List<T>>) = runCatching { api.call(f) }.getOrDefault(emptyList())
    val trainings = list { api.rules.listTrainings() }.filter { it.nameCt != null }.associate { it.id to keys.shown(Fields.TRAINING_NAME, it.id, it.nameCt, it.name) }
    val facilities = list { api.rules.listFacilities() }.filter { it.nameCt != null }.associate { it.id to keys.shown(Fields.FACILITY_NAME, it.id, it.nameCt, it.name) }
    val groups = list { api.schedule.listGroups() }.associateBy { it.id }
    return days.map { d ->
        d.copy(sessions = d.sessions.map { s ->
            s.copy(
                training = s.training.copy(name = trainings[s.training.id] ?: s.training.name),
                facility = s.facility.copy(name = facilities[s.facility.id] ?: s.facility.name),
                groups = s.groups.map { g ->
                    val o = groups[g.group.id]
                    if (o == null || (o.nameCt == null && o.levelCt == null)) g
                    else g.copy(group = g.group.copy(name = keys.shown(Fields.GROUP_NAME, o.id, o.nameCt, g.group.name), level = keys.shown(Fields.GROUP_LEVEL, o.id, o.levelCt, g.group.level)))
                },
            )
        })
    }
}

/** The present lists and Leitung functions of a day, opened; a failed open throws [ch.getu.app.crypto.CryptoRefused]: the day shows as an error. */
fun KeyFlow.openDay(a: AttendanceDay): AttendanceDay = a.copy(groups = a.groups.map { g ->
    val present = if (g.presentCt != null && g.rowId != null) Json.parseToJsonElement(open(Fields.PRESENT, g.rowId, g.presentCt)).jsonArray.map { it.jsonPrimitive.content }.toSet() else null
    g.copy(
        members = if (present == null) g.members else g.members.map { it.copy(present = it.id.toString() in present) },
        leaders = g.leaders.map { l -> if (l.functionCt != null && l.rowId != null) l.copy(function = open(Fields.LEADER_FUNCTION, l.rowId, l.functionCt)) else l },
    )
})

private fun KeyFlow.assignees(ct: String?, rowId: UUID, people: List<PersonRef>, groups: List<PersonRef>): Pair<List<PersonRef>, List<PersonRef>> {
    if (ct == null) return people to groups
    val o = try { Json.parseToJsonElement(open(Fields.ASSIGNEES, rowId, ct)).jsonObject } catch (e: Exception) { return listOf(PersonRef(UUID(0, 0), UNREADABLE)) to emptyList() }
    fun ids(k: String) = o.getValue(k).jsonArray.map { it.jsonPrimitive.content }.toSet()
    return people.filter { it.id.toString() in ids("people") } to groups.filter { it.id.toString() in ids("groups") }
}

fun KeyFlow.shown(l: ElementListSummary): ElementListSummary {
    val (p, g) = assignees(l.assigneesCt, l.id, l.people, l.groups)
    return l.copy(name = shown(Fields.LIST_NAME, l.id, l.nameCt, l.name), people = p, groups = g)
}

fun KeyFlow.shown(l: ElementList): ElementList {
    val (p, g) = assignees(l.assigneesCt, l.id, l.people, l.groups)
    return l.copy(
        name = shown(Fields.LIST_NAME, l.id, l.nameCt, l.name), people = p, groups = g,
        items = l.items.map { it.copy(note = if (it.noteCt == null || it.id == null) it.note else shown(Fields.ITEM_NOTE, it.id, it.noteCt, it.note.orEmpty())) },
    )
}

fun KeyFlow.shown(d: ElementDetail): ElementDetail = d.copy(hints = d.hints.map { it.copy(body = shown(Fields.HINT_BODY, it.id, it.bodyCt, it.body)) })

/** True where a shown value stands for an envelope that did not open: it is never saved back (ADR 0020 «Readers»). */
fun unreadable(vararg v: String) = v.any { it == UNREADABLE }

/** A list item for a request: its note sealed for the row [id] (as read, else new). The caller handles [ch.getu.app.crypto.ReadOnlyScope]. */
fun KeyFlow.item(elementId: Int, note: String?, id: UUID?): ElementListInputItemsInner {
    if (note == null) return ElementListInputItemsInner(elementId = elementId, id = id)
    val row = id ?: UUID.randomUUID()
    return ElementListInputItemsInner(elementId = elementId, id = row, note = note, noteCt = seal(Fields.ITEM_NOTE, row, note))
}

/** `nameCt` and `assigneesCt` of the list [id]; null each while this device has no key. */
fun KeyFlow.listCts(id: UUID, name: String, people: List<UUID>, groups: List<UUID>): Pair<String?, String?> =
    seal(Fields.LIST_NAME, id, name) to seal(Fields.ASSIGNEES, id, Fields.assignees(groups, people))
