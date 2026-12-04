package ch.getu.app.logic

import ch.getu.api.models.NullableApparatus
import ch.getu.api.models.Element
import ch.getu.api.models.ElementAbbreviation
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

// Same cases as apps/web/src/elementSearch.test.ts.
class ElementSearchTest {
    private fun el(id: Int, title: String, apparatus: String, difficulty: String? = null, levels: List<String> = emptyList(), groups: List<String> = emptyList()) =
        Element(id, title, NullableApparatus.entries.first { it.value == apparatus }, difficulty, levels, groups, emptyList(), null, false)

    private val abbr = mapOf(
        "rw" to "rückwärts", "vw" to "vorwärts", "sw" to "seitwärts", "vl" to "vorlings", "rl" to "rücklings", "geh" to "gehockt", "geb" to "gebückt", "gegr" to "gegrätscht", "ggr" to "gegrätscht",
        "gestr" to "gestreckt", "gest" to "gestreckt", "hst" to "handstand", "hs" to "handstand", "dr" to "drehung", "nsp" to "niedersprung", "ns" to "niedersprung", "halb" to "½", "oah" to "oberarmhang", "uschw" to "unterschwung",
    ).map { ElementAbbreviation(it.key, it.value) }

    private val fix = listOf(
        el(125, "Rolle rückwärts im Stand", "Bo", null, listOf("K1-W")),
        el(123, "Rolle rückwärts im Kreis", "Bo", null, listOf("B", "K1-W"), listOf("Walzen")),
        el(135, "Rolle rückwärts mit gestreckter Haltung", "Bo", null, listOf("K1-W")),
        el(144, "Rolle vorwärts ohne Hilfe der Arme", "Bo", null, listOf("B"), listOf("Walzen")),
        el(54, "Wellenritt", "Bo", "SW6", emptyList(), listOf("Sitzformen")),
        el(1, "2 ½ Salto vorwärts", "Bo", "SW7", emptyList(), listOf("Flugfiguren")),
        el(115, "Kreisrad mit ¼ Drehung", "Bo", null, listOf("K2-W")),
        el(474, "Hangkippe", "Re", "SW6", emptyList(), listOf("Schwungformen")),
        el(735, "Schwebekippe zum Reitsitz", "Ba", "SW5", listOf("K4-W"), listOf("Schwungformen")),
        el(765, "Spreizstütz --", "Ba", "SW5", listOf("K3-W"), listOf("Stützformen")),
        el(379, "Hechtsalto vorwärts", "Sp", "SW6", emptyList(), listOf("Flugfiguren")),
    )
    private val idx = buildIndex(fix)
    private fun ids(q: String, f: Filters = NO_FILTERS) = searchElements(idx, q, abbr, f).results.map { it.id }

    @Test fun expandsAbbreviationsAndSaysSo() {
        val r = searchElements(idx, "rolle rw", abbr, NO_FILTERS)
        assertEquals(listOf(123, 125, 135), r.results.map { it.id }.take(3))
        assertFalse(144 in r.results.map { it.id })
        assertEquals(listOf(Exp("rw", "rückwärts")), r.exps)
    }

    @Test fun foldsCaseUmlautsAndSs() {
        assertEquals(ids("rueckwaerts"), ids("RÜCKWÄRTS"))
        assertEquals(ids("ruckwarts"), ids("rueckwaerts"))
        assertEquals(3, ids("ruckwarts").size)
        assertEquals(fold("graetsch"), fold("Grätsch"))
    }

    @Test fun findsInsideCompoundWords() = assertEquals(listOf(474, 735), ids("kippe"))
    @Test fun sw6FiltersTheDifficulty() = assertEquals(listOf(474, 54, 379).sorted(), ids("sw6").sorted())

    @Test fun hashAndBareNumberMatchTheStvNumberFirst() {
        assertEquals(123, ids("#123")[0])
        assertEquals(listOf(123), ids("123"))
        assertEquals(listOf(123, 125), ids("#12"))
    }

    @Test fun halfIsOneSlashTwoIsHalb() {
        assertEquals(listOf(1), ids("½"))
        assertEquals(listOf(1), ids("1/2"))
        assertEquals(listOf(1), ids("halb"))
    }

    @Test fun andsTokensInAnyOrder() {
        assertEquals(ids("rolle rw"), ids("rw rolle"))
        assertEquals(listOf(135), ids("rolle gestr"))
        assertEquals(emptyList<Int>(), ids("rolle salto"))
    }

    @Test fun matchesTheElementgruppe() = assertEquals(listOf(54), ids("sitzformen"))

    @Test fun geraetCountsIgnoreTheGeraetFilterTheGroupListNeedsTheGeraet() {
        val r = searchElements(idx, "salto", abbr, NO_FILTERS.copy(app = "Sp"))
        assertEquals(listOf(379), r.results.map { it.id })
        assertEquals(mapOf("Bo" to 1, "Sp" to 1), r.counts)
        assertEquals(listOf(123, 144), searchElements(idx, "", abbr, NO_FILTERS.copy(app = "Bo", group = "Walzen")).results.map { it.id })
    }

    @Test fun difficultyChipsAreMultiAndOhneSwWorks() {
        assertEquals(listOf(1, 735, 765), ids("", NO_FILTERS.copy(sw = listOf("SW5", "SW7"))).sorted())
        assertEquals(listOf(115, 123, 125, 135, 144), ids("", NO_FILTERS.copy(sw = listOf(NO_SW), app = "Bo")))
    }

    @Test fun levelFilter() = assertEquals(listOf(735), ids("", NO_FILTERS.copy(level = "K4-W")))
    @Test fun withoutAQuerySortsByGeraetSwTitle() = assertEquals(115, ids("")[0])

    @Test fun realCatalogue() {
        val all = testCatalogue()
        assumeTrue(all != null)
        val big = buildIndex(all!!)
        assertEquals(888, all.size)
        val t = System.nanoTime()
        val r = searchElements(big, "salto vw geh", abbr, NO_FILTERS)
        val ms = (System.nanoTime() - t) / 1e6
        println("3-token query over ${all.size} elements: $ms ms, ${r.results.size} hits")
        assertTrue(r.results.isNotEmpty())
        assertTrue(ms < 200)
        assertTrue(123 in searchElements(big, "rolle rw", abbr, NO_FILTERS).results.map { it.id })
        assertEquals(123, searchElements(big, "#123", abbr, NO_FILTERS).results[0].id)
    }

    @Test fun cleanTitleDropsHeldElementDashesOnly() {
        assertEquals("Spreizstütz", cleanTitle("Spreizstütz --"))
        assertEquals("Kerze (Halten), Stand", cleanTitle("Kerze -- (Halten), Stand"))
        assertEquals("Rolle - vorwärts", cleanTitle("Rolle - vorwärts"))
    }

    @Test fun isHeldMarksHeldElements() {
        assertTrue(isHeld("Spreizstütz --"))
        assertTrue(isHeld("Kerze -- (Halten), Stand"))
        assertFalse(isHeld("Rolle - vorwärts"))
    }

    @Test fun levelNameNamesTheCatalogueLevelTags() {
        assertEquals("Basiselement", levelName("B"))
        assertEquals("Wahlelement im K1", levelName("K1-W"))
        assertEquals("Pflichtelement im K4", levelName("K4-P"))
        assertEquals(null, levelName("L"))
    }
}
