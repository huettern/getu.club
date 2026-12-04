package ch.getu.app

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import ch.getu.api.models.ImportJsNumbersRequest
import ch.getu.api.models.JsNumberImport
import ch.getu.api.models.JsNumberImportEntriesInner
import ch.getu.app.logic.importSummary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

private const val COLUMNS = "Die Datei braucht die Spalten PERSONENNUMMER, NAME und VORNAME (CSV-Export «Teilnehmende» aus der NDS)."

/** Reads the NDS «Teilnehmende» file in two steps (preview, then apply); only the numbers are stored. As the web's `NdsImport`. */
@Composable
fun NdsImport() {
    val api = GetuApp.api
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var imp by remember { mutableStateOf<Pair<String, JsNumberImport>?>(null) }
    var msg by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        msg = ""
        scope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) { ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() } }
                val file = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
                imp = file to api.call { api.people.importJsNumbers(ImportJsNumbersRequest(file, true)) }
                error = ""
            } catch (e: ApiError) {
                imp = null
                error = if (e.code == "validation") COLUMNS else errText(e)
            } catch (e: IOException) { error = "Die Datei konnte nicht gelesen werden." }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(Tok.space4)) {
        GButton("J+S-Nummern aus NDS einlesen", { picker.launch("*/*") })
        Muted("Die Datei «Teilnehmende» aus der NDS. Gelesen werden nur Personennummer und Name; die Zuordnung geschieht über Vor- und Nachname.")
        imp?.let { (file, r) ->
            Text(importSummary(r.propertyEntries))
            r.propertyEntries.filter { it.result == JsNumberImportEntriesInner.Result.conflict }.forEach { Text("• ${it.name}: Datei ${it.jsNumber}, bei uns ${it.current}") }
            Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) {
                GButton("Übernehmen", {
                    scope.launch {
                        try {
                            val done = api.call { api.people.importJsNumbers(ImportJsNumbersRequest(file, false)) }
                            msg = "Übernommen: " + importSummary(done.propertyEntries)
                            imp = null
                            error = ""
                        } catch (e: ApiError) { error = errText(e) }
                    }
                }, primary = true, enabled = r.propertyEntries.any { it.result == JsNumberImportEntriesInner.Result.set })
                GButton("Verwerfen", { imp = null })
            }
        }
        if (msg.isNotEmpty()) Text(msg)
        ErrorText(error)
    }
}
