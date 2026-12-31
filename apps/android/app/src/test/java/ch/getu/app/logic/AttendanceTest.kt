package ch.getu.app.logic

import ch.getu.api.models.AttendanceDayGroupsInner
import ch.getu.api.models.AttendanceDayLogInner
import ch.getu.api.models.PersonRef
import ch.getu.api.models.AttendanceDayGroupsInnerCourseFunctionsInner
import ch.getu.api.models.AttendanceDayGroupsInnerGroup
import ch.getu.api.models.AttendanceDayGroupsInnerMembersInner
import ch.getu.api.models.AttendanceCalendarDaysInner
import ch.getu.api.models.AttendanceLeader
import ch.getu.api.models.TrainingRef
import ch.getu.api.models.CalendarEntry
import ch.getu.api.models.TasksAttendanceInner
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.UUID

// Same cases as apps/web/src/attendance.test.ts (the Leitung line follows the wording of apps/android/app/src/main/java/ch/getu/app/AnwesendScreen.kt).
class AttendanceTest {
    private fun u(s: String) = UUID.nameUUIDFromBytes(s.toByteArray())
    private fun k(g: String) = u(g).toString() // the key of a day-row card
    private fun pk(g: String, person: String) = "${k(g)}|${u(person)}"

    private fun grp(
        id: String, vararg ms: Triple<String, Boolean, Boolean>, empty: Boolean = false, leaders: List<String> = emptyList(), prefilled: Boolean = false, openSlots: Int = 0, startTime: String? = "18:00", sessionId: UUID? = null, readOnly: Boolean = false,
    ) = AttendanceDayGroupsInner(
        leaders = leaders.map { AttendanceLeader(u(it), it, CoachFunction.leiter, rowId = u("row $it").takeUnless { prefilled }) }, leadersPrefilled = prefilled, openSlots = openSlots,
        group = AttendanceDayGroupsInnerGroup(u(id), id, "", TrainingRef(u("t"), "T")), mine = false, empty = empty,
        members = ms.map { (n, present, moved) -> AttendanceDayGroupsInnerMembersInner(u(n), n, present, moved) }, startTime = startTime, sessionId = sessionId, readOnly = readOnly,
    )

    private fun m(id: String, present: Boolean, moved: Boolean = false) = Triple(id, present, moved)

    private val loaded = listOf(grp("g1", m("a", true), m("b", false), m("c", false)), grp("g2", m("d", true), m("e", false), m("m", true, true)))

    @Test fun diffPerGroupUnchangedGroupsOmitted() {
        val p = presentIds(loaded).toMutableSet()
        assertEquals(emptyList<GroupDiff>(), attendanceDiff(loaded, p))
        p.add(pk("g1", "b"))
        p.remove(pk("g1", "a"))
        assertEquals(listOf(GroupDiff(u("g1"), listOf(u("b")), listOf(u("a")))), attendanceDiff(loaded, p))
    }

    @Test fun movedMembersAreIgnored() {
        val p = presentIds(loaded).toMutableSet()
        p.remove(pk("g2", "m"))
        assertEquals(emptyList<GroupDiff>(), attendanceDiff(loaded, p))
    }

    @Test fun noTrainingMarksAGroupWithNobodyPresentOnce() {
        val l = listOf(grp("g1", m("a", false), m("b", false)), grp("g2", m("d", false), empty = true), grp("g3", m("e", true)))
        val p = presentIds(l).toMutableSet()
        val empties = setOf(k("g1"), k("g2"), k("g3"))
        assertEquals(listOf(GroupDiff(u("g1"), emptyList(), emptyList(), empty = true)), attendanceDiff(l, p, empties)) // g2 already saved empty, g3 has someone present
        p.add(pk("g1", "a"))
        assertEquals(listOf(GroupDiff(u("g1"), listOf(u("a")), emptyList())), attendanceDiff(l, p, empties)) // names win over the mark
        val q = presentIds(l).toMutableSet()
        q.remove(pk("g3", "e"))
        assertEquals(listOf(GroupDiff(u("g1"), emptyList(), emptyList(), empty = true), GroupDiff(u("g3"), emptyList(), listOf(u("e")), empty = true)), attendanceDiff(l, q, empties))
    }

