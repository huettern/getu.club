package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

// Same cases as apps/web/src/search.test.ts.
class SearchTest {
    private fun gym(name: String, sub: String) = Item(name, name, sub)
    private val people = listOf(
        gym("Pascal", "Tu 1 · Rookies – K1"), gym("Rafael", "Tu 2 · K1 – K2"), gym("Gregor", "Tu 3 · K3 – K4"), gym("Hugo", "Tu 3 · K3 – K4"),
        gym("Kelvin", "Tu/Ti K5+ · Aktive"), gym("Amélin", "Ti 2 · K2"), gym("Mona", "Ti 1"),
        Item("a", "Marco", "Leitung"), Item("b", "Ueli", "Leitung"), Item("n", "Lea", "Leitung · Admin"),
    )
    private fun first(q: String) = search(people, q).firstOrNull()?.name

    @Test fun matches() {
        for ((q, name) in listOf("mar" to "Marco", "mraco" to "Marco", "amelin" to "Amélin", "ueri" to "Ueli", "kln" to "Kelvin", "zzz" to null)) assertEquals(q, name, first(q))
    }

    @Test fun bothWordsMustMatchTheGroupLineCounts() = assertEquals(listOf("Gregor", "Hugo"), search(people, "tu 3").map { it.name }.sorted())

    @Test fun foldsSzAndCase() = assertEquals(1, search(listOf(gym("Strauß", "")), "STRAUSS").size)

    @Test fun ordersByScoreThenName() {
        assertEquals(listOf("Anna", "Hanna"), search(listOf(gym("Zara", ""), gym("Anna", ""), gym("Hanna", "")), "an").map { it.name })
        assertEquals(listOf("Bea", "Bert"), search(listOf(gym("Bert", ""), gym("Bea", "")), "be").map { it.name })
    }

    @Test fun emptyQueryReturnsEverythingInOrder() = assertSame(people, search(people, "  "))

    @Test fun highlightSplitsAtTheFirstHitIgnoringAccents() = assertEquals(Triple("A", "mél", "in"), highlight("Amélin", "mel"))

    @Test fun highlightNoHit() = assertEquals(Triple("Rafael", "", ""), highlight("Rafael", "xyz"))
}
