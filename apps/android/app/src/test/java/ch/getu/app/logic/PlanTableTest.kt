package ch.getu.app.logic

import ch.getu.api.models.CoachSlot
import ch.getu.api.models.Day
import ch.getu.api.models.DayCalendarInner
import ch.getu.api.models.GroupSession
import ch.getu.api.models.GroupSessionGroup
import ch.getu.api.models.NamedRef
import ch.getu.api.models.FacilityRef
import ch.getu.api.models.PersonRef
import ch.getu.api.models.Session
import ch.getu.api.models.TrainingRef
import ch.getu.app.logic.TrainingStatus.cancelled
import ch.getu.app.logic.TrainingStatus.planned
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.util.UUID

// Same cases as apps/web/src/planTable.test.ts. The web's string ids ('1', 'gs1', 'me') become UUIDs via u().
class PlanTableTest {
    private fun u(n: Int) = UUID(0, n.toLong())
    private val me = u(99)

    private fun g(id: Int, disciplines: List<String>, slotPerson: UUID? = null, status: String = planned) = GroupSession(
        u(100 + id), GroupSessionGroup(u(id), "Tu $id", "L"), disciplines, status,
        listOf(CoachSlot(u(200 + id), u(100 + id), slotPerson?.let { PersonRef(it, "p") })),
    )
    private fun sess(t: Int, groups: List<GroupSession>, status: String = planned) =
        Session(u(300 + t), TrainingRef(u(t), "T$t"), LocalDate.of(2026, 11, 9), "18:00", "20:00", FacilityRef(u(500), "H"), status, groups)
    private fun day(date: String, sessions: List<Session>, calendar: List<DayCalendarInner> = emptyList()) = Day(LocalDate.parse(date), calendar, emptyList(), sessions, emptyList())
    private fun note(label: String, noTraining: Boolean) = DayCalendarInner(java.util.UUID.randomUUID(), label, noTraining, null, null)

    private val days = listOf(
        day("2026-11-09", listOf(sess(1, listOf(g(1, listOf("BO", "SR"), me), g(2, emptyList()))), sess(2, listOf(g(3, listOf("SR"), null, cancelled))))),
        day("2026-11-10", emptyList(), listOf(note("Ferien", true))),
        day("2026-11-11", emptyList(), listOf(note("Hinweis", false))),
        day("2026-11-16", listOf(sess(1, listOf(g(1, listOf("SR"))), cancelled))),
    )

    @Test fun dayToggleTakesEverySessionNotOver() {
        val now = java.time.LocalDateTime.parse("2026-11-09T12:00")
        val on = sess(1, emptyList())
        val off = sess(2, emptyList(), cancelled)
        val over = sess(3, emptyList()).copy(endTime = "11:00")
        assertEquals(cancelled to listOf(on), dayToggle(listOf(over, on, off), now))
        assertEquals(planned to listOf(off, off), dayToggle(listOf(over, off, off), now))
        assertNull(dayToggle(listOf(over, on), now))
    }

    @Test fun buildTableColumnsCellsClosedDaysWeeks() {
        val t = buildTable(days, "2026-11-12")
        assertEquals(listOf("T1" to listOf("Tu 1", "Tu 2"), "T2" to listOf("Tu 3")), t.trainings.map { it.name to it.groups.map { g -> g.name } })
        assertEquals(listOf("KW 46 · 9.–15. Nov. 2026", "KW 47 · 16.–22. Nov. 2026"), t.weeks.map { it.label })
        val (mon, tue) = t.weeks[0].rows
        assertEquals(2, t.weeks[0].rows.size) // the note-only day has no row
        assertEquals(Cell.Ok(listOf("BO", "SR")), mon.cells[u(1)])
        assertEquals(Cell.Cancelled, mon.cells[u(3)])
        assertEquals("Ferien", tue.closed)
        assertEquals(Cell.Cancelled, t.weeks[1].rows[0].cells[u(1)])
    }