    @Test fun leitungOnlyAnEditedListOrAPerGroupConfirmedPlanIsSentThePlanAloneNever() {
        val l = listOf(grp("g1", m("a", false), leaders = listOf("x", "y")), grp("g2", m("d", false), leaders = listOf("p"), prefilled = true), grp("g3", m("e", false), leaders = listOf("q"), prefilled = true))
        val p = presentIds(l).toMutableSet()
        assertEquals(emptyList<GroupDiff>(), attendanceDiff(l.take(1), p, emptySet(), mapOf(k("g1") to listOf(u("y"), u("x"))))) // same people, other order: no change
        assertEquals(listOf(GroupDiff(u("g1"), emptyList(), emptyList(), listOf(u("x")))), attendanceDiff(l.take(1), p, emptySet(), mapOf(k("g1") to listOf(u("x")))))
        assertEquals(listOf(GroupDiff(u("g1"), emptyList(), emptyList(), emptyList())), attendanceDiff(l.take(1), p, emptySet(), mapOf(k("g1") to emptyList()))) // clearing a saved list
        p.add(pk("g2", "d"))
        assertEquals(listOf(GroupDiff(u("g2"), listOf(u("d")), emptyList())), attendanceDiff(l, p)) // g2 prefilled: names only, no Leitung; g3 nothing
        assertEquals(emptyList<GroupDiff>(), attendanceDiff(l.takeLast(1), emptySet()))
        assertEquals(listOf(GroupDiff(u("g3"), emptyList(), emptyList(), listOf(u("q")))), attendanceDiff(l.takeLast(1), emptySet(), emptySet(), mapOf(k("g3") to listOf(u("q"))))) // «Leitung bestätigen»
        assertEquals(listOf(GroupDiff(u("g4"), listOf(u("f")), emptyList())), attendanceDiff(listOf(grp("g4", m("f", false), prefilled = true, openSlots = 1)), setOf(pk("g4", "f")))) // only open slots: nothing to confirm
    }

    @Test fun dauerFollowsTheTaetigkeit() {
        assertEquals(null, durationFor(AttendanceKind.Training, 90))
        assertEquals(null, durationFor(AttendanceKind.Lagertag, 240))
        assertEquals(listOf(240, 240, 300), listOf(null, 180, 300).map { durationFor(AttendanceKind.Trainingstag, it) })
        assertEquals(listOf(null, null, 180), listOf(null, 45, 180).map { durationFor(AttendanceKind.Wettkampf, it) })
        assertEquals(listOf("240 Min. · 4 Std.", "180 Min. · 3 Std.", "90 Min. · 1,5 Std."), listOf(240, 180, 90).map(::durationLabel))
    }

    @Test fun lineUnderLeitung() {
        assertEquals("Aus Plan", leaderStatus(grp("g", leaders = listOf("x"), prefilled = true)))
        assertEquals("Leitung offen", leaderStatus(grp("g", leaders = listOf("x"), prefilled = true, openSlots = 1)))
        assertEquals("2 Leitungen offen", leaderStatus(grp("g", openSlots = 2)))
        assertEquals("Gespeichert", leaderStatus(grp("g", leaders = listOf("x"))))
        assertEquals("", leaderStatus(grp("g", startTime = null)))
    }

    @Test fun fahrtenCardEverybodyWhoLeadsAGroupOnceWithTheGroups() {
        val gs = listOf(grp("Tu 3"), grp("Ti 3", leaders = listOf("reto")))
        val names = mapOf(u("marco") to "Marco", u("timo") to "Timo", u("reto") to "Reto")
        assertEquals(
            listOf(FahrtRow(u("marco"), "Marco", "Tu 3, Ti 3"), FahrtRow(u("reto"), "Reto", "Ti 3"), FahrtRow(u("timo"), "Timo", "Tu 3")),
            fahrtRows(gs, mapOf(k("Tu 3") to listOf(u("timo"), u("marco")), k("Ti 3") to listOf(u("reto"), u("marco"))), names),
        )
        assertEquals(listOf(u("reto")), fahrtRows(gs, emptyMap(), names).map { it.id }) // saved leaders when nothing was edited
    }

    @Test fun groupsStillToRecord() {
        val rec = AttendanceDayGroupsInner(emptyList(), false, 0, AttendanceDayGroupsInnerGroup(u("g"), "g", "", TrainingRef(u("t"), "T")), false, false, emptyList(), startTime = "18:00")
        assertEquals(true, needsRecording(rec, false))
        assertEquals(false, needsRecording(rec, true)) // edited here, unsaved
        assertEquals(false, needsRecording(rec.copy(startTime = null), false)) // no plan that day
    }

