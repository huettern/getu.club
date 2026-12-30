package ch.getu.app

import ch.getu.api.models.AttendanceDay
import ch.getu.api.models.AttendanceDayGroupsInnerMembersInner
import ch.getu.app.logic.CoachFunction
import ch.getu.api.models.MyEinsaetze
import ch.getu.api.models.Person
import ch.getu.api.models.Day
import ch.getu.api.models.TrainingRef
import ch.getu.api.models.TasksAttendanceInner
import ch.getu.api.models.GroupSession
import ch.getu.api.models.GroupBase
import ch.getu.api.models.FacilityRef
import ch.getu.api.models.BoardEntry
import ch.getu.api.models.DayCalendarInner
import ch.getu.api.models.ElementDetail
import ch.getu.api.models.ElementList
import ch.getu.api.models.ElementListInputItemsInner
import ch.getu.api.models.ElementListSummary
import ch.getu.api.models.PersonRef
import ch.getu.app.logic.NameParts
import ch.getu.app.logic.byName
import ch.getu.app.logic.displayNames
import ch.getu.app.crypto.Fields
import ch.getu.app.crypto.KeyFlow
import ch.getu.app.crypto.UNREADABLE
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.LocalDate
import java.util.UUID

// Sealed fields of the daily tasks (ADR 0020 pull request 9): opened where a screen loads them, sealed where it saves them.
// Until the contract release a response carries the plaintext beside the envelope; a value shows the opened envelope, else the plaintext, and a failed open shows as an error.

/** Display names of everybody the club lists (`GET /people` holds participants and archived ones too), as the web computes them: a person that does not open shows [UNREADABLE] and sets nobody apart; one without an envelope takes part with the plaintext parts. Without any envelope the map is empty: the server's names and order stay. */
suspend fun peopleNames(api: Api, keys: KeyFlow): Map<UUID, String> {
    keys.clubLoaded()
    return keys.peopleNames(list(api) { api.people.listPeople() })
}

private fun KeyFlow.peopleNames(people: List<Person>): Map<UUID, String> {
    if (people.all { it.firstNameCt == null && it.lastNameCt == null }) return emptyMap()
    return namesOf(people.map { NameParts(it.id, shown(Fields.PERSON_FIRST_NAME, it.id, it.firstNameCt, it.firstName ?: it.name), shown(Fields.PERSON_LAST_NAME, it.id, it.lastNameCt, it.lastName.orEmpty())) })
}

/** An owning list, or nothing where this role may not read it or it does not load: the copies then keep what the server sent. */
private suspend fun <T> list(api: Api, f: suspend () -> retrofit2.Response<List<T>>) = try { api.call(f) } catch (e: ApiError) { emptyList() }

fun KeyFlow.shown(g: GroupBase) = g.copy(name = shown(Fields.GROUP_NAME, g.id, g.nameCt, g.name), level = shown(Fields.GROUP_LEVEL, g.id, g.levelCt, g.level))

/** The names of the lists that own a sealed value, opened, by id: the copies in other answers carry no envelope (core «Sealed fields»). */
class Owners(
    val people: Map<UUID, String> = emptyMap(),
    val groups: Map<UUID, GroupBase> = emptyMap(),
    val trainings: Map<UUID, String> = emptyMap(),
    val facilities: Map<UUID, String> = emptyMap(),
    /** The people list as served, by id; null while it is not loaded. */
    val listed: Map<UUID, String>? = null,
) {
    fun ref(p: PersonRef) = people[p.id]?.let { p.copy(name = it) } ?: p
    fun groupRef(p: PersonRef) = groups[p.id]?.let { p.copy(name = it.name) } ?: p
    fun training(t: TrainingRef) = trainings[t.id]?.let { t.copy(name = it) } ?: t
    fun facility(f: FacilityRef) = facilities[f.id]?.let { f.copy(name = it) } ?: f
    fun groupSession(s: GroupSession) = s.copy(
        group = groups[s.group.id]?.let { s.group.copy(name = it.name, level = it.level) } ?: s.group,
        slots = s.slots.map { x -> x.copy(person = x.person?.let(::ref)) },
    )
    fun board(e: BoardEntry) = e.copy(
        slot = e.slot.copy(person = e.slot.person?.let(::ref)),
        session = e.session.copy(training = training(e.session.training), facility = facility(e.session.facility)),
        groupSession = groupSession(e.groupSession),
        myConflict = e.myConflict?.let { c -> c.copy(group = c.group.copy(name = groups[c.group.id]?.name ?: c.group.name)) },
    )
    fun gap(t: TasksAttendanceInner) = t.copy(group = groupRef(t.group), training = trainings[t.training.id]?.let { t.training.copy(name = it) } ?: t.training)
}