    @Test fun filterDaysByTrainingAndByOwnSlot() {
        assertEquals(listOf(u(2)), filterDays(days, u(2).toString(), me)[0].sessions.map { it.training.id })
        val mine = filterDays(days, "mine", me)
        assertEquals(listOf(u(1)), mine[0].sessions[0].groups.map { it.group.id })
        assertEquals(1, mine[0].sessions.size)
    }

    @Test fun buildTableOrdersTrainingsByStartTimeThenName() {
        val late = sess(2, listOf(g(3, listOf("SR"))))
        val early = sess(1, listOf(g(1, listOf("BO")))).copy(startTime = "17:15")
        assertEquals(listOf("T1", "T2"), buildTable(listOf(day("2026-11-09", listOf(late, early))), "2026-11-12").trainings.map { it.name })
    }

    @Test fun groupsWithoutAnyApparatusPlanStayInTheTable() {
        assertEquals(listOf("Tu 1", "Tu 2"), buildTable(days, "2026-11-12").trainings[0].groups.map { it.name })
        assertEquals(listOf("Tu 2"), buildRotated(listOf(day("2026-11-09", listOf(sess(1, listOf(g(2, emptyList())))))), "2026-11-12", me).trainings[0].groups.map { it.name })
    }

    @Test fun tableRangeSpansThisAndNextWeek() = assertEquals("KW 48–49 · 23. Nov.–6. Dez.", tableRange("2026-11-27"))

    @Test fun namesCompareNumerically() = assertTrue(naturalCompare("Ti 2", "Ti 10") < 0)

    @Test fun buildRotatedGroupsWithACellPerDateOwnGroupsTimeLabel() {
        val r = buildRotated(days, "2026-11-12", me)
        assertEquals(listOf(RotWeek("KW 46", 2), RotWeek("KW 47", 1)), r.weeks)
        assertEquals(listOf("2026-11-09", "2026-11-10", "2026-11-16"), r.dates.map { it.date })
        assertEquals("Ferien", r.dates[1].closed)
        assertEquals(listOf(Triple("T1", "Mo 18:00–20:00", listOf("Tu 1", "Tu 2")), Triple("T2", "Mo 18:00–20:00", listOf("Tu 3"))), r.trainings.map { Triple(it.name, it.time, it.groups.map { g -> g.name }) })
        val tu1 = r.trainings[0].groups[0].cells
        assertEquals(listOf(Cell.Ok(listOf("BO", "SR")).javaClass, Cell.None.javaClass, Cell.Cancelled.javaClass), tu1.map { it.cell.javaClass })
        assertEquals(u(101), tu1[0].gsId)
        assertTrue(tu1[0].mine)
        assertEquals(listOf(listOf(u(1))), buildRotated(days, "2026-11-12", me, true).trainings.map { x -> x.groups.map { it.id } })
    }

    @Test fun buildRotatedDifferingWeekdaysShowTheWeekday() {
        val fri = sess(1, listOf(g(1, listOf("BO")))).copy(startTime = "17:15", endTime = "18:45")
        val r = buildRotated(listOf(day("2026-11-09", listOf(sess(1, listOf(g(1, listOf("BO")))))), day("2026-11-13", listOf(fri))), "2026-11-12", me)
        assertEquals("Mo 18:00–20:00 · Fr 17:15–18:45", r.trainings[0].time)
    }

    @Test fun nextTrainingFirstOwnPlannedSessionFromToday() {
        val d = listOf(day("2026-11-09", listOf(sess(1, listOf(g(1, emptyList(), me))))), day("2026-11-16", listOf(sess(1, listOf(g(1, emptyList(), me, cancelled))))), day("2026-11-20", listOf(sess(1, listOf(g(1, emptyList(), me))))))
        assertEquals("2026-11-20", nextTraining(d, "2026-11-12", me)?.day?.date.toString())
        assertEquals("2026-11-09", nextTraining(d, "2026-11-09", me)?.day?.date.toString())
        assertNull(nextTraining(d, "2026-11-12", u(97)))
    }

