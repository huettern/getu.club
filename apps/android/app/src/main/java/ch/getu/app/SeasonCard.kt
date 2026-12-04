package ch.getu.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import ch.getu.api.models.Season
import ch.getu.app.logic.MONTH_NAMES
import ch.getu.app.logic.seasonLine
import ch.getu.app.logic.today
import kotlinx.coroutines.launch

/** The club's season start (one setting, shared by the J+S and Entschädigung screens). `elsewhere` names the other screen that shows it. `onSaved` lets the caller reload what depends on it. */
@Composable
fun SeasonCard(snack: SnackbarHostState, elsewhere: String, onSaved: (Season) -> Unit = {}) {
    val api = GetuApp.api
    val scope = rememberCoroutineScope()
    var saved by remember { mutableStateOf<Season?>(null) }
    var month by remember { mutableStateOf(8) }
    var day by remember { mutableStateOf("1") }
    var pick by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try { api.call { api.system.getSeason() }.let { saved = it; month = it.startMonth; day = it.startDay.toString() } } catch (_: ApiError) {}
    }
    val s = saved ?: return
    GCard {
        Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
            Text("Saison", style = MaterialTheme.typography.titleMedium)
            GField("Beginnt am, Tag", day, { day = it.filter(Char::isDigit).take(2) }, number = true)
            PickerField("Monat", MONTH_NAMES[month - 1]) { pick = true }
            Muted(seasonLine(s, today()))
            Muted("Gilt für den ganzen Verein: J+S-Kurse, Entschädigung und «Meine Einsätze». Ändern dürfen J+S-Coaches und Vereinsadmins; dieselbe Einstellung steht unter «$elsewhere».")
            GButton("Speichern", {
                scope.launch {
                    act(snack, {}) {
                        val n = api.call { api.system.setSeason(Season(month, day.toIntOrNull() ?: 0)) }
                        saved = n; day = n.startDay.toString(); onSaved(n)
                        "Gespeichert."
                    }
                }
            }, primary = true, enabled = day.toIntOrNull() != null)
        }
    }
    if (pick) PickerSheet("Monat", MONTH_NAMES.mapIndexed { i, n -> Opt((i + 1).toString(), n) }, month.toString(), { month = it.toInt(); pick = false }, { pick = false })
}