suspend fun owners(api: Api, keys: KeyFlow) = coroutineScope {
    keys.clubLoaded()
    val people = async { try { api.call { api.people.listPeople() } } catch (e: ApiError) { null } }
    val groups = async { list(api) { api.schedule.listGroups() }.filter { it.nameCt != null || it.levelCt != null }.associate { it.id to keys.shown(it) } }
    val trainings = async { list(api) { api.rules.listTrainings() }.filter { it.nameCt != null }.associate { it.id to keys.shown(Fields.TRAINING_NAME, it.id, it.nameCt, it.name) } }
    val facilities = async { list(api) { api.rules.listFacilities() }.filter { it.nameCt != null }.associate { it.id to keys.shown(Fields.FACILITY_NAME, it.id, it.nameCt, it.name) } }
    val all = people.await()
    Owners(keys.peopleNames(all.orEmpty()), groups.await(), trainings.await(), facilities.await(), all?.associate { it.id to it.name })
}

/** [displayNames] over the people whose parts opened; the others show [UNREADABLE]. */
fun namesOf(rows: List<NameParts>): Map<UUID, String> {
    val (bad, ok) = rows.partition { unreadable(it.firstName, it.lastName) }
    return displayNames(ok) + bad.associate { it.id to UNREADABLE }
}

/** The calendar copies of a day with the label of their owning entry; a copy without an opened entry keeps its label. */
fun List<DayCalendarInner>.labelled(labels: Map<UUID, String>) = map { c -> c.copy(label = labels[c.id] ?: c.label) }

/** The plan with the names the owning lists seal opened. */
suspend fun planDays(api: Api, keys: KeyFlow, from: LocalDate, to: LocalDate, o: Owners? = null): List<Day> {
    val days = api.call { api.schedule.getPlan(from, to) }
    val names = o ?: owners(api, keys)
    // The calendar copies carry the entry id: the label opens from the owning entry (`GET /calendar` over the days shown).
    val labels = list(api) { api.rules.listCalendar(from, to) }.filter { it.labelCt != null }.associate { it.id to keys.shown(Fields.CALENDAR_LABEL, it.id, it.labelCt, it.label) }
    return days.map { d ->
        d.copy(
            calendar = d.calendar.labelled(labels).map { c -> c.copy(groups = c.groups?.map { g -> g.copy(name = names.groups[g.id]?.name ?: g.name) }) },
            // By the opened names; the server sorted by what it holds.
            participantAbsences = d.participantAbsences?.map { a -> a.copy(person = names.ref(a.person)) }?.let { l -> if (names.people.isEmpty()) l else l.sortedWith { a, b -> byName(a.person.name, b.person.name) } },
            absences = d.absences.map { a -> a.copy(person = names.ref(a.person)) },
            sessions = d.sessions.map { s -> s.copy(training = names.training(s.training), facility = names.facility(s.facility), groups = s.groups.map(names::groupSession)) },
            clashes = d.clashes.map { c -> c.copy(facility = names.facility(c.facility), groups = c.groups.map { g -> g.copy(group = names.groups[g.groupId]?.name ?: g.group) }) },
        )
    }
}

/** The present lists and Leitung functions of a day, opened; a failed open throws [ch.getu.app.crypto.CryptoRefused]: the day shows as an error. */
fun KeyFlow.openDay(a: AttendanceDay, o: Owners = Owners()): AttendanceDay = a.copy(log = a.log.map { e -> e.copy(group = e.group?.let(o::groupRef)) }, groups = a.groups.map { g ->
    val present = if (g.presentCt != null && g.rowId != null) Json.parseToJsonElement(open(Fields.PRESENT, g.rowId, g.presentCt)).jsonArray.map { it.jsonPrimitive.content }.toSet() else null
    val names = o.people
    // The served members are the active home members only: whoever else the list holds is shown as moved (ADR 0020 «Before the contract release»).
    // A person the loaded people list lacks was deleted and drops out.
    val others = present.orEmpty().map(UUID::fromString) - g.members.map { it.id }.toSet()
    val moved = others.filter { o.listed?.containsKey(it) != false }.map { AttendanceDayGroupsInnerMembersInner(it, o.listed?.get(it) ?: UNREADABLE, present = true, moved = true) }
    g.copy(
        group = g.group.let { x -> o.groups[x.id].let { s -> x.copy(name = s?.name ?: x.name, level = s?.level ?: x.level, training = o.training(x.training)) } },
        members = (if (present == null) g.members else g.members.map { it.copy(present = it.id.toString() in present) } + moved)
            .map { m -> m.copy(name = (names[m.id] ?: m.name).ifEmpty { "Ohne Namen" }) }.let { ms -> if (names.isEmpty()) ms else ms.sortedWith { x, y -> byName(x.name, y.name) } },
        leaders = g.leaders.map { l -> (if (l.functionCt != null && l.rowId != null) l.copy(function = open(Fields.LEADER_FUNCTION, l.rowId, l.functionCt)) else l).let { it.copy(name = names[it.id] ?: it.name) } },
        courseFunctions = g.courseFunctions?.map { c -> if (c.functionCt == null) c else c.copy(function = runCatching { open(Fields.COURSE_FUNCTION, c.rowId, c.functionCt) }.getOrDefault(c.function)) },
        recordedBy = g.recordedBy?.let(o::ref),
    )
})