    @Test fun calendarDayStateMonthGridMonthNames() {
        val d = { open: Int -> AttendanceCalendarDaysInner(java.time.LocalDate.parse("2026-11-10"), 2, open, 2 - open) }
        assertEquals(listOf(DayState.None, DayState.Open, DayState.Tracked, DayState.Planned), listOf(dayState(null, "2026-11-10", "2026-11-20"), dayState(d(1), "2026-11-10", "2026-11-20"), dayState(d(0), "2026-11-10", "2026-11-20"), dayState(d(2), "2026-11-25", "2026-11-20")))
        val g = monthGrid("2026-11") // 1 Nov 2026 is a Sunday
        assertEquals(listOf(36, true, "2026-11-01", "2026-11-30"), listOf(g.size, g.take(6).all { it == null }, g[6], g.last()))
        assertEquals("2027-01", addMonths("2026-12", 1))
        assertEquals("2025-12", addMonths("2026-01", -1))
        assertEquals("November 2026", monthLabel("2026-11"))
    }

    @Test fun saveSummarySaysWhatIsWritten() {
        val l = listOf(grp("Ti 4", m("a", false), m("b", true), leaders = listOf("x", "y"), prefilled = true), grp("Tu 1", m("c", false), leaders = listOf("z")))
        val p = presentIds(l).toMutableSet()
        assertEquals("Keine Änderungen", saveSummary(l, attendanceDiff(l, p), false, false)) // the plan alone is nothing to save
        assertEquals("Ti 4: Leitung bei 1 Gruppe", saveSummary(l, attendanceDiff(l, p, emptySet(), mapOf(k("Ti 4") to listOf(u("x"), u("y")))), false, false))
        p.add(pk("Ti 4", "a"))
        p.add(pk("Tu 1", "c"))
        assertEquals("2 anwesend", saveSummary(l, attendanceDiff(l, p), false, false))
        assertEquals("Tu 1: 1 anwesend · Leitung bei 1 Gruppe · Tätigkeit · Fahrten", saveSummary(l.drop(1), attendanceDiff(l.drop(1), p, emptySet(), mapOf(k("Tu 1") to emptyList())), true, true))
        assertEquals("Keine Änderungen", saveSummary(l, emptyList(), false, false))
        val q = presentIds(l).toMutableSet()
        assertEquals(false, hasEdits(attendanceDiff(l, q), false, false)) // the plan alone is no edit
        assertEquals(listOf(true, true), listOf(hasEdits(attendanceDiff(l, q), true, false), hasEdits(attendanceDiff(l, q), false, true)))
        q.add(pk("Ti 4", "a"))
        assertEquals(true, hasEdits(attendanceDiff(l, q), false, false))
        assertEquals(true, hasEdits(attendanceDiff(l.drop(1), presentIds(l), emptySet(), mapOf(k("Tu 1") to emptyList())), false, false)) // an edited Leitung
        assertEquals(true, hasEdits(attendanceDiff(l, q, emptySet(), mapOf(k("Ti 4") to listOf(u("x"), u("y")))), false, false)) // a confirmed plan Leitung is the user's action
    }

    @Test fun groupStatusOneLineNeverNextToTheKeinTrainingAction() {
        assertEquals(GroupStatus(GroupTone.Done, "✓ Erfasst: 5 von 8 da", false), groupStatus(true, false, 5, 8, false, false))
        assertEquals(GroupStatus(GroupTone.Empty, "Kein Training / niemand da", false), groupStatus(true, true, 0, 8, false, false))
        assertEquals(GroupStatus(GroupTone.None, "", true), groupStatus(true, false, 0, 8, false, false)) // saved with nobody and not marked empty: names not recorded
        assertEquals(GroupStatus(GroupTone.Need, "", true), groupStatus(false, false, 0, 8, false, true))
        assertEquals(GroupStatus(GroupTone.None, "", true), groupStatus(false, false, 0, 8, false, false))
        assertEquals(GroupStatus(GroupTone.Empty, "Kein Training / niemand da", false), groupStatus(true, true, 0, 8, true, false)) // an unsaved Leitung change does not hide it
        assertEquals(GroupStatus(GroupTone.Changed, "3 von 8 da · noch nicht gespeichert", false), groupStatus(true, false, 3, 8, true, false))
    }

