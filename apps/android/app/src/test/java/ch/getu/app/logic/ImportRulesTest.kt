package ch.getu.app.logic

import ch.getu.api.models.ElementAbbreviation
import ch.getu.api.models.ElementsPreviewItemsInnerChangesInner as Change
import ch.getu.app.configureSerializer
import ch.getu.api.infrastructure.Serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Same cases as apps/web/src/importRules.test.ts. The web passes plain values as `from`/`to`; here they are the JSON values the generated client decodes.
class ImportRulesTest {
    private fun arr(vararg s: String) = JsonArray(s.map { JsonPrimitive(it) })

    @Test fun abbreviationValidationAcceptsGoodRowsAndRejectsTheContractCases() {
        val rows = listOf("rw" to "rückwärts", "sw" to "seitwärts", "sw4" to "x", "123" to "x", "Rw" to "x", "" to "x", "kb" to "", "rw" to "dup", "abcdefghijk" to "x").map { ElementAbbreviation(it.first, it.second) }
        assertEquals(listOf(false, false, true, true, true, true, true, true, true), abbrErrors(rows).map { it != "" })
    }

    @Test fun withdrawalThresholdIsMax10Percent10StrictlyGreater() {
        assertFalse(massWithdrawal(10, 100))
        assertTrue(massWithdrawal(11, 100))
        assertFalse(massWithdrawal(88, 888))
        assertTrue(massWithdrawal(89, 888))
    }

    @Test fun formatsChanges() {
        assertEquals("Stufen: K3-W → K2-W, K3-W", changeText(Change(Change.Field.levels, arr("K3-W"), arr("K2-W", "K3-W"))))
        assertEquals("Kriterien: 1 → 2 Zeilen", changeText(Change(Change.Field.criteria, arr("a"), arr("a", "b"))))
        assertEquals("Gerät: – → Ba", changeText(Change(Change.Field.apparatus, null, JsonPrimitive("Ba"))))
        assertEquals("Gerät: – → Ba", changeText(Change(Change.Field.apparatus, JsonNull, JsonPrimitive("Ba"))))
        assertEquals("Piktogramm: neu", changeText(Change(Change.Field.pictogram, null, JsonPrimitive("abc"))))
    }

    @Test fun findsTheFirstProblem() {
        assertTrue(firstProblem("{").contains("JSON"))
        assertTrue(firstProblem("{\"schemaVersion\":2}").contains("schemaVersion"))
        assertTrue(firstProblem("{\"schemaVersion\":3,\"elements\":[]}").contains("elements"))
        assertEquals("", firstProblem("{\"schemaVersion\":3,\"elements\":[{}]}"))
    }
}
