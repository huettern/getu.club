package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

// Same cases as apps/web/src/routineCheck.test.ts; they need the real catalogue (seed/stv-elements/elements.json) and are skipped without it.
class RoutineCheckTest {
    private val all = testCatalogue()?.associateBy { it.id }
    private fun run(app: String, cat: String, ids: List<Int>): RoutineCheck { assumeTrue(all != null); return checkRoutine(app, cat, ids, all!!) }
    private fun find(r: RoutineCheck, re: String) = r.checks.first { Regex(re).containsMatchIn(it.label) }

    @Test fun bodenK5IsAllMet() {
        val r = run("BO", "K5", listOf(2, 16, 38, 5, 12, 70))
        assertEquals(emptyList<Check>(), r.checks.filter { it.status != Status.ok && it.status != Status.check })
        assertEquals(0.0, r.totalDeduction, 0.0)
    }

    @Test fun bodenK6WithABasiselement() {
        val r = run("BO", "K6", listOf(2, 16, 38, 5, 12, 70, 123))
        find(r, "Basiselement").let { assertEquals(Status.miss, it.status); assertEquals(1.2, it.deduction!!, 1e-9); assertEquals("3.1.1", it.section) }
        find(r, "4× SW5–7").let { assertEquals(Status.miss, it.status); assertEquals(0.6, it.deduction!!, 1e-9) }
    }

    @Test fun bodenK4CountsPflichtAndWahl() {
        val r = run("BO", "K4", listOf(85, 16, 38, 15, 67, 70))
        find(r, "Pflichtelemente").let { assertEquals(Status.miss, it.status); assertEquals("Pflichtelemente: 0 von 2", it.label); assertEquals(2.4, it.deduction!!, 1e-9) }
        assertEquals(Status.ok, find(r, "Wahlelemente").status)
    }

    @Test fun barrenK5HasHalteelementAndAbgang() {
        val r = run("BA", "K5", listOf(611, 612, 614, 735, 765, 657))
        assertEquals(Status.ok, find(r, "Halteelement").status)
        assertEquals(Status.ok, find(r, "Abgang").status)
    }

    @Test fun sprungK6WithTheSameJumpTwice() {
        val r = run("SP", "K6", listOf(379, 379))
        assertEquals(Status.miss, find(r, "doppelt").status) // Repeated element, STV Weisungen 2.11.1.3.
        find(r, "Beide Sprünge gleich").let { assertEquals(Status.miss, it.status); assertEquals(3.0, it.deduction!!, 1e-9) }
        assertEquals(3.0, r.totalDeduction, 1e-9)
    }

    @Test fun ringeK2IsOnlyAPflichtuebungSsbIsNotRegulated() {
        val r = run("SR", "K2", emptyList())
        assertEquals("Pflichtübung", r.format)
        assertEquals(1, r.checks.size)
        assertEquals("Nicht geregelt", run("SSB", "K5", emptyList()).format)
        assertTrue(run("SSB", "K5", emptyList()).checks[0].label.contains("nicht geregelt"))
    }
}
