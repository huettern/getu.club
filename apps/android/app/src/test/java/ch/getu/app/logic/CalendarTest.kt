package ch.getu.app.logic

import ch.getu.api.models.CalendarEntry
import ch.getu.api.models.CalendarKind
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.util.UUID

// Same cases as apps/web/src/calendar.test.ts.
class CalendarTest {
    private val t = UUID.nameUUIDFromBytes("1".toByteArray())
    private val h = UUID.nameUUIDFromBytes("2".toByteArray())

    @Test fun scopeEncodingRoundTripsAndClearsTheOtherId() {
        for (v in listOf("all", "t:$t", "h:$h")) assertEquals(v, scopeBody(v).let { scopeValue(it.first, it.second) })
        assertEquals(null to h, scopeBody("h:$h"))
        assertEquals(null to null, scopeBody("all"))
    }

    @Test fun periodAndKindFilters() {
        fun e(to: String, kind: CalendarKind) = CalendarEntry(t, LocalDate.parse(to), LocalDate.parse(to), "", false, null, null, kind)
        val l = listOf(e("2026-01-01", CalendarKind.event), e("2026-06-01", CalendarKind.event), e("2026-06-02", CalendarKind.hall_closed))
        assertEquals(2, filterEntries(l, Period.upcoming, null, "2026-06-01").size)
        assertEquals(1, filterEntries(l, Period.past, null, "2026-06-01").size)
        assertEquals(1, filterEntries(l, Period.all, CalendarKind.hall_closed, "2026-06-01").size)
    }

    @Test fun holidaysDefaultToNoTraining() {
        assertEquals(true, defaultNoTraining(CalendarKind.school_holidays))
        assertEquals(true, defaultNoTraining(CalendarKind.public_holiday))
        assertEquals(false, defaultNoTraining(CalendarKind.event))
    }
}
