package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Same cases as apps/web/src/jsCourse.test.ts.
class JsCourseTest {
    @Test fun findsTheSeasonAroundADay() {
        assertEquals(SeasonRange("2026-08-01", "2027-07-31", "2026/27"), seasonRange(8, 1, "2026-11-27"))
        assertEquals(SeasonRange("2025-08-01", "2026-07-31", "2025/26"), seasonRange(8, 1, "2026-07-31"))
        assertEquals("2026-08-01", seasonRange(8, 1, "2026-08-01").start)
        assertEquals(SeasonRange("2026-01-01", "2026-12-31", "2026"), seasonRange(1, 1, "2026-11-27"))
        assertEquals(SeasonRange("2025-09-15", "2026-09-14", "2025/26"), seasonRange(9, 15, "2026-03-01"))
    }

    @Test fun wordsTheSeasonLineAndTheDefaults() {
        assertEquals("Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.", seasonText(8, 1, "2026-11-27"))
        assertEquals("2026-08-01" to "2027-07-31", newCourseDefaults(8, 1, "2026-11-27"))
    }

    @Test fun wordsTheCountsAndTheTiles() {
        assertEquals("34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen", countsLine(34, 6, 36, 5))
        assertEquals("1 Tag · 1 Gruppe · 1 Turner:in · 1 Leitung", countsLine(1, 1, 1, 1))
        assertEquals(listOf(28 to "Trainings", 3 to "Wettkämpfe", 2 to "Trainingstage", 1 to "Lagertag"), kindTiles(28, 3, 2, 1))
        assertEquals(listOf(2 to "Lagertage"), kindTiles(0, 0, 0, 2))
    }

    @Test fun listsDatesWithTheYearOnce() {
        assertEquals("Mi, 18. Nov. 2026", dateList(listOf("2026-11-18")))
        assertEquals("Di, 3. Nov. und Fr, 6. Nov. 2026", dateList(listOf("2026-11-03", "2026-11-06")))
        assertEquals("Di, 3. Nov., Fr, 6. Nov. und Di, 10. Nov. 2026", dateList(listOf("2026-11-03", "2026-11-06", "2026-11-10")))
        assertEquals("Di, 29. Dez. 2026 und Di, 5. Jan. 2027", dateList(listOf("2026-12-29", "2027-01-05")))
    }

    @Test fun wordsTheWarningsAndWhereTheyLink() {
        assertEquals("Patrick, Larissa: keine J+S-Nummer, werden weggelassen.", jsWarningText("no_number", emptyList(), null, listOf("Patrick", "Larissa")))
        assertNull(warningDate("no_number", emptyList()))
        assertEquals("Mi, 18. Nov. 2026 · Ti 4: keine Leitung erfasst.", jsWarningText("no_leader", listOf("2026-11-18"), "Ti 4", emptyList()))
        assertEquals("2026-11-18", warningDate("no_leader", listOf("2026-11-18")))
        assertEquals("Di, 3. Nov. und Fr, 6. Nov. 2026 · Tu 2: Training laut Plan, keine Anwesenheit erfasst.", jsWarningText("not_recorded", listOf("2026-11-03", "2026-11-06"), "Tu 2", emptyList()))
    }

    @Test fun wordsTheStatusAndThePeopleLine() {
        assertEquals("5 fehlen", courseStatus(5))
        assertEquals("Vollständig", courseStatus(0))
        assertEquals("41 Personen · 5 Nummern fehlen", peopleHead(41, 5))
        assertEquals("1 Person · 1 Nummer fehlt", peopleHead(1, 1))
        assertEquals("15 Personen · alle Nummern vorhanden", peopleHead(15, 0))
    }

    @Test fun checksANumberBeforeSaving() {
        assertEquals("", numberError(""))
        assertEquals("", numberError(" 1234567 "))
        assertEquals("4 bis 10 Ziffern.", numberError("12345678901"))
        assertEquals("4 bis 10 Ziffern.", numberError("123"))
        assertEquals("4 bis 10 Ziffern.", numberError("12a45"))
    }

    @Test fun boundsAnExport() {
        assertEquals("2026-08-01" to "2026-11-27", exportBounds("2026-08-01", "2027-07-31", "2026-11-27"))
        assertEquals("2026-08-01" to "2027-07-31", exportBounds("2026-08-01", "2027-07-31", "2028-01-01"))
        val c = "2026-08-01" to "2027-07-31"
        assertEquals("", exportRangeError(c.first, c.second, "2026-08-01", "2026-11-27", "2026-11-27"))
        assertEquals("Das Enddatum liegt in der Zukunft.", exportRangeError(c.first, c.second, "2026-08-01", "2026-11-28", "2026-11-27"))
        assertEquals("Der Zeitraum liegt ausserhalb des Kurses.", exportRangeError(c.first, c.second, "2026-07-01", "2026-09-01", "2026-11-27"))
        assertEquals("Das Startdatum liegt nach dem Enddatum.", exportRangeError(c.first, c.second, "2026-09-02", "2026-09-01", "2026-11-27"))
        assertEquals("Wähle Start- und Enddatum.", exportRangeError(c.first, c.second, "", "2026-09-01", "2026-11-27"))
    }

    @Test fun keepsJustFilledRowsInTheGapsView() {
        val all = listOf("a" to null, "b" to "1111", "c" to "2222")
        fun ids(only: Boolean, keep: Set<String>) = shownPeople(all, only, keep, { it.first }, { it.second }).map { it.first }
        assertEquals(listOf("a"), ids(true, emptySet()))
        assertEquals(listOf("a", "c"), ids(true, setOf("c")))
        assertEquals(3, ids(false, emptySet()).size)
    }
}
