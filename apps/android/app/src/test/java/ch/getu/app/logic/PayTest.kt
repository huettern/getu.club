package ch.getu.app.logic

import ch.getu.api.models.AttendanceKind
import ch.getu.api.models.Einsatz
import ch.getu.api.models.PersonRef
import ch.getu.api.models.Season
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.util.UUID

// Same cases as apps/web/src/pay.test.ts.
class PayTest {
    private fun e(date: String, kind: AttendanceKind = AttendanceKind.Training, time: String? = "18:00", dur: Int? = 120) =
        Einsatz(LocalDate.parse(date), kind, time, dur, listOf(PersonRef(UUID.randomUUID(), "Tu 1")), Einsatz.Function.leiter, false)

    @Test fun seasonContainingADate() {
        assertEquals(SeasonSpan(2026, "2026-08-01", "2027-07-31", "2026/27"), seasonOf(DEFAULT_SEASON, "2026-11-27"))
        assertEquals(2026, seasonOf(DEFAULT_SEASON, "2027-07-31").year)
        assertEquals(2027, seasonOf(DEFAULT_SEASON, "2027-08-01").year)
        assertEquals(SeasonSpan(2025, "2025-08-01", "2026-07-31", "2025/26"), seasonOf(DEFAULT_SEASON, "2026-01-02"))
        seasonOf(Season(9, 15), "2026-09-14").let { assertEquals("2025-09-15", it.from); assertEquals("2026-09-14", it.to) }
        seasonOf(Season(1, 1), "2026-11-27").let { assertEquals("2026-01-01", it.from); assertEquals("2026-12-31", it.to); assertEquals("2026", it.label) }
        assertEquals("2099/00", seasonStarting(DEFAULT_SEASON, 2099).label)
    }

    @Test fun period() {
        val now = "2026-11-27"
        val p = initialPeriod(DEFAULT_SEASON, now)
        assertEquals(Resolved("2026-08-01", "2027-07-31", "Saison 2026/27", "1. Aug. 2026 – 31. Juli 2027"), resolve(p, DEFAULT_SEASON))
        val y = withKind(p, PeriodKind.year, DEFAULT_SEASON, now)
        resolve(y, DEFAULT_SEASON).let { assertEquals("2026-01-01", it.from); assertEquals("2026-12-31", it.to); assertEquals("Jahr 2026", it.label) }
        assertEquals("2025-01-01", resolve(y.copy(year = 2025), DEFAULT_SEASON).from)
        val c = withKind(p, PeriodKind.custom, DEFAULT_SEASON, now)
        resolve(c, DEFAULT_SEASON).let { assertEquals("2026-08-01", it.from); assertEquals(now, it.to); assertEquals("1. Aug. 2026 – 27. Nov. 2026", it.label) }
        assertEquals(2026, withKind(c, PeriodKind.season, DEFAULT_SEASON, "2027-02-01").year)
        assertEquals(listOf("2026" to "2026/27", "2025" to "2025/26", "2024" to "2024/25", "2023" to "2023/24", "2022" to "2022/23"), seasonOptions(DEFAULT_SEASON, now))
        assertEquals("2026" to "2026", yearOptions(now)[0])
        assertTrue(validRange("2026-01-01", "2026-01-01"))
        assertFalse(validRange("2026-01-02", "2026-01-01"))
        assertFalse(validRange("2025-01-01", "2026-02-05")) // 400 days or more
        assertTrue(validRange("2025-01-01", "2026-02-03"))
        assertEquals("Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.", seasonLine(DEFAULT_SEASON, now))
    }

    @Test fun moneyAndFormula() {
        assertEquals("3'000.00", chf(3000.0))
        assertEquals("605.00", chf(605.0))
        assertEquals("1'234'567.50", chf(1234567.5))
        assertEquals("0.00", chf(0.0))
        assertEquals("18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00", formula(18, 3, 1, 30.0, 15.0, 20.0, 605.0))
        assertEquals("22 × 15.00 + 2 Fahrten × 20.00 = CHF 370.00", formula(0, 22, 2, 30.0, 15.0, 20.0, 370.0))
        assertEquals("Keine Einsätze = CHF 0.00", formula(0, 0, 0, 30.0, 15.0, 20.0, 0.0))
        assertEquals(30.0, parseRate("30")!!, 0.0)
        assertEquals(15.5, parseRate(" 15,5 ")!!, 0.0)
        assertNull(parseRate("1.005"))
        assertNull(parseRate("-1"))
        assertNull(parseRate(""))
        assertNull(parseRate("100000.01"))
    }

    @Test fun oneLinePerEinsatz() {
        assertEquals("18:00–20:00", einsatzWhen(e("2026-11-20")))
        assertEquals("23:30–01:00", einsatzWhen(e("2026-11-20", time = "23:30", dur = 90)))
        assertEquals("ohne Zeit", einsatzWhen(e("2026-11-20", time = null, dur = null)))
        assertEquals("180 Min.", einsatzWhen(e("2026-11-21", AttendanceKind.Wettkampf, null, 180)))
        assertEquals("ohne Dauer", einsatzWhen(e("2026-10-04", AttendanceKind.Wettkampf, null, null)))
        assertEquals("ganzer Tag", einsatzWhen(e("2026-10-04", AttendanceKind.Lagertag, null, null)))
        assertEquals("Sa, 21. Nov. 2026", einsatzDay("2026-11-21"))
        val g = byMonth(listOf(e("2026-10-16"), e("2026-11-13"), e("2026-11-18", time = "17:15"), e("2026-11-18"), e("2026-10-04")))
        assertEquals(listOf("November 2026", "Oktober 2026"), g.map { it.first })
        assertEquals(listOf("2026-11-18 18:00", "2026-11-18 17:15", "2026-11-13 18:00"), g[0].second.map { "${it.date} ${it.time}" })
        assertEquals(listOf("2026-10-16 18:00", "2026-10-04 18:00"), g[1].second.map { "${it.date} ${it.time}" })
    }
}
