package ch.getu.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.Group
import ch.getu.api.models.Gymnast
import ch.getu.api.models.PatchGroupRequest
import ch.getu.api.models.Training
import ch.getu.app.logic.groupLabel
import ch.getu.app.logic.trainingTimes
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

class AdminGruppenViewModel : ViewModel() {
    data class State(val trainings: List<Training>? = null, val gymnasts: List<Gymnast> = emptyList(), val error: Boolean = false)

    private val api = GetuApp.api
    val state = MutableStateFlow(State())

    suspend fun reload() {
        try {
            val t = api.call { api.rules.listTrainings() }
            state.value = State(t.filter { !it.archived }, api.call { api.gymnasts.listGymnasts() })
        } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    suspend fun patch(id: UUID, body: PatchGroupRequest) { api.call { api.rules.patchGroup(id, body) } }
}

/** The one group list: active groups of active trainings in plan order, with the training colour (board `Admin-Gruppen-Android`). */
@Composable
fun AdminGruppenScreen(snack: SnackbarHostState, onBack: () -> Unit, onOpenGymnasts: (UUID) -> Unit, vm: AdminGruppenViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val rows = st.trainings.orEmpty().flatMap { t -> t.groups.filter { !it.archived }.map { t to it } }
    val sel = rows.find { it.second.id.toString() == open }

    Column(Modifier.fillMaxSize()) {
        AppBar("Gruppen", onBack)
        if (st.error) ErrorText("Die Gruppen konnten nicht geladen werden.")
        LazyColumn {
            item { Muted("Die einzige Gruppenliste: Trainingsplan, Anwesenheit und Turner:innen verwenden genau diese Gruppen. Jede Gruppe gehört zu genau einem Training; Zeit und Halle kommen von dort.", Modifier.padding(Tok.space4)); HorizontalDivider(color = Tok.line) }
            items(rows, key = { it.second.id }) { (t, g) ->
                ListRow(groupLabel(g.name, g.level), "${t.name} · ${trainingTimes(t)} · ${g.gymnastCount} Turner:innen", { open = g.id.toString() }, lead = { ColorSquare(t.color) })
                HorizontalDivider(color = Tok.line)
            }
            item { Muted("Die Reihenfolge entspricht dem Trainingsplan. Neue Gruppen legst du im Trainingsplan an.", Modifier.padding(Tok.space4)) }
        }
    }
    // key: a dialog opened for another group must not restore the saved fields of the previous one.
    if (sel != null) androidx.compose.runtime.key(sel.second.id) { GroupDialog(sel.first, sel.second, st.trainings.orEmpty(), st.gymnasts.filter { it.groupId == sel.second.id },
        { body -> scope.launch { act(snack, vm::reload) { vm.patch(sel.second.id, body); "Gespeichert." } }; open = null },
        { open = null; onOpenGymnasts(sel.second.id) }, { open = null }) }
}

@Composable
private fun GroupDialog(training: Training, g: Group, trainings: List<Training>, members: List<Gymnast>, onSave: (PatchGroupRequest) -> Unit, onGymnasts: () -> Unit, onClose: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(g.name) }
    var level by rememberSaveable { mutableStateOf(g.level) }
    var tid by rememberSaveable { mutableStateOf(training.id.toString()) }
    var pickTraining by rememberSaveable { mutableStateOf(false) }
    var confirm by rememberSaveable { mutableStateOf(false) }
    val t = trainings.first { it.id.toString() == tid }
    val label = groupLabel(g.name, g.level)

    FullDialog(label, "Speichern", name.isNotBlank(), {
        onSave(PatchGroupRequest(name = name.trim().takeIf { it != g.name }, level = level.trim().takeIf { it != g.level }, trainingId = t.id.takeIf { it != g.trainingId }))
    }, onClose) {
        GField("Kürzel", name, { name = it })
        GField("Stufe", level, { level = it })
        PickerField("Training", t.name) { pickTraining = true }
        Muted("Zeit und Halle kommen vom Training. Zeit ${trainingTimes(t)}. Halle ${t.times.map { it.hall.name }.distinct().joinToString(", ").ifEmpty { "–" }}.")
        if (t.id != g.trainingId && g.regularCoaches.isNotEmpty()) Muted("Beim Wechsel des Trainings entfällt die Stammleitung der Gruppe.")
        ListRow("Turner:innen", if (members.isEmpty()) "Niemand zugeteilt" else "${members.take(4).joinToString(", ") { it.name }}${if (members.size > 4) " …" else ""} · ${members.size}", onGymnasts)
        GTextButton("Gruppe entfernen", { confirm = true }, Modifier.fillMaxWidth(), enabled = g.gymnastCount == 0, danger = true)
        Muted("Eine Gruppe lässt sich erst entfernen, wenn niemand mehr zugeteilt ist.")
    }
    if (pickTraining) PickerSheet("Training", trainings.map { Opt(it.id.toString(), it.name, it.color) }, tid, { tid = it; pickTraining = false }, { pickTraining = false })
    if (confirm) AlertDialog(
        { confirm = false },
        confirmButton = { GTextButton("Entfernen", { confirm = false; onSave(PatchGroupRequest(archived = true)) }, danger = true) },
        dismissButton = { GTextButton("Abbrechen", { confirm = false }) },
        title = { Text("Gruppe $label entfernen?") },
        text = { Text("Niemand ist mehr zugeteilt. Vergangene Termine und Anwesenheiten von ${g.name} bleiben im Verlauf erhalten.") },
    )
}
