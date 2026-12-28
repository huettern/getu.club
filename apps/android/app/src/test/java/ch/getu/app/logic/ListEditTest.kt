package ch.getu.app.logic

import ch.getu.api.models.Element
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

// Same cases as apps/web/src/listEdit.test.ts.
class ListEditTest {
    private fun it_(id: Int) = ListItem(Element(id, "", emptyList(), emptyList(), emptyList(), false))
    private val zone = ZoneId.of("Europe/Zurich")
    private fun at(d: Int, h: Int, m: Int) = ZonedDateTime.of(2026, 11, d, h, m, 0, 0, zone).toOffsetDateTime()

    @Test fun movesAndStaysPutAtTheEdges() {
        assertEquals(listOf(2, 1, 3), move(listOf(1, 2, 3), 1, -1))
        assertEquals(listOf(1, 3, 2), move(listOf(1, 2, 3), 1, 1))
        val a = listOf(1, 2)
        assertSame(a, move(a, 0, -1))
        assertSame(a, move(a, 1, 1))
    }

    @Test fun marksTheSecondOccurrenceOnly() = assertEquals(listOf(2, 3), duplicates(listOf(it_(5), it_(7), it_(5), it_(5))).toList())

    @Test fun validates() {
        assertTrue(validate("routine", "x", null, 0)!!.contains("Gerät"))
        assertTrue(validate("list", " ", null, 0)!!.contains("Namen"))
        assertTrue(validate("list", "x", null, 61)!!.contains("60"))
        assertNull(validate("list", "x", null, 0))
    }

    @Test fun formatsTime() {
        val now = ZonedDateTime.of(2026, 11, 16, 20, 0, 0, 0, zone)
        assertEquals("heute 19:12", whenText(at(16, 19, 12), now))
        assertEquals("gestern 08:05", whenText(at(15, 8, 5), now))
        assertEquals("03.11.2026 19:12", whenText(at(3, 19, 12), now))
        assertEquals("01.08.2026 08:05", whenText(ZonedDateTime.of(2026, 8, 1, 8, 5, 0, 0, zone).toOffsetDateTime(), now))
    }
}
