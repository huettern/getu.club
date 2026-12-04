package ch.getu.app

import ch.getu.api.infrastructure.Serializer
import ch.getu.api.models.AbsenceKind
import ch.getu.api.models.ElementListInput
import ch.getu.api.models.NullableApparatus
import ch.getu.api.models.NullableCategory
import ch.getu.api.models.AppendElementListItemsRequest
import ch.getu.api.models.AssignSlotRequest
import ch.getu.api.models.CreateGymnastRequest
import ch.getu.api.models.PlanPreview
import ch.getu.api.models.Element
import ch.getu.api.models.ElementDetail
import ch.getu.api.models.ElementList
import ch.getu.api.models.ElementListInputItemsInner
import ch.getu.api.models.ElementListSummary
import ch.getu.api.models.ReplaceElementListRequest
import ch.getu.api.models.AttendanceDay
import ch.getu.api.models.AttendanceKind
import ch.getu.api.models.CoachFunction
import ch.getu.api.models.SaveAttendanceRequest
import ch.getu.api.models.SaveAttendanceRequestGroupsInner
import ch.getu.api.models.BoardEntry
import ch.getu.api.models.Day
import ch.getu.api.models.Discipline
import ch.getu.api.models.DisciplineCode
import ch.getu.api.models.PatchGroupSession200Response
import ch.getu.api.models.PatchGroupSessionRequest
import ch.getu.api.models.Person
import ch.getu.api.models.Role
import ch.getu.api.models.SetMyAbsence200Response
import ch.getu.api.models.SlotOrigin
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingStatus
import ch.getu.api.models.CalendarEntry
import ch.getu.api.models.CalendarKind
import ch.getu.api.models.Gymnast
import ch.getu.api.models.PatchCalendarEntryRequest
import ch.getu.api.models.PatchGroupRequest
import ch.getu.api.models.UpdateGymnastRequest
import ch.getu.api.models.AuditEntry
import ch.getu.api.models.Backup
import ch.getu.api.models.ElementImport
import ch.getu.api.models.ElementsPreview
import ch.getu.api.models.Feedback
import ch.getu.api.models.FeedbackKind
import ch.getu.api.models.ListAudit200Response
import ch.getu.api.models.MailStatus
import ch.getu.api.models.SettingsPatch
import ch.getu.api.models.Settings
import ch.getu.api.models.Status
import ch.getu.api.models.PatchHallRequest
import ch.getu.api.models.HallResources
import ch.getu.api.models.Hall
import ch.getu.app.logic.changeText
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// A generated enum that is missing from GetuApp.enumAdapters decodes fine in Kotlin but fails on the device ("Serializer for ... not found").
// Every response type the screens decode has a representative body here; add one with each new type.
class SerializerTest {
    private companion object {
        // JUnit builds one instance per test; the serializer may be configured only once.
        val json = run { configureSerializer(); Serializer.kotlinxSerializationJson }
    }
    private val id = "00000000-0000-0000-0000-000000000001"
    private val slot = """{"id":"$id","groupSessionId":"$id","person":{"id":"$id","name":"Lea"},"origin":"regular"}"""
    private val openSlot = """{"id":"$id","groupSessionId":"$id","person":null,"origin":null}"""
    private val group = """{"id":"$id","group":{"id":"$id","name":"Tu 1","level":"K1"},"disciplines":["Ba","SR","Sp"],"status":"planned","slots":[$slot,$openSlot]}"""
    @Test fun planPreviewOpenCoachSlot() {
        val g = """{"group":"Tu 1","action":"update","before":{"disciplines":["Ba"],"coaches":[{"name":null}]},"disciplines":["Ba"],"coaches":[{"name":"Anna"},{"name":null}]}"""
        val p = json.decodeFromString<PlanPreview>(
            """{"token":"t","skipped":[],"clashes":[],"summary":{"create":0,"update":1,"unchanged":0,"remove":0,"kept":0,"conflicts":0,"clashes":0},
            "items":[{"action":"update","date":"2026-11-13","training":"T","color":"slate","startTime":"18:00","endTime":"20:00","hall":{"id":"$id","name":"H"},"groups":[$g]}]}""",
        )
        val c = p.items.single().groups.single()
        assertEquals("Anna", c.coaches[0].name)
        assertNull(c.coaches[1].name)
        assertNull(c.before!!.coaches.single().name)
    }