    @Test fun nichtErfasstIsSentOnceForAGroupWithNobodyPresentAndShowsAsOwnStatus() {
        val l = listOf(grp("g1", m("a", false)), grp("g2", m("d", false)).copy(skipped = true), grp("g3", m("e", true)))
        val p = presentIds(l)
        val skips = setOf(k("g1"), k("g2"), k("g3"))
        assertEquals(listOf(GroupDiff(u("g1"), emptyList(), emptyList(), skipped = true)), attendanceDiff(l, p, skips = skips)) // g2 already saved, g3 has someone present
        assertEquals("Nicht erfasst", saveSummary(l, attendanceDiff(l, p, skips = skips), false, false).substringAfter(": "))
        assertEquals(GroupStatus(GroupTone.Skipped, "Nicht erfasst: Training fand statt", false), groupStatus(true, false, 0, 8, false, false, skipped = true))
        assertEquals(GroupStatus(GroupTone.Done, "✓ Erfasst: 2 von 8 da", false), groupStatus(true, false, 2, 8, false, false, skipped = true)) // names win
    }

    private val logNames = mapOf(u("u") to "Lea Muster", u("m") to "Marco", u("t") to "Timo")
    private fun logEntry(group: PersonRef? = PersonRef(u("g1"), "Tu 1"), kind: String = "group", present: Int? = null, leaders: List<UUID>? = null, drivers: List<UUID>? = null, empty: Boolean? = null, skipped: Boolean? = null, acting: UUID? = null) =
        AttendanceDayLogInner(java.time.OffsetDateTime.parse("2027-01-05T10:00:00Z"), PersonRef(u("u"), ""), "", group = group, actingPersonId = acting, entryKind = kind, present = present, leaderIds = leaders, driverIds = drivers, empty = empty, skipped = skipped)
    private fun sentence(e: AttendanceDayLogInner) = logSentence(e) { logNames[it] ?: "gelöschte Person" }

    @Test fun attendanceLogInPlainLanguageFromTheStructuredFields() {
        assertEquals("Lea Muster hat Tu 1 erfasst: 12 anwesend", sentence(logEntry(present = 12)))
        assertEquals("Lea Muster hat die Erfassung von Tu 1 aufgehoben", sentence(logEntry(present = 0, empty = false, skipped = false)))
        assertEquals("Lea Muster hat Tu 1 als «Kein Training» erfasst; Lea Muster hat die Leitung von Tu 1 auf Marco, Timo gesetzt", sentence(logEntry(present = 0, empty = true, leaders = listOf(u("t"), u("m")))))
        assertEquals("Lea Muster hat Tu 1 als «Nicht erfasst» markiert", sentence(logEntry(present = 0, skipped = true)))
        assertEquals("Lea Muster hat die Leitung von Tu 1 entfernt", sentence(logEntry(leaders = emptyList())))
        assertEquals("Fahrt: keine Fahrt erfasst", sentence(logEntry(group = null, kind = "drivers", drivers = emptyList())))
        assertEquals("Fahrt: gelöschte Person, Timo", sentence(logEntry(group = null, kind = "drivers", drivers = listOf(u("t"), u("gone")))))
        assertEquals("Lea Muster hat gelöschte Gruppe erfasst: 1 anwesend", sentence(logEntry(group = null, present = 1)))
        assertEquals("Lea Muster hat Tu 1 gespeichert", sentence(logEntry()))
        assertEquals("Lea Muster als Marco hat Tu 1 erfasst: 3 anwesend", sentence(logEntry(present = 3, acting = u("m"))))
    }

