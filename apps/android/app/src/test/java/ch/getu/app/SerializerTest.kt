package ch.getu.app

import ch.getu.api.infrastructure.Serializer
import ch.getu.api.models.AssignSlotRequest
import ch.getu.api.models.AttendanceDay
import ch.getu.api.models.RegisterMyDeviceRequest
import ch.getu.api.models.SaveAttendanceRequest
import ch.getu.api.models.SaveAttendanceRequestGroupsInner
import ch.getu.api.models.BoardEntry
import ch.getu.api.models.Day
import ch.getu.api.models.ElementList
import ch.getu.api.models.ElementListInput
import ch.getu.api.models.Me
import ch.getu.api.models.PatchGroupSessionRequest
import ch.getu.api.models.Participant
import ch.getu.api.models.PersonRef
import ch.getu.api.models.Preferences
import ch.getu.app.logic.saveRequest
import ch.getu.app.screens.dates
import ch.getu.api.models.SetSlotUntilRequest
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// API v2 value sets are plain strings: a value the app does not know must decode, and an absent nullable property is null.
class SerializerTest {
    private companion object {
        // JUnit builds one instance per test; the serializer may be configured only once.
        val json = run { configureSerializer(); Serializer.kotlinxSerializationJson }
    }
    private val id = "00000000-0000-0000-0000-000000000001"
    private val openSlot = """{"id":"$id","groupSessionId":"$id"}"""
    private val group = """{"id":"$id","group":{"id":"$id","name":"Tu 1","level":"K1"},"resources":["BA","SSB","NEU"],"status":"planned","slots":[$openSlot]}"""
    private val sessionBase = """"id":"$id","training":{"id":"$id","name":"Turner Jugend"},"date":"2026-11-13","startTime":"18:00","endTime":"20:00","facility":{"id":"$id","name":"Turnhalle"},"status":"cancelled""""

    @Test fun planDecodesUnknownValuesAndAbsentNulls() {
        val d = json.decodeFromString<List<Day>>(
            """[{"date":"2026-11-13","calendar":[{"id":"$id","label":"Ferien","noTraining":true,"facilityId":"$id"}],"absences":[{"person":{"id":"$id","name":"Reto"},"kind":"E"}],
            "sessions":[{$sessionBase,"groups":[$group]}],
            "clashes":[{"date":"2026-11-13","facility":{"id":"$id","name":"Turnhalle"},"resource":"RE","from":"18:00","to":"20:00","capacity":1,"groups":[{"training":"T","group":"Tu 1"}]}]}]""",
        ).single()
        assertNull(d.calendar.single().trainingId)
        assertEquals(listOf("BA", "SSB", "NEU"), d.sessions.single().groups.single().resources)
        assertNull(d.sessions.single().groups.single().slots.single().person)
        assertEquals("RE", d.clashes.single().resource)
    }

    @Test fun boardEntryWithoutConflict() {
        val e = json.decodeFromString<List<BoardEntry>>("""[{"slot":$openSlot,"session":{$sessionBase},"groupSession":$group}]""").single()
        assertNull(e.myConflict)
    }

    @Test fun meAndParticipantsUseGroupIds() {
        val me = json.decodeFromString<Me>("""{"id":"$id","accountId":"$id","name":"A","emailVerified":true,"roles":["coach","zukunft"],"platformAdmin":false}""")
        assertEquals(listOf("coach", "zukunft"), me.roles)
        val p = json.decodeFromString<List<Participant>>("""[{"id":"$id","name":"P","roles":["participant"],"groupIds":["$id"],"archived":false,"hasLogin":false}]""").single()
        assertEquals(1, p.groupIds.size)
    }

    @Test fun absentIsNullInRequests() {
        assertEquals("""{"status":"cancelled"}""", json.encodeToString(PatchGroupSessionRequest(status = "cancelled")))
        assertEquals("{}", json.encodeToString(SetSlotUntilRequest()))
        assertEquals("{}", json.encodeToString(AssignSlotRequest()))
        assertEquals("""{"resources":["BA","SR"]}""", json.encodeToString(PatchGroupSessionRequest(resources = linkedSetOf("BA", "SR"))))
    }