    @Test fun createGymnastOmitsUnsetName() {
        assertEquals("""{"groupId":"$id","personId":"$id"}""", json.encodeToString(CreateGymnastRequest(java.util.UUID.fromString(id), null, java.util.UUID.fromString(id))))
    }

    private val sessionBase = """"id":"$id","training":{"id":"$id","name":"Turner Jugend","color":"slate"},"date":"2026-11-13","startTime":"18:00","endTime":"20:00","hall":{"id":"$id","name":"Turnhalle"},"status":"cancelled""""

    @Test fun plan() {
        val days = json.decodeFromString<List<Day>>(
            """[{"date":"2026-11-13","calendar":[{"label":"Ferien","noTraining":true,"trainingId":null,"hallId":"$id"}],"absences":[{"person":{"id":"$id","name":"Reto"},"kind":"E"}],
            "sessions":[{$sessionBase,"groups":[$group]}],
            "clashes":[{"date":"2026-11-13","hall":{"id":"$id","name":"Turnhalle"},"discipline":"Re","from":"18:00","to":"20:00","capacity":1,"groups":[{"training":"T","group":"Tu 1"}]}]}]""",
        )
        val d = days.single()
        assertEquals(AbsenceKind.E, d.absences.single().kind)
        assertNull(d.calendar.single().trainingId)
        val s = d.sessions.single()
        assertEquals(TrainingColor.slate, s.training.color)
        assertEquals(TrainingStatus.cancelled, s.status)
        assertEquals(listOf(DisciplineCode.Ba, DisciplineCode.SR, DisciplineCode.Sp), s.groups.single().disciplines)
        assertEquals(SlotOrigin.regular, s.groups.single().slots[0].origin)
        assertNull(s.groups.single().slots[1].person)
        assertEquals(DisciplineCode.Re, d.clashes.single().discipline)
    }

    @Test fun disciplinesPeopleAbsences() {
        assertEquals(DisciplineCode.Bo, json.decodeFromString<List<Discipline>>("""[{"code":"Bo","name":"Boden"}]""").single().code)
        val p = json.decodeFromString<List<Person>>("""[{"id":"$id","name":"A","roles":["coach","head_coach"],"section":"Tu","hasLogin":true,"gymnastGroupId":null,"jsNumber":null,"coachFunction":"hilfsleiter"}]""").single()
        assertEquals(listOf(Role.coach, Role.head_coach), p.roles)
        assertEquals(CoachFunction.hilfsleiter, p.coachFunction)
        assertEquals(listOf(Role.coach, Role.js_coach), json.decodeFromString<List<Role>>("""["coach","js_coach"]"""))
        assertEquals(AbsenceKind.A, json.decodeFromString<SetMyAbsence200Response>("""{"date":"2026-11-13","kind":"A","releasedSlots":2}""").kind)
    }

    @Test fun groupSessionPatchAnswerAndOpenSlots() {
        val r = json.decodeFromString<PatchGroupSession200Response>("""{"id":"$id","group":{"id":"$id","name":"Tu 1","level":"K1"},"disciplines":["Ba"],"status":"planned","slots":[$slot],"clashes":[]}""")
        assertEquals(TrainingStatus.planned, r.status)
        // myConflict is null for most entries: the generated BoardEntry must take that.
        val open = json.decodeFromString<List<BoardEntry>>(
            """[{"slot":$openSlot,"session":{$sessionBase},"groupSession":$group,"myConflict":null},
            {"slot":$openSlot,"session":{$sessionBase},"groupSession":$group,"myConflict":{"groupSession":{"id":"$id"},"group":{"id":"$id","name":"Tu 2"}}}]""",
        )
        assertNull(open[0].myConflict)
        assertEquals("Tu 2", open[1].myConflict!!.group.name)
    }

