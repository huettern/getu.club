package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime

class LeiterplanungTest {
    @Test fun weekLabelFollowsTheCalendarWeekNotTheSevenDayWindow() {
        assertEquals("Diese Woche", weekLabel("2026-11-27", "2026-11-27"))
        assertEquals("Nächste Woche", weekLabel("2026-11-30", "2026-11-27")) // KW 49
        assertEquals("KW 50", weekLabel("2026-12-07", "2026-11-27"))
    }

    @Test fun hasEndedComparesTheEndTime() {
        assertTrue(hasEnded("2026-11-27", "20:00", LocalDateTime.parse("2026-11-27T20:00:00")))
        assertFalse(hasEnded("2026-11-27", "20:00", LocalDateTime.parse("2026-11-27T19:59:00")))
    }

    @Test fun conflictQuestion() = assertEquals("Du leitest gleichzeitig Ti 4 – trotzdem übernehmen?", conflictQuestion("Ti 4"))

    @Test fun untilWarningAndError() {
        assertEquals("Leitung nur bis 19:15", untilWarning("19:15", "20:00"))
        assertEquals(listOf(null, null), listOf(untilWarning("20:00", "20:00"), untilWarning(null, "20:00")))
        assertEquals(null, untilError("19:15", "18:00", "20:00"))
        assertEquals("Zwischen 18:00 und 20:00 Uhr.", untilError("18:00", "18:00", "20:00"))
        assertEquals("Zwischen 18:00 und 20:00 Uhr.", untilError("20:00", "18:00", "20:00"))
    }

    @Test fun coLeadersLineNamesTheOtherLeaders() {
        fun slot(n: String?) = ch.getu.api.models.CoachSlot(java.util.UUID.randomUUID(), java.util.UUID.randomUUID(), null, n?.let { ch.getu.api.models.PersonRef(java.util.UUID.randomUUID(), it) })
        assertEquals("Mit Lea", coLeadersLine(listOf(slot("Lea"), slot(null))))
        assertEquals("Mit Lea, Ben", coLeadersLine(listOf(slot("Lea"), slot("Ben"), slot(null))))
        assertEquals("Sonst niemand eingeteilt", coLeadersLine(listOf(slot(null))))
    }

    @Test fun oneDayInRangeIsOpenOnLoadAndAToggleFoldsIt() = assertEquals(listOf(true, false, false, true), listOf(isOpen(1, false), isOpen(1, true), isOpen(5, false), isOpen(5, true)))
    @Test fun expandAllUpToThreeDays() = assertEquals(listOf(true, true, false), listOf(0, 3, 4).map { expandAll(it) })
}