    @Test fun canTakeOpenSlotNoOwnSlotInAnOverlappingSessionThatDay() {
        val open = sess(1, listOf(g(1, emptyList())))
        val own = sess(2, listOf(g(2, emptyList(), me)))
        val later = sess(3, listOf(g(3, emptyList(), me))).copy(startTime = "20:00", endTime = "21:00") // touches, does not overlap
        val gs = open.groups[0]
        assertTrue(canTake(day("2026-11-09", listOf(open)), open, gs, me))
        assertTrue(canTake(day("2026-11-09", listOf(open, later)), open, gs, me))
        assertFalse(canTake(day("2026-11-09", listOf(open, own)), open, gs, me))
        assertFalse(canTake(day("2026-11-09", listOf(sess(1, listOf(g(1, emptyList(), me))))), open, gs, me)) // same session
        assertTrue(canTake(day("2026-11-09", listOf(sess(1, listOf(g(1, emptyList(), u(98)))))), open, open.groups[0], me))
        assertFalse(canTake(day("2026-11-09", listOf(open)), open, gs.copy(slots = listOf(gs.slots[0].copy(person = PersonRef(u(98), "x")))), me)) // nothing open
    }

    @Test fun nextTrainingDayFirstDateFromTodayWithAPlannedGroupNotCancelledEvenWithoutOwnSlot() {
        assertNull(nextTrainingDay(days, "2026-11-10")) // 16.11. is cancelled
        val r2 = nextTrainingDay(days, "2026-11-09")!!
        assertEquals("2026-11-09", r2.day.date.toString())
        assertEquals(listOf("Tu 1", "Tu 2"), r2.rows.map { it.group.group.name })
        assertNull(nextTrainingDay(days, "2026-11-17"))
    }

    @Test fun myUpcomingOnlyOwnSessionsFromNowOn() {
        assertEquals(1, myUpcoming(days, "2026-11-09", me).size)
        assertEquals(emptyList<Upcoming>(), myUpcoming(days, "2026-11-10", me))
    }

    @Test fun apparatusNameKnowsTheSixCodesInAnyCaseAndNothingElse() {
        assertEquals(listOf("Barren", "Reck", "Boden", "Schaukelringe", "Sprung", "Schulstufenbarren"), listOf("Ba", "RE", "bo", "SR", "Sp", "SSB").map { apparatusName(it) })
        assertEquals(null, apparatusName("K1-P"))
    }

    @Test fun calendarTextTheLabelAloneTheSkippedGroupsOrTheGroupsOfANote() {
        val groups = listOf("A", "B")
        assertEquals("Ferien", calendarText("Ferien", true, emptyList()))
        assertEquals("Ferien: kein Training für A, B", calendarText("Ferien", true, groups))
        assertEquals("Besuch (A, B)", calendarText("Besuch", false, groups))
    }

    @Test fun buildTableAnEntryForSingleGroupsIsANoteOnADayWithTrainingAndNamesTheGroupsOnADayWithout() {
        val c = note("Ferien", true).copy(groups = listOf(NamedRef(u(2), "Tu 2")))
        val rows = buildTable(listOf(day("2026-11-09", listOf(sess(1, listOf(g(1, listOf("BO"))))), listOf(c)), day("2026-11-10", emptyList(), listOf(c))), "2026-11-12").weeks[0].rows
        assertEquals(listOf("Ferien: kein Training für Tu 2"), rows[0].notes)
        assertNull(rows[0].closed)
        assertEquals("Ferien: kein Training für Tu 2", rows[1].closed)
    }

    @Test fun closedDayPrefersTheWholeDayEntry() {
        val group = note("Lager", true).copy(groups = listOf(NamedRef(u(2), "Tu 2")))
        val rows = buildTable(listOf(day("2026-11-10", emptyList(), listOf(group, note("Schulferien", true)))), "2026-11-12").weeks[0].rows
        assertEquals("Schulferien", rows[0].closed)
    }
}