    @Test fun requestsOmitUnsetFields() {
        assertEquals("""{"status":"cancelled"}""", json.encodeToString(PatchGroupSessionRequest(status = TrainingStatus.cancelled)))
        // A required null (unassign) is sent, unlike unset optional fields.
        assertEquals("""{"personId":null}""", json.encodeToString(AssignSlotRequest(null)))
        assertEquals("""{"disciplines":["Ba","SR"]}""", json.encodeToString(PatchGroupSessionRequest(disciplines = linkedSetOf(DisciplineCode.Ba, DisciplineCode.SR))))
    }

    @Test fun attendance() {
        val g = """{"group":{"id":"$id","name":"Tu 1","level":"K1","training":{"id":"$id","name":"Turner Jugend"}},"startTime":%s,"endTime":%s,"mine":true,"recordedBy":%s,"recordedAt":%s,"empty":%s,
            "leaders":[{"id":"$id","name":"Lea","function":"hilfsleiter"}],"leadersPrefilled":true,"openSlots":1,
            "members":[{"id":"$id","name":"Pascal","present":true},{"id":"$id","name":"Silas","present":false,"moved":true}]}"""
        val day = json.decodeFromString<AttendanceDay>(
            """{"date":"2026-11-13","kind":"Wettkampf","durationMin":180,"recorded":true,"drivers":[{"id":"$id","name":"Lea"}],
            "groups":[${g.format(""""18:00"""", """"20:00"""", """{"id":"$id","name":"Marco Meier"}""", """"2026-11-13T18:42:00Z"""", "false")},${g.format("null", "null", "null", "null", "true")}],
            "log":[{"at":"2026-11-13T18:42:00Z","by":{"id":"$id","name":"Marco"},"group":{"id":"$id","name":"Tu 1"},"text":"Marco · Tu 1: +1 (Pascal)"},{"at":"2026-11-13T18:00:00Z","by":{"id":"$id","name":"Marco"},"group":null,"text":"Leitung geändert"}]}""",
        )
        assertEquals(AttendanceKind.Wettkampf, day.kind)
        assertEquals(180, day.durationMin)
        assertEquals("Lea", day.drivers.single().name)
        assertEquals(CoachFunction.hilfsleiter, day.groups[0].leaders.single().function)
        assertEquals(true, day.groups[0].leadersPrefilled)
        assertEquals(1, day.groups[0].openSlots)
        assertEquals("18:00", day.groups[0].startTime)
        assertEquals("Marco Meier", day.groups[0].recordedBy!!.name)
        assertEquals(true, day.groups[0].members[1].moved)
        assertNull(day.groups[0].members[0].moved)
        assertNull(day.groups[1].startTime)
        assertNull(day.groups[1].recordedBy)
        assertNull(day.groups[1].recordedAt)
        assertEquals(true, day.groups[1].empty)
        assertNull(day.log[1].group)
        val uid = java.util.UUID.fromString(id)
        assertEquals(
            """{"kind":"Wettkampf","durationMin":null,"drivers":["$id"],"groups":[{"groupId":"$id","added":["$id"],"removed":[],"leaders":["$id"]}]}""",
            json.encodeToString(SaveAttendanceRequest(AttendanceKind.Wettkampf, null, listOf(uid), listOf(SaveAttendanceRequestGroupsInner(uid, listOf(uid), emptyList(), listOf(uid))))),
        )
    }

