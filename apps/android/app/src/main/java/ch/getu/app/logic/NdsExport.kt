package ch.getu.app.logic

import ch.getu.api.models.JsNumberImportEntriesInner
import ch.getu.api.models.JsNumberImportEntriesInner.Result

// Texts for the NDS import; same cases as apps/web/src/ndsExport.test.ts.

/** One line about what a read NDS file would do. */
fun importSummary(entries: List<JsNumberImportEntriesInner>): String {
    fun n(r: Result) = entries.count { it.result == r }
    val parts = listOfNotNull(
        n(Result.set).takeIf { it > 0 }?.let { if (it == 1) "1 Nummer wird gesetzt" else "$it Nummern werden gesetzt" },
        n(Result.same).takeIf { it > 0 }?.let { "$it schon eingetragen" },
        n(Result.conflict).takeIf { it > 0 }?.let { "$it mit anderer Nummer (bleiben unverändert)" },
        n(Result.taken).takeIf { it > 0 }?.let { "$it Nummer${if (it == 1) "" else "n"} schon bei anderen Personen (bleiben unverändert)" },
        n(Result.unmatched).takeIf { it > 0 }?.let { "$it nicht gefunden" },
        n(Result.ambiguous).takeIf { it > 0 }?.let { "$it nicht eindeutig" },
    )
    return if (parts.isEmpty()) "Die Datei enthält keine Personen mit Nummer." else parts.joinToString(" · ")
}
