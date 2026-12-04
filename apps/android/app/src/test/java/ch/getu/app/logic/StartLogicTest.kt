package ch.getu.app.logic

import ch.getu.api.models.CoachSlot
import ch.getu.api.models.Day
import ch.getu.api.models.GroupSession
import ch.getu.api.models.GroupSessionGroup
import ch.getu.api.models.HallRef
import ch.getu.api.models.PersonRef
import ch.getu.api.models.Session
import ch.getu.api.models.SessionBaseTraining
import ch.getu.api.models.TasksAttendanceInner
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingStatus.planned
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.util.UUID

// Same cases as apps/web/src/startLogic.test.ts.
class StartLogicTest {
    private fun u(n: Int) = UUID(0, n.toLong())
    private val me = u(99)
    private fun slot(p: UUID? = null) = CoachSlot(u(1), u(2), null, p?.let { PersonRef(it, if (it == me) "me" else "Marco") })
    private fun g(id: Int, vararg slots: CoachSlot) = GroupSession(u(100 + id), GroupSessionGroup(u(id), "Tu $id", "L"), emptyList(), planned, slots.toList())

    @Test fun phaseOfStartRunsEndIsOverOtherDays() {
        fun p(d: String, t: String) = phaseOf("2026-11-12", "18:00", "20:00", d, t)
        assertEquals(Phase.Upcoming, p("2026-11-12", "17:59"))
        assertEquals(Phase.Running, p("2026-11-12", "18:00"))
        assertEquals(Phase.Running, p("2026-11-12", "19:59"))
        assertEquals(Phase.Over, p("2026-11-12", "20:00"))
        assertEquals(Phase.Upcoming, p("2026-11-11", "23:00"))
        assertEquals(Phase.Over, p("2026-11-13", "00:00"))
    }

    @Test fun nextLabelByPhase() {
        assertEquals("Nächstes Training · heute", nextLabel(Phase.Upcoming, true, true))
        assertEquals("Nächstes Training", nextLabel(Phase.Upcoming, false, true))
        assertEquals("Läuft gerade", nextLabel(Phase.Running, true, true))
        assertEquals("Vorbei – Anwesenheit erfassen", nextLabel(Phase.Over, true, true))
        assertEquals("Vorbei", nextLabel(Phase.Over, true, false))
    }

    @Test fun groupGapsMineFirstWithinADateOnlyMineFilters() {
        fun t(date: String, id: Int, mine: Boolean?) = TasksAttendanceInner(LocalDate.parse(date), PersonRef(u(id), "$id"), PersonRef(u(7), "t"), mine)
        val gaps = listOf(t("2026-11-17", 2, false), t("2026-11-17", 1, true), t("2026-11-16", 2, null))
        assertEquals(listOf("2026-11-17" to listOf(u(1), u(2)), "2026-11-16" to listOf(u(2))), groupGaps(gaps, false).map { (d, l) -> d to l.map { it.group.id } })
        assertEquals(listOf("2026-11-17" to 1), groupGaps(gaps, true).map { (d, l) -> d to l.size })
    }

    @Test fun coachPartsDuNamesOpenCountNone() {
        assertEquals(CoachParts(listOf("Du", "Marco"), 1), coachParts(g(1, slot(me), slot(u(5)), slot()), me))
        assertEquals(CoachParts(emptyList(), 0), coachParts(g(1), me))
    }

    @Test fun startGroupLabelNameAndLevel() {
        assertEquals("Tu 1 – K5", startGroupLabel("Tu 1", "K5"))
        assertEquals("Tu 1", startGroupLabel("Tu 1", ""))
    }

    @Test fun slotGroupsOneEntryPerConsecutiveTimeSlot() {
        val out = slotGroups(listOf("18:00–20:00" to "a", "18:00–20:00" to "b", "20:00–21:00" to "c")) { it.first }
        assertEquals(listOf("18:00–20:00" to listOf("a", "b"), "20:00–21:00" to listOf("c")), out.map { (t, l) -> t to l.map { it.second } })
    }

    @Test fun canUndoOnlyMoreThan48HBeforeTheStart() {
        val now = java.time.LocalDateTime.parse("2026-11-10T18:00:00")
        assertEquals(true, canUndo("2026-11-12", "18:01", now))
        assertEquals(false, canUndo("2026-11-12", "18:00", now))
        assertEquals(false, canUndo("2026-11-11", "10:00", now))
    }
}