    @Test fun relativeTimeAndOpenCountOfADay() {
        assertEquals(listOf("gerade eben", "vor 5 Min.", "vor 6 Std.", "vor 2 Tg."), listOf(relTime(10_000), relTime(5 * 60_000L), relTime(6 * 3_600_000L), relTime(50 * 3_600_000L)))
        val d = { open: Int -> AttendanceCalendarDaysInner(java.time.LocalDate.parse("2026-11-10"), 8, open, 8 - open) }
        assertEquals(listOf("", "2 offen", ""), listOf(openLabel(null), openLabel(d(2)), openLabel(d(0))))
        // «Nur meine Gruppen»: openMine counts, an older server without it falls back to open.
        val m = AttendanceCalendarDaysInner(java.time.LocalDate.parse("2026-11-10"), 8, 5, 3, 1)
        assertEquals(listOf(5, 1, 5, null), listOf(dayFor(m, false)!!.open, dayFor(m, true)!!.open, dayFor(m.copy(openMine = null), true)!!.open, dayFor(null, true)?.open))
        assertEquals("1 offen", openLabel(dayFor(m, true)))
        assertEquals("1 offen", openLabel(dayFor(m.copy(plannedMine = 3), true)))
        assertEquals("1 offen", openLabel(dayFor(m, true))) // an older server without plannedMine
        assertEquals(null, dayFor(m.copy(plannedMine = 0), true)) // none of my groups: no day
    }

    private fun cd(date: String, planned: Int = 1, open: Int = 0) = AttendanceCalendarDaysInner(java.time.LocalDate.parse(date), planned, open, planned - open)

    @Test fun defaultDateTodayWithTrainingElseLatestOpenDayElseToday() {
        assertEquals("2026-11-28", defaultDate(listOf(cd("2026-11-26", 2, 0), cd("2026-11-28", 2, 2)), "2026-11-28"))
        assertEquals("2026-11-26", defaultDate(listOf(cd("2026-11-24", 2, 1), cd("2026-11-26", 2, 2), cd("2026-11-25", 2, 0)), "2026-11-28"))
        assertEquals("2026-11-28", defaultDate(listOf(cd("2026-11-26", 2, 0)), "2026-11-28"))
        assertEquals("2026-11-28", defaultDate(emptyList(), "2026-11-28"))
    }

    @Test fun nearestTrainingClosestDayUpToMaxTieGoesEarlier() {
        assertEquals("2026-11-26", nearestTraining(listOf(cd("2026-11-24"), cd("2026-11-26")), "2026-11-28", "2026-11-28"))
        assertEquals("2026-11-26", nearestTraining(listOf(cd("2026-11-26"), cd("2026-11-30")), "2026-11-28", "2026-11-28"))
        assertEquals("2026-11-24", nearestTraining(listOf(cd("2026-11-24"), cd("2026-11-28", 0), cd("2026-11-30")), "2026-11-28", "2026-11-29"))
        assertEquals(null, nearestTraining(emptyList(), "2026-11-28", "2026-11-28"))
    }

    @Test fun twoSessionsOfOneGroupToggleIndependentlyAndTheSaveNamesTheSession() {
        val l = listOf(grp("g1", m("a", false), sessionId = u("s1"), startTime = "17:00"), grp("g1", m("a", false), sessionId = u("s2"), startTime = "19:00"))
        val p = setOf("${entryKey(l[1])}|${u("a")}") // present in the second session only
        assertEquals(listOf(GroupDiff(u("g1"), listOf(u("a")), emptyList(), sessionId = u("s2"))), attendanceDiff(l, p))
        assertEquals(setOf(presentKey(l[1], u("a"))), presentIds(listOf(l[0], grp("g1", m("a", true), sessionId = u("s2")))))
        val e = setOf(entryKey(l[0]))
        assertEquals(listOf(GroupDiff(u("g1"), emptyList(), emptyList(), empty = true, sessionId = u("s1"))), attendanceDiff(l, emptySet(), e)) // the mark of one session leaves the other alone
    }

    @Test fun readOnlyEntriesNeverEnterTheDiff() {
        val l = listOf(grp("g1", m("a", true), readOnly = true), grp("g2", m("b", false), readOnly = true, leaders = listOf("x"), prefilled = true))
        assertEquals(emptyList<GroupDiff>(), attendanceDiff(l, emptySet(), setOf(k("g1")), mapOf(k("g2") to emptyList()), setOf(k("g2"))))
        assertEquals(emptyList<GroupDiff>(), attendanceDiff(l, setOf(pk("g2", "b"))))
    }

    // The sealed lists of a save (ADR 0020 decision 6): the move rule is applied to the day's entries, as the server does it to its plaintext rows.
    private fun timed(g: AttendanceDayGroupsInner, start: String, end: String) = g.copy(startTime = start, endTime = end)
    private val fakeSeal = { f: ch.getu.app.crypto.Field, row: UUID, v: String -> "${f.table}.${f.column}|$row|$v" }
    private fun ids(vararg n: String) = n.map { u(it) }.sortedBy { it.toString() }