    @Test fun elements() {
        val e = """{"id":123,"title":"Rolle rückwärts im Kreis","apparatus":"Bo","difficulty":null,"levels":["B"],"groups":["Walzen"],"criteria":[],"pictogram":null,"withdrawn":false}"""
        val els = json.decodeFromString<List<Element>>("""[$e,{"id":9,"title":"X","apparatus":null,"difficulty":"SW5","levels":[],"groups":[],"criteria":["a"],"pictogram":"ab","withdrawn":false}]""")
        assertEquals(NullableApparatus.Bo, els[0].apparatus)
        assertNull(els[1].apparatus)
        val d = json.decodeFromString<ElementDetail>(
            """{"element":$e,"hints":[{"id":"$id","elementId":123,"body":"**a**","author":{"id":"$id","name":"Lea"},"createdAt":"2026-11-14T10:00:00Z","updatedAt":"2026-11-14T10:00:00Z","mine":true}],
            "lists":[{"id":"$id","kind":"routine","name":"Boden K4","position":2}]}""",
        )
        assertEquals(true, d.hints.single().mine)
        assertEquals("routine", d.lists.single().kind.value)
        val l = json.decodeFromString<List<ElementListSummary>>(
            """[{"id":"$id","kind":"list","name":"Tu 1","apparatus":null,"category":null,"itemCount":14,"people":[],"groups":[],"updatedAt":"2026-11-14T10:00:00Z","updatedBy":{"id":"$id","name":"Lea"}},
            {"id":"$id","kind":"routine","name":"Boden","apparatus":"Bo","category":"K4","itemCount":8,"people":[],"groups":[],"updatedAt":"2026-11-14T10:00:00Z","updatedBy":{"id":"$id","name":"Lea"}}]""",
        )
        assertNull(l[0].apparatus)
        assertEquals(NullableApparatus.Bo, l[1].apparatus)
        // A list sends apparatus and category as explicit nulls (both required in the contract).
        assertEquals(
            """{"kind":"list","name":"Neu","apparatus":null,"category":null,"items":[],"people":[],"groups":[]}""",
            json.encodeToString(ElementListInput(ElementListInput.Kind.list, "Neu", null, null, emptyList(), emptyList(), emptyList())),
        )
        assertEquals("""{"kind":"routine","name":"Boden","apparatus":"Bo","category":"K4","items":[],"people":[],"groups":[]}""",
            json.encodeToString(ElementListInput(ElementListInput.Kind.routine, "Boden", NullableApparatus.Bo, NullableCategory.K4, emptyList(), emptyList(), emptyList())))
        val full = json.decodeFromString<ElementList>(
            """{"id":"$id","kind":"routine","name":"Boden","apparatus":"Bo","category":"K5","items":[{"element":$e,"note":null},{"element":$e,"note":"Rad-Anlauf"}],
            "people":[{"id":"$id","name":"Luca"}],"groups":[],"updatedAt":"2026-11-14T10:00:00Z","updatedBy":{"id":"$id","name":"Lea"}}""",
        )
        assertNull(full.items[0].note)
        assertEquals("Rad-Anlauf", full.items[1].note)
        assertEquals(NullableCategory.K5, full.category)
        // Saving: the item note is an explicit null when empty, and `updatedAt` rides along.
        assertEquals(
            """{"kind":"list","name":"L","apparatus":null,"category":null,"items":[{"elementId":123,"note":null}],"people":[],"groups":[],"updatedAt":"2026-11-14T10:00:00Z"}""",
            json.encodeToString(ReplaceElementListRequest(ReplaceElementListRequest.Kind.list, "L", null, null, listOf(ElementListInputItemsInner(123, null)), emptyList(), emptyList(), full.updatedAt)),
        )
        assertEquals("""{"elementIds":[123,9]}""", json.encodeToString(AppendElementListItemsRequest(listOf(123, 9))))
    }

    @Test fun adminCalendarGroupsGymnasts() {
        val c = json.decodeFromString<List<CalendarEntry>>("""[{"id":"$id","from":"2026-12-21","to":"2027-01-03","label":"Weihnachtsferien","noTraining":true,"trainingId":null,"hallId":null,"kind":"school_holidays"}]""").single()
        assertEquals(CalendarKind.school_holidays, c.kind)
        // The scope is always sent, null included; other unset fields are left out.
        assertEquals("""{"trainingId":null,"hallId":null,"label":"X","kind":"event"}""", json.encodeToString(PatchCalendarEntryRequest(null, null, label = "X", kind = CalendarKind.event)))
        val g = json.decodeFromString<List<Gymnast>>("""[{"id":"$id","name":"Pascal","roles":["gymnast","coach"],"groupId":null,"archived":false,"hasLogin":true,"jsNumber":"1234567"}]""").single()
        assertEquals(Role.coach, g.roles[1])
        assertEquals("1234567", g.jsNumber)
        assertEquals("""{"groupId":null,"jsNumber":"1234567"}""", json.encodeToString(UpdateGymnastRequest(groupId = null, jsNumber = "1234567")))
        assertEquals("""{"groupId":"$id"}""", json.encodeToString(UpdateGymnastRequest(groupId = java.util.UUID.fromString(id))))
        assertEquals("""{"groupId":null,"archived":true}""", json.encodeToString(UpdateGymnastRequest(groupId = null, archived = true)))
        assertEquals("""{"archived":true}""", json.encodeToString(PatchGroupRequest(archived = true)))
    }