    @Test fun elementListsKeepApparatusAsCode() {
        val l = json.decodeFromString<ElementList>("""{"id":"$id","kind":"routine","name":"Boden","apparatus":"BO","category":"K4","items":[],"people":[],"groups":[],"updatedAt":"2026-11-14T10:00:00Z","updatedBy":{"id":"$id","name":"A"}}""")
        assertEquals("BO", l.apparatus)
        assertEquals("""{"kind":"routine","name":"Boden","items":[],"people":[],"groups":[],"apparatus":"BO"}""", json.encodeToString(ElementListInput(kind = "routine", name = "Boden", items = emptyList(), people = emptyList(), groups = emptyList(), apparatus = "BO")))
    }

    @Test fun attendanceDayDecodes() {
        val d = json.decodeFromString<AttendanceDay>(dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()))
        assertEquals(true, d.groups.isNotEmpty())
        assertEquals("Training", d.kind)
    }

    @Test fun saveAttendanceBodyWireShape() {
        val g = SaveAttendanceRequestGroupsInner(java.util.UUID.fromString(id), emptyList(), listOf(java.util.UUID.fromString(id)))
        assertEquals("""{"groups":[{"groupId":"$id","added":[],"removed":["$id"]}],"kind":"Wettkampf","durationMin":90,"drivers":[]}""",
            json.encodeToString(SaveAttendanceRequest(groups = listOf(g), kind = "Wettkampf", durationMin = 90, drivers = emptyList())).let { json.parseToJsonElement(it) }.toString())
    }

    // A field the save leaves out keeps the saved value, so only what differs from the loaded day goes out.
    @Test fun attendanceRequestHoldsOnlyWhatChanged() {
        val driver = java.util.UUID.fromString(id)
        val day = json.decodeFromString<AttendanceDay>(dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()))
        val contest = day.copy(kind = "Wettkampf", durationMin = 90, drivers = listOf(PersonRef(driver, "Reto")))
        fun sent(loaded: AttendanceDay, kind: String = loaded.kind, duration: Int? = loaded.durationMin, driving: List<java.util.UUID> = loaded.drivers.map { it.id }) =
            json.parseToJsonElement(json.encodeToString(saveRequest(loaded, kind, duration, driving, emptyList())))
        fun body(s: String) = json.parseToJsonElement(s)

        assertEquals(body("""{"groups":[]}"""), sent(day))
        assertEquals(body("""{"groups":[]}"""), sent(contest))
        assertEquals(body("""{"groups":[],"kind":"Trainingstag","durationMin":240}"""), sent(day, "Trainingstag", 240))
        assertEquals(body("""{"groups":[],"kind":"Wettkampf","durationMin":120}"""), sent(contest, duration = 120))
        assertEquals(body("""{"groups":[],"kind":"Wettkampf"}"""), sent(contest, duration = null)) // no `durationMin` beside a kind: none
        assertEquals(body("""{"groups":[],"drivers":[]}"""), sent(contest, driving = emptyList())) // also a driver whose Leitung was removed
        assertEquals(body("""{"groups":[],"kind":"Training","drivers":[]}"""), sent(contest, "Training", null, emptyList()))
        assertEquals(body("""{"groups":[],"kind":"Wettkampf","durationMin":90}"""), sent(day, "Wettkampf", 90))
    }

    @Test fun registerDeviceBody() {
        assertEquals("""{"token":"t","platform":"android"}""", json.encodeToString(RegisterMyDeviceRequest("t", "android")))
    }

    // The server rejects null for the optional preference fields (additionalProperties false, no coercion): they go out as a value or not at all.
    @Test fun preferencesNeverSendNull() {
        assertEquals("""{"notifyAttendance":true,"notifyHour":9,"notifyEvery":1}""", json.encodeToString(Preferences(true, 9, 1)))
        assertEquals("""{"notifyAttendance":true,"notifyHour":9,"notifyEvery":1,"notifyOpenSlots":false,"notifyOpenHour":7}""", json.encodeToString(Preferences(true, 9, 1, false, 7)))
    }
}