    @Test fun anAddedPersonLeavesOverlappingEntriesAndTheirListsAreSent() {
        val l = listOf(timed(grp("g1", m("a", false), m("b", false)), "18:00", "19:00"), timed(grp("g2", m("a", true), m("c", true)), "18:30", "19:30"), timed(grp("g3", m("a", true)), "19:00", "20:00"))
        val p = presentIds(l) + pk("g1", "a")
        val diff = attendanceDiff(l, p)
        val groups = saveGroups(l, p, diff, { null }, fakeSeal)
        assertEquals(listOf("g1", "g2"), groups.map { g -> l.first { it.group.id == g.groupId }.group.name })
        assertEquals(ids("a"), listsAfter(l, p, diff).first { it.entry.group.name == "g1" }.ids)
        val g2 = groups[1]
        assertEquals(emptyList<UUID>(), g2.added)
        assertEquals("attendance_group.present|${g2.rowId}|[\"${u("c")}\"]", g2.presentCt)
        assertEquals(1, g2.presentCount)
        assertEquals(1, groups[0].presentCount)
    }

    @Test fun theRowsOfTheDayOverlapEverySessionAndReadOnlyEntriesTakeNoPart() {
        val l = listOf(grp("day", m("a", false), startTime = null), timed(grp("s1", m("a", true), m("b", true)), "18:00", "19:00"), timed(grp("s2", m("a", true), readOnly = true), "18:00", "19:00"))
        val p = presentIds(l) + pk("day", "a")
        val lists = listsAfter(l, p, attendanceDiff(l, p))
        assertEquals(listOf("day", "s1"), lists.map { it.entry.group.name })
        assertEquals(ids("b"), lists[1].ids)
    }

    @Test fun markedEntriesSendAnEmptyListAndAClearedEntrySendsCountZero() {
        val l = listOf(grp("g1", m("a", false)), grp("g2", m("b", true)))
        val p = presentIds(l) - pk("g2", "b")
        val none = saveGroups(l, p, attendanceDiff(l, p), { null }, fakeSeal)
        assertEquals(null, none.single().presentCt) // nobody, neither empty nor skipped: not recorded
        assertEquals(0, none.single().presentCount)
        assertTrue(none.single().rowId != null)
        assertEquals(listOf(u("b")), none.single().removed)
        val marked = saveGroups(l, p, attendanceDiff(l, p, empties = setOf(k("g1"))), { null }, fakeSeal)
        assertEquals("attendance_group.present|${marked[0].rowId}|[]", marked[0].presentCt)
        assertEquals(0, marked[0].presentCount)
    }

    @Test fun twoRowCardsOfTheDayDoNotMoveEachOther() {
        val l = listOf(grp("d1", m("a", false), startTime = null), grp("d2", m("a", true), m("b", true), startTime = null))
        val p = presentIds(l) + pk("d1", "a")
        assertEquals(listOf("d1"), listsAfter(l, p, attendanceDiff(l, p)).map { it.entry.group.name })
    }

    @Test fun withoutAKeyOnlyThePlainDeltasGo() {
        val p = presentIds(loaded) + pk("g1", "b")
        val g = saveGroups(loaded, p, attendanceDiff(loaded, p), { null }) { _, _, _ -> null }
        assertEquals(listOf(u("b")), g.single().added)
        assertEquals(null, g.single().presentCt)
        assertEquals(null, g.single().rowId)
    }

    @Test fun newLeaderFunctionComesFromTheCourseOverTheCoachFunction() {
        val l = listOf(grp("g1", m("a", true)).copy(courseFunctions = listOf(AttendanceDayGroupsInnerCourseFunctionsInner(u("y"), u("r"), "hilfsleiter"))))
        val p = presentIds(l)
        val d = attendanceDiff(l, p, leaders = mapOf(k("g1") to listOf(u("y"))))
        val g = saveGroups(l, p, d, { "leiter" }, fakeSeal).single()
        assertTrue(g.leaderFunctions!!.single().functionCt.endsWith("|hilfsleiter"))
    }

    @Test fun aPrefilledLeaderTakesTheCourseOrOwnFunctionNotTheServedOne() {
        val l = listOf(grp("g1", m("a", true), leaders = listOf("x"), prefilled = true))
        val p = presentIds(l)
        val g = saveGroups(l, p, attendanceDiff(l, p, leaders = mapOf(k("g1") to listOf(u("x")))), { "hilfsleiter" }, fakeSeal).single()
        assertTrue(g.leaderFunctions!!.single().functionCt.endsWith("|hilfsleiter"))
    }

