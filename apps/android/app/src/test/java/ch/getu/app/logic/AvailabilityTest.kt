package ch.getu.app.logic

import ch.getu.app.logic.AbsenceKind.A
import ch.getu.app.logic.AbsenceKind.E
import ch.getu.app.logic.AbsenceKind.P
import org.junit.Assert.assertEquals
import org.junit.Test

// Same cases as apps/web/src/availability.test.ts.
class AvailabilityTest {
    @Test fun nextAnswerTappingTheSelectedOneClears() {
        assertEquals(null, nextAnswer(A, A))
        assertEquals(E, nextAnswer(A, E))
        assertEquals(P, nextAnswer(null, P))
    }

    @Test fun rangeErrorAndMessage() {
        assertEquals("Wähle Von und Bis.", rangeError("", "2026-12-01"))
        assertEquals("Bis liegt vor Von.", rangeError("2026-12-02", "2026-12-01"))
        assertEquals(null, rangeError("2026-12-01", "2026-12-01"))
        assertEquals(null, rangeError("2026-01-01", "2027-01-01"))
        assertEquals("Höchstens 366 Tage.", rangeError("2026-01-01", "2027-01-02"))
        assertEquals("Abwesend gesetzt für 1 Tag. 1 Training freigegeben.", rangeMessage(1, 1))
        assertEquals("Abwesend gesetzt für 14 Tage. 0 Trainings freigegeben.", rangeMessage(14, 0))
    }

    @Test fun deadlineTodayMarksAReleaseDeadlineThatFallsOnToday() {
        assertEquals("heute bis 18:00", deadlineToday("2026-11-30", "18:00", "2026-11-28"))
        assertEquals(null, deadlineToday("2026-12-01", "18:00", "2026-11-28"))
        assertEquals(null, deadlineToday("2026-11-29", "18:00", "2026-11-28"))
    }

    @Test fun leadsOnAssignedInAPlannedGroupSessionOfTheDay() {
        val me = java.util.UUID(0, 1)
        fun day(st: String, gst: String, id: java.util.UUID): ch.getu.api.models.Day {
            val gs = ch.getu.api.models.GroupSession(
                java.util.UUID(0, 2), ch.getu.api.models.GroupSessionGroup(java.util.UUID(0, 3), "G", "L"), emptyList(), gst,
                listOf(ch.getu.api.models.CoachSlot(java.util.UUID(0, 4), java.util.UUID(0, 2), ch.getu.api.models.PersonRef(id, "p")), ch.getu.api.models.CoachSlot(java.util.UUID(0, 5), java.util.UUID(0, 2))),
            )
            val s = ch.getu.api.models.Session(
                java.util.UUID(0, 6), ch.getu.api.models.TrainingRef(java.util.UUID(0, 7), "T"), java.time.LocalDate.of(2026, 11, 9), "18:00", "20:00",
                ch.getu.api.models.FacilityRef(java.util.UUID(0, 8), "H"), st, listOf(gs),
            )
            return ch.getu.api.models.Day(java.time.LocalDate.of(2026, 11, 9), emptyList(), emptyList(), listOf(s), emptyList())
        }
        val p = ch.getu.app.logic.TrainingStatus.planned
        val c = ch.getu.app.logic.TrainingStatus.cancelled
        assertEquals(listOf("G"), leadsOn(day(p, p, me), me))
        assertEquals(emptyList<String>(), leadsOn(day(p, p, java.util.UUID(0, 9)), me))
        assertEquals(emptyList<String>(), leadsOn(day(c, p, me), me))
        assertEquals(emptyList<String>(), leadsOn(day(p, c, me), me))
        assertEquals(emptyList<String>(), leadsOn(null, me))
    }

    @Test fun answersAreDaEventuellAbwesend() {
        assertEquals(listOf(P to "Da", E to "Eventuell", A to "Abwesend"), ANSWERS)
    }

    @Test fun givingUpASlotAsksAndThenSaysItIsOpen() {
        assertEquals("Du leitest Tu 1. Der Platz wird frei.", giveUpQuestion(listOf("Tu 1")))
        assertEquals("Du leitest Tu 1, Tu 2. Die Plätze werden frei.", giveUpQuestion(listOf("Tu 1", "Tu 2")))
        assertEquals("Du leitest Tu 1", dayLine(listOf("Tu 1"), emptyList()))
        assertEquals("Tu 1 ist wieder offen", dayLine(emptyList(), listOf("Tu 1")))
        assertEquals("Kein Einsatz", dayLine(emptyList(), emptyList()))
    }
}
