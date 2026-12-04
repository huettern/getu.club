package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import ch.getu.api.models.Day
import ch.getu.api.models.HallRef
import ch.getu.api.models.Session
import ch.getu.api.models.SessionBaseTraining
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingStatus
import ch.getu.api.models.TrainingStatus.cancelled
import ch.getu.api.models.TrainingStatus.planned
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.UUID

// Same cases as apps/web/src/dates.test.ts.
class DatesTest {
    @Test fun dateHelpers() {
        assertEquals("2026-10-26", addDays("2026-10-25", 1)) // across the DST change
        assertEquals("2027-01-01", addDays("2026-12-31", 1))
        assertEquals("2026-11-09", mondayOf("2026-11-15")) // Sunday
        assertEquals("2026-11-09", mondayOf("2026-11-09"))
        assertEquals("Fr, 13. Nov.", formatDay("2026-11-13"))
    }

    @Test fun seasonEndIsTheNext31JulyWithinTheApiLimit() {
        assertEquals("2027-07-31", seasonEnd("2026-11-28", "2026-11-30"))
        assertEquals("2027-08-02", seasonEnd("2027-07-31", "2027-08-02")) // never before from
        assertEquals("2027-07-31", seasonEnd("2027-07-31", "2027-07-26")) // on the day itself
        assertEquals("2028-07-31", seasonEnd("2027-08-01", "2027-08-02"))
        assertEquals("2026-07-31", seasonEnd("2026-01-10", "2026-01-12"))
        assertEquals("2027-07-31", seasonEnd("2026-08-01", "2026-08-03"))
        assertEquals("2027-01-01", seasonEnd("2026-12-28", "2026-01-01")) // capped to 365 days after from
    }

    @Test fun trainingDatesKeepsPlannedDaysOnlyCapped() {
        fun s(status: TrainingStatus) = Session(UUID(0, 1), SessionBaseTraining(UUID(0, 2), "T", TrainingColor.petrol), LocalDate.of(2026, 11, 9), "18:00", "20:00", HallRef(UUID(0, 3), "H"), status, emptyList())
        fun d(date: String, vararg st: TrainingStatus) = Day(LocalDate.parse(date), emptyList(), emptyList(), st.map(::s), emptyList())
        val days = listOf(d("2026-11-09", planned), d("2026-11-10"), d("2026-11-11", cancelled), d("2026-11-13", cancelled, planned), d("2026-11-16", planned))
        assertEquals(listOf("2026-11-09", "2026-11-13", "2026-11-16"), trainingDates(days, 8))
        assertEquals(listOf("2026-11-09", "2026-11-13"), trainingDates(days, 2))
        assertEquals(emptyList<String>(), trainingDates(emptyList(), 8))
    }

    @Test fun groupByDateKeepsOrder() =
        assertEquals(listOf("a" to listOf("a", "a"), "b" to listOf("b")), groupByDate(listOf("a", "b", "a")) { it })

    @Test fun isoWeekAndRange() {
        assertEquals(46, isoWeek("2026-11-09"))
        assertEquals(53, isoWeek("2027-01-01"))
        assertEquals("9.–15. Nov. 2026", formatWeek("2026-11-09"))
        assertEquals("30. Nov.–6. Dez. 2026", formatWeek("2026-11-30"))
        assertEquals("28. Dez. 2026–3. Jan. 2027", formatWeek("2026-12-28"))
    }

    @Test fun releaseDeadlineIs48HoursBeforeTheStart() {
        assertEquals("Mi, 11. Nov., 18:00", releaseDeadline("2026-11-13", "18:00"))
        assertTrue(canRelease("2026-11-13", "18:00", LocalDateTime.parse("2026-11-11T17:59:00")))
        assertFalse(canRelease("2026-11-13", "18:00", LocalDateTime.parse("2026-11-11T18:01:00")))
    }

    @Test fun foldDates7DaysOpen7FoldedRestLater() {
        val f = foldDates(listOf("2026-11-12", "2026-11-18", "2026-11-19", "2026-11-25", "2026-11-26", "2027-01-05"), "2026-11-12")
        assertEquals(Folded(listOf("2026-11-12", "2026-11-18"), listOf("2026-11-19", "2026-11-25"), listOf("2026-11-26", "2027-01-05")), f)
    }
}