    @Test fun leaderFunctionsAreSealedForKeptAndNewLeaders() {
        val l = listOf(grp("g1", m("a", true), leaders = listOf("x")))
        val p = presentIds(l)
        val d = attendanceDiff(l, p, leaders = mapOf(k("g1") to listOf(u("x"), u("y")))) // x kept, y new
        val g = saveGroups(l, p, d, { if (it == u("y")) "hilfsleiter" else null }, fakeSeal).single()
        assertEquals(setOf(u("x"), u("y")), g.leaderFunctions!!.map { it.personId }.toSet())
        assertTrue(g.leaderFunctions.first { it.personId == u("x") }.functionCt.endsWith("|${CoachFunction.leiter}"))
        assertTrue(g.leaderFunctions.first { it.personId == u("y") }.functionCt.endsWith("|hilfsleiter"))
    }

    @Test fun aReloadedDayKeepsTheTogglesMadeHere() {
        // Loaded: a and b present. Here: b off, c on. The other coach's day: a off, b and d present.
        assertEquals(setOf("c", "d"), reapply(setOf("b", "d"), setOf("a", "b"), setOf("a", "c")))
    }

    private fun announced(n: String, absence: String? = null, moved: Boolean = false) = AttendanceDayGroupsInnerMembersInner(u(n), n, false, moved, absence)
    private val announced = listOf(announced("a"), announced("b", "A"), announced("c", "E"), announced("d", "A", moved = true))

    @Test fun allButtonAlleLeavesOutAnnouncedAbsencesAndTurnsIntoKeineOnceAllOthersAreThere() {
        fun ids(vararg n: String) = n.map { u(it) }
        assertEquals(false to ids("a", "c"), allButton(announced) { false })
        assertEquals(true to ids("a", "b", "c"), allButton(announced) { it != u("b") })
        assertEquals(false to emptyList<UUID>(), allButton(listOf(announced[1])) { false })
        assertEquals(true to ids("b"), allButton(listOf(announced[1])) { true })
    }

    @Test fun absenceNoteCountsPerAnswerTheHintAboutAlleOnlyWithSomebodyAbsent() {
        assertEquals("1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.", absenceNote(announced))
        assertEquals("1 eventuell.", absenceNote(listOf(announced[2])))
        assertEquals("", absenceNote(listOf(announced[0])))
    }

    private val holiday = CalendarEntry(UUID(0, 1), LocalDate.parse("2026-12-21"), LocalDate.parse("2027-01-02"), "Weihnachtsferien", true, "holiday")
    private fun gap(group: Long) = TasksAttendanceInner(date = LocalDate.parse("2026-12-21"), group = PersonRef(UUID(1, group), "G"), training = PersonRef(UUID(2, 1), "T"))

    @Test fun openNoteTheHolidayElseTheRecordedOthers() {
        assertEquals("Liegt in den Weihnachtsferien", openNote(holiday, 0))
        assertEquals("Berchtoldstag", openNote(holiday.copy(label = "Berchtoldstag"), 0))
        assertEquals("4 andere Gruppen sind erfasst", openNote(null, 4))
        assertEquals("1 andere Gruppe ist erfasst", openNote(null, 1))
        assertEquals(null, openNote(null, 0))
    }

    @Test fun aKeinTrainingEntryCountsOnlyWhenItCoversTheDayAndEveryListedGroup() {
        val items = listOf(gap(1), gap(2))
        val day = LocalDate.parse("2026-12-21")
        assertEquals(holiday, closedEntry(listOf(holiday), day, items))
        assertEquals(null, closedEntry(listOf(holiday), day.minusDays(1), items))
        assertEquals(null, closedEntry(listOf(holiday.copy(noTraining = false)), day, items))
        assertEquals(null, closedEntry(listOf(holiday.copy(groupIds = listOf(UUID(1, 1)))), day, items))
        assertEquals(null, closedEntry(listOf(holiday.copy(trainingId = UUID(2, 9))), day, items))
        assertEquals(null, closedEntry(listOf(holiday.copy(facilityId = UUID(3, 1))), day, items))
    }
}
