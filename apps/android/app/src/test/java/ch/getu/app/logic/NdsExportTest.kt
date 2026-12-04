package ch.getu.app.logic

import ch.getu.api.models.JsNumberImportEntriesInner
import ch.getu.api.models.JsNumberImportEntriesInner.Result
import org.junit.Assert.assertEquals
import org.junit.Test

// Same cases as apps/web/src/ndsExport.test.ts.
class NdsExportTest {
    private fun e(r: Result) = JsNumberImportEntriesInner("A B", "1234", null, null, null, r)

    @Test fun summarisesAnImport() {
        assertEquals(
            "2 Nummern werden gesetzt · 1 schon eingetragen · 1 mit anderer Nummer (bleiben unverändert) · 1 Nummer schon bei anderen Personen (bleiben unverändert) · 1 nicht gefunden · 1 nicht eindeutig",
            importSummary(listOf(e(Result.set), e(Result.set), e(Result.same), e(Result.conflict), e(Result.taken), e(Result.unmatched), e(Result.ambiguous))),
        )
        assertEquals("1 Nummer wird gesetzt", importSummary(listOf(e(Result.set))))
        assertEquals("Die Datei enthält keine Personen mit Nummer.", importSummary(emptyList()))
    }
}