    @Test fun adminPersonenElementeSystem() {
        val p = json.decodeFromString<List<Person>>("""[{"id":"$id","name":"Urs","roles":["coach"],"section":"Tu","hasLogin":false,"gymnastGroupId":null,"jsNumber":null,"coachFunction":"leiter","email":"a@b.ch","emailState":"verified","loginState":"invited","inviteExpiresAt":"2026-12-01T10:00:00Z","lastLoginAt":null}]""").single()
        assertEquals(Person.LoginState.invited, p.loginState)
        val pv = json.decodeFromString<ElementsPreview>("""{"token":"t","fileSha256":"${"a".repeat(64)}","summary":{"created":1,"changed":1,"withdrawn":0,"restored":0,"unchanged":5},
            "items":[{"action":"update","id":765,"title":"Spreizstütz","apparatus":"Ba","changes":[{"field":"levels","from":["K3-W"],"to":["K2-W","K3-W"]},{"field":"apparatus","from":null,"to":"Ba"}]}]}""")
        assertEquals(listOf("Stufen: K3-W → K2-W, K3-W", "Gerät: – → Ba"), pv.items[0].changes!!.map { changeText(it) })
        val s = json.decodeFromString<Settings>("""{"sessionDays":30,"maxFailedLogins":5,"lockMinutes":15,"passwordMinLength":10,"inviteDays":7,"backupEnabled":true,"backupTime":"02:00","backupKeepDays":14,"clubName":"TV","privacyUrl":"","webmasterEmail":"w@x.ch","resetMinutes":60,"passwordResetEnabled":true,"usernameLoginUntil":null}""")
        assertNull(s.usernameLoginUntil)
        assertEquals("""{"usernameLoginUntil":null,"sessionDays":7,"backupEnabled":false}""", json.encodeToString(SettingsPatch(usernameLoginUntil = null, sessionDays = 7, backupEnabled = false)))
        assertEquals(Status.Env.dev, json.decodeFromString<Status>("""{"env":"dev","version":"1","buildDate":"","publicUrl":"http://x","database":{"reachable":true,"migration":null},"lastBackup":null,"sessions":2}""").env)
        assertEquals(MailStatus.State.off, json.decodeFromString<MailStatus>("""{"state":"off","host":null,"from":null,"sentToday":0,"dailyLimit":300,"lastError":null}""").state)
        assertEquals(Backup.Trigger.before_generate, json.decodeFromString<List<Backup>>("""[{"name":"b.dump","at":"2026-11-01T02:00:00Z","trigger":"before_generate","person":null,"size":2048}]""").single().trigger)
        val a = json.decodeFromString<ListAudit200Response>("""{"items":[{"id":"1","at":"2026-11-01T02:00:00Z","personId":null,"actor":"x","area":"elements","action":"elements.import","text":"t","detail":{"created":1}}],"nextCursor":null}""")
        assertEquals(AuditEntry.Area.elements, a.items.single().area)
        assertEquals(FeedbackKind.idea, json.decodeFromString<List<Feedback>>("""[{"id":"$id","at":"2026-11-01T02:00:00Z","person":null,"kind":"idea","text":"x","page":null,"client":{"version":"1","userAgent":"u","viewportWidth":360},"status":"new","hasScreenshot":false}]""").single().kind)
        assertEquals(1, json.decodeFromString<List<ElementImport>>("""[{"id":"$id","createdAt":"2026-11-01T02:00:00Z","person":null,"fileSha256":"${"a".repeat(64)}","summary":{"created":1,"changed":0,"withdrawn":0,"restored":0,"unchanged":0}}]""").size)
        assertEquals("""{"name":"H","resources":{"Ba":1,"Re":1,"Bo":1,"SSB":3,"SR":0,"Sp":2}}""", json.encodeToString(PatchHallRequest("H", HallResources(1, 1, 1, 3, 0, 2))))
        assertEquals(1, json.decodeFromString<List<Hall>>("""[{"id":"$id","name":"H","resources":{"Ba":1,"Re":1,"Bo":1,"SSB":1,"SR":1,"Sp":1},"archived":false}]""").size)
    }

