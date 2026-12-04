package ch.getu.app.logic

import ch.getu.api.models.Group
import ch.getu.api.models.HallRef
import ch.getu.api.models.Training
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingTime
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.UUID

// Same cases as apps/web/src/rules.test.ts.
class RulesTest {
    private val id = UUID.nameUUIDFromBytes("x".toByteArray())
    private fun time(weekday: Int, hall: String) = TrainingTime(id, id, weekday, "18:00", "20:00", HallRef(id, hall))
    private fun t(times: List<TrainingTime>, groups: Int = 3) =
        Training(id, "T", TrainingColor.petrol, 0, false, times, List(groups) { Group(id, id, "", "", 1, emptyList(), 0, 0, false, 0, emptyList()) })

    @Test fun trainingSummary() {
        assertEquals("Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen", trainingSummary(t(listOf(time(5, "Turnhalle"), time(1, "Turnhalle")))))
        assertEquals("Keine Trainingszeiten · 1 Gruppe", trainingSummary(t(emptyList(), 1)))
    }
}