/** Function and counts from the saved Leitung rows (core `Einsatz.leaderFunctions`); the server's values stay where a row has no envelope or one does not open. */
fun KeyFlow.shown(d: MyEinsaetze): MyEinsaetze {
    var complete = true
    val rows = d.rows.map { e ->
        val fns = e.leaderFunctions.orEmpty().map { f -> f.functionCt?.let { runCatching { open(Fields.LEADER_FUNCTION, f.rowId, it) }.getOrNull() } }
        if (fns.isEmpty() || fns.any { it == null }) { complete = false; e }
        else e.copy(function = if (CoachFunction.leiter in fns) CoachFunction.leiter else "hilfsleiter")
    }
    val leiter = rows.count { it.function == CoachFunction.leiter }
    return d.copy(rows = rows, counts = if (complete) d.counts.copy(leiter = leiter, hilfsleiter = rows.size - leiter) else d.counts)
}

/** The assignees an envelope names, with the owning lists' names; an id that neither the server's copy nor a list names shows [UNREADABLE], which blocks a save. */
private fun KeyFlow.assignees(ct: String?, rowId: UUID, people: List<PersonRef>, groups: List<PersonRef>, o: Owners): Pair<List<PersonRef>, List<PersonRef>> {
    if (ct == null) return people.map(o::ref) to groups.map(o::groupRef)
    val (peopleIds, groupIds) = try {
        val v = Json.parseToJsonElement(open(Fields.ASSIGNEES, rowId, ct)).jsonObject
        listOf("people", "groups").map { k -> v.getValue(k).jsonArray.map { UUID.fromString(it.jsonPrimitive.content) }.toSet() }
    } catch (e: Exception) { return listOf(PersonRef(UUID(0, 0), UNREADABLE)) to emptyList() }
    fun pick(ids: Set<UUID>, served: List<PersonRef>, name: (PersonRef) -> PersonRef): List<PersonRef> {
        val kept = served.filter { it.id in ids }
        return (kept + (ids - kept.map { it.id }.toSet()).map { PersonRef(it, UNREADABLE) }).map(name)
    }
    return pick(peopleIds, people, o::ref) to pick(groupIds, groups, o::groupRef)
}

fun KeyFlow.shown(l: ElementListSummary, o: Owners = Owners()): ElementListSummary {
    val (p, g) = assignees(l.assigneesCt, l.id, l.people, l.groups, o)
    return l.copy(name = shown(Fields.LIST_NAME, l.id, l.nameCt, l.name), people = p, groups = g, updatedBy = o.ref(l.updatedBy))
}

fun KeyFlow.shown(l: ElementList, o: Owners = Owners()): ElementList {
    val (p, g) = assignees(l.assigneesCt, l.id, l.people, l.groups, o)
    return l.copy(
        name = shown(Fields.LIST_NAME, l.id, l.nameCt, l.name), people = p, groups = g, updatedBy = o.ref(l.updatedBy),
        items = l.items.map { it.copy(note = if (it.noteCt == null || it.id == null) it.note else shown(Fields.ITEM_NOTE, it.id, it.noteCt, it.note.orEmpty())) },
    )
}

fun KeyFlow.shown(d: ElementDetail, o: Owners = Owners(), lists: Map<UUID, String> = emptyMap()): ElementDetail = d.copy(
    hints = d.hints.map { it.copy(body = shown(Fields.HINT_BODY, it.id, it.bodyCt, it.body), author = o.ref(it.author)) },
    lists = d.lists.map { it.copy(name = lists[it.id] ?: it.name) },
)

/** The Uebungen and Listen of the club, opened. */
suspend fun elementLists(api: Api, keys: KeyFlow, o: Owners? = null): List<ElementListSummary> {
    val l = api.call { api.elements.listElementLists() }
    val names = o ?: owners(api, keys)
    return l.map { keys.shown(it, names) }
}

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