    @Test fun loginResponse() {
        val me = json.decodeFromString<ch.getu.api.models.Me>("""{"id":"$id","name":"Lea","username":"lea","email":"lea@getu.test","emailVerified":true,"usernameLoginUntil":"2027-01-06","roles":["coach","head_coach","club_admin"],"section":"Tu","platformAdmin":false,"club":{"id":"$id","slug":"tv","name":"TV","hasLogo":false,"features":["trainingsplan","attendance","elements","lists"],"status":"active"}}""")
        assertEquals("lea", me.username)
        assertEquals(false, me.platformAdmin)
    }

    @Test fun clubs() {
        val m = json.decodeFromString<List<ch.getu.api.models.Membership>>("""[{"club":{"id":"$id","slug":"tv","name":"TV","hasLogo":true,"features":["trainingsplan","attendance","elements","lists"],"status":"active"},"roles":["coach","club_admin"],"lastOpened":true}]""").single()
        assertEquals(true, m.lastOpened)
        assertEquals(listOf(ch.getu.api.models.Role.coach, ch.getu.api.models.Role.club_admin), m.roles)
        assertEquals("""{"clubId":"$id"}""", json.encodeToString(ch.getu.api.models.ChooseClubRequest(java.util.UUID.fromString(id))))
        val p = json.decodeFromString<ch.getu.api.models.GetLoginPage200Response>("""{"passwordResetEnabled":true,"usernameLoginUntil":null,"privacyUrl":"","env":"dev"}""")
        assertEquals(true, p.passwordResetEnabled)
        assertNull(json.decodeFromString<ch.getu.api.models.Me>("""{"id":"$id","name":"L","emailVerified":true,"roles":[],"section":"Tu","platformAdmin":true,"club":null}""").club)
    }

    @Test fun inviteResponse() {
        val i = json.decodeFromString<ch.getu.api.models.CreateInvite200Response>("""{"url":"http://localhost:8080/einladung/x","expiresAt":"2026-12-02T18:01:02.327Z","mailQueued":false}""")
        assertEquals(false, i.mailQueued)
        assertEquals("""{"send":false}""", json.encodeToString(ch.getu.api.models.CreateInviteRequest(false)))
    }

    @Test fun tasksPreferencesAndDevice() {
        val t = json.decodeFromString<ch.getu.api.models.Tasks>("""{"count":1,"attendance":[{"date":"2026-11-20","group":{"id":"$id","name":"Tu 1"},"training":{"id":"$id","name":"Turner Jugend"}}]}""")
        assertEquals("Tu 1", t.attendance.single().group.name)
        assertEquals("2026-11-20", t.attendance.single().date.toString())
        val p = json.decodeFromString<ch.getu.api.models.Preferences>("""{"notifyAttendance":true,"notifyHour":7,"notifyEvery":7,"notifyOpenSlots":true,"notifyOpenHour":7}""")
        assertEquals(7, p.notifyEvery)
        assertEquals("""{"notifyOpenSlots":true,"notifyOpenHour":7,"notifyAttendance":true,"notifyHour":7,"notifyEvery":7}""", json.encodeToString(p))
        assertEquals("""{"token":"t","platform":"android"}""", json.encodeToString(ch.getu.api.models.RegisterMyDeviceRequest("t", ch.getu.api.models.RegisterMyDeviceRequest.Platform.android)))
    }
}
