package ch.getu.app.logic

import ch.getu.api.models.DayCalendarInner
import ch.getu.app.crypto.UNREADABLE
import ch.getu.app.labelled
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The cases of `apps/api/test/names.test.ts` and `apps/web/src/names.ts`: the same people give the same display names on every client. */
class NamesTest {
    private fun shown(vararg p: Pair<String, String>): List<String> {
        val people = p.map { NameParts(UUID.randomUUID(), it.first, it.second) }
        val n = displayNames(people)
        return people.map { n.getValue(it.id) }
    }

    @Test fun firstNameAloneOrShortestDistinguishingStart() {
        assertEquals(listOf("Mia"), shown("Mia" to "Roth"))
        assertEquals(listOf("Noa Z.", "Noa M."), shown("Noa" to "Zimmer", "Noa" to "Meier"))
        assertEquals(listOf("Ida Zi.", "Ida Zü."), shown("Ida" to "Zimmer", "Ida" to "Zürcher"))
        // a last name that is the prefix of another: no dot when the prefix is the whole name
        assertEquals(listOf("Ynes Zi", "Ynes Zim."), shown("Ynes" to "Zi", "Ynes" to "Zimmer"))
    }

    @Test fun emptyLastNameAndIdenticalNames() {
        assertEquals(listOf("Evo", "Evo K."), shown("Evo" to "", "Evo" to "Keller"))
        assertEquals(listOf("Uma Roth", "Uma Roth"), shown("Uma" to "Roth", "Uma" to "Roth"))
    }

    @Test fun caseInsensitiveNfkcAndKeepsCase() {
        assertEquals(listOf("ELI Br.", "eli Ba."), shown("ELI" to "Brandt", "eli" to "Bauer"))
        assertEquals(listOf("Ａnja Mü.", "Anja Me."), shown("Ａnja" to "Müller", "Anja" to "Meier"))
    }

    @Test fun byNameOrdersGermanLetters() {
        assertEquals(listOf("Ida Zi.", "Ida Zü.", "Noa"), listOf("Noa", "Ida Zü.", "Ida Zi.").sortedWith(::byName))
    }

    @Test fun aCalendarLabelOpensFromItsEntryAndAnUnopenedOneStaysUnreadable() {
        val a = UUID.randomUUID(); val b = UUID.randomUUID(); val c = UUID.randomUUID()
        val copies = listOf(a, b, c).map { DayCalendarInner(it, "alt", false) }
        val out = copies.labelled(mapOf(a to "Sommerferien", b to UNREADABLE))
        assertEquals(listOf("Sommerferien", UNREADABLE, "alt"), out.map { it.label })
        assertTrue(out.none { it.label == "alt" && it.id != c })
    }

    @Test fun noOpenedLabelsKeepTheServerLabels() { // GET /calendar answers 403 for a plain coach: planDays then passes an empty map
        val x = DayCalendarInner(UUID.randomUUID(), "Ferien", true)
        assertEquals(listOf(x), listOf(x).labelled(emptyMap()))
    }

    @Test fun unreadablePartsShowThePlaceholderAndSetNobodyApart() {
        val a = NameParts(UUID.randomUUID(), "Noa", "Zimmer"); val b = NameParts(UUID.randomUUID(), "Noa", UNREADABLE); val c = NameParts(UUID.randomUUID(), "Noa", "Meier")
        val n = ch.getu.app.namesOf(listOf(a, b, c))
        assertEquals(UNREADABLE, n[b.id])
        assertEquals("Noa Z.", n[a.id]) // «Noa» alone only if b counted; c still sets a apart
        assertEquals("Noa M.", n[c.id])
    }

    @Test fun aPersonWithoutAnEnvelopeTakesPartWithPlaintext() {
        val a = NameParts(UUID.randomUUID(), "Mia", "Roth"); val b = NameParts(UUID.randomUUID(), "Mia", "Rossi")
        val n = ch.getu.app.namesOf(listOf(a, b))
        assertEquals(listOf("Mia Rot.", "Mia Ros."), listOf(n[a.id], n[b.id]))
    }

    @Test fun anAssigneeThatDoesNotOpenBlocksTheSave() {
        assertTrue(ch.getu.app.unreadable("Lea", UNREADABLE))
    }
}
