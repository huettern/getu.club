package ch.getu.app

import androidx.compose.runtime.setValue
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.compose.material3.SnackbarHostState
import ch.getu.api.models.ElementListInput
import ch.getu.api.models.ElementListSummary
import ch.getu.app.logic.APPARATUS
import ch.getu.app.logic.ListKind
import ch.getu.app.logic.CAT_LABEL
import ch.getu.app.logic.code
import ch.getu.app.logic.norm
import ch.getu.app.logic.whenText
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

/** «Katalog | Übungen und Listen» under the Elemente bar. */
@Composable
fun ElementeTabs(selected: Int, onSelect: (Int) -> Unit) {
    PrimaryTabRow(selected, containerColor = Tok.surfaceRaised, contentColor = Tok.ink) {
        listOf("Katalog", "Übungen und Listen").forEachIndexed { i, t ->
            Tab(i == selected, { onSelect(i) }, text = { Text(t, style = MaterialTheme.typography.labelLarge.copy(fontWeight = if (i == selected) FontWeight.SemiBold else FontWeight.Medium)) }, selectedContentColor = Tok.ink, unselectedContentColor = Tok.inkMuted)
        }
    }
    HorizontalDivider(color = Tok.line)
}

class UebungenViewModel : ViewModel() {
    data class State(val lists: List<ElementListSummary>? = null, val error: String = "")

    val state = MutableStateFlow(State())

    suspend fun load() {
        val api = GetuApp.api
        state.update { it.copy(error = "") }
        state.update { try { State(elementLists(api, GetuApp.keys)) } catch (e: ApiError) { it.copy(error = errText(e)) } }
    }

    /** The id of a list not confirmed yet, per Gerät: a retry after a lost answer must not make a second one. */
    private var newId: Pair<String?, UUID>? = null

    /** «Neue Übung oder Liste» (new routine or list): an empty one called «Neue Übung» (with its Gerät) or «Neue Liste»; the new id, or null with the error in the state. */
    suspend fun create(app: String?): UUID? {
        val api = GetuApp.api
        val routine = app != null
        return try {
            val id = newId?.takeIf { it.first == app }?.second ?: UUID.randomUUID().also { newId = app to it }
            val name = if (routine) "Neue Übung" else "Neue Liste"
            val (nameCt, assigneesCt) = GetuApp.keys.unlocking { GetuApp.keys.listCts(id, name, emptyList(), emptyList()) }
            // 409 `id_taken`: the earlier attempt did arrive.
            try { api.call { api.elements.createElementList(ElementListInput(kind = if (routine) ListKind.routine else ListKind.list, name = name, items = emptyList(), people = emptyList(), groups = emptyList(), apparatus = app, id = id, nameCt = nameCt, assigneesCt = assigneesCt)) } } catch (e: ApiError) { if (e.code != "id_taken") throw e }
            newId = null
            id
        }
        catch (e: ApiError) { state.update { it.copy(error = errText(e)) }; null }
        catch (e: ch.getu.app.crypto.ReadOnlyScope) { state.update { it.copy(error = e.text) }; null }
    }
}

private fun assignees(l: ElementListSummary): String {
    val n = (l.people + l.groups).map { it.name }
    return if (n.size > 2) "${n.size} Zuweisungen" else n.joinToString(", ")
}
private fun meta(l: ElementListSummary) =
    listOfNotNull(code(l.apparatus).ifEmpty { "gemischt" }, l.category?.let { CAT_LABEL[it] }, "${l.itemCount} ${if (l.itemCount == 1) "Element" else "Elemente"}", assignees(l).ifEmpty { null }).joinToString(" · ")

@Composable
fun UebungenScreen(snack: SnackbarHostState, onBack: () -> Unit, onCatalogue: () -> Unit, onOpen: (UUID) -> Unit, vm: UebungenViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    // Back from an editor: the list changed there.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { scope.launch { vm.load() } }
    var f by rememberSaveable { mutableStateOf("") }
    var step by rememberSaveable { mutableStateOf("") }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("Elemente", onBack)
            ElementeTabs(1) { if (it == 0) onCatalogue() }
            val lists = st.lists
            ErrorText(st.error)
            when {
                lists == null -> if (st.error.isEmpty()) Muted("Lädt …", Modifier.padding(Tok.space4))
                lists.isEmpty() -> Muted("Noch keine Übungen oder Listen. Leg die erste an: im Katalog Elemente auswählen und «Hinzufügen».", Modifier.padding(Tok.space4))
                else -> {
                    val shown = lists.filter { norm(it.name).contains(norm(f)) }
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 88.dp)) {
                        item { Box(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2)) { GField("Übungen und Listen filtern", f, { f = it }) } }
                        for ((kind, title) in listOf(ListKind.routine to "Übungen", ListKind.list to "Listen")) {
                            val g = shown.filter { it.kind == kind }
                            if (g.isEmpty()) continue
                            item(kind) {
                                Column(Modifier.padding(start = Tok.space4, end = Tok.space4, top = Tok.space4, bottom = Tok.space1)) {
                                    Text(title, color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge)
                                    Muted(DESC.getValue(kind))
                                }
                            }
                            items(g, key = { it.id }) { l ->
                                Column(Modifier.fillMaxWidth().heightIn(min = 72.dp).clickable { onOpen(l.id) }.padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(2.dp)) {
                                    Text(l.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                                    Muted(meta(l))
                                    Muted("Geändert von ${l.updatedBy.name}, ${whenText(l.updatedAt)}")
                                }
                                HorizontalDivider(color = Tok.line)
                            }
                        }
                        item { Muted("Eine Liste darf Geräte mischen. Eine Übung gehört zu einem Gerät, die Reihenfolge ist die Wettkampfübung.", Modifier.padding(Tok.space4)) }
                    }
                }
            }
        }
        if (step.isNotEmpty()) NewSheet(step, { step = it }) { app -> step = ""; scope.launch { vm.create(app)?.let(onOpen) } }
        ExtendedFloatingActionButton(
            { step = "kind" },
            Modifier.align(Alignment.BottomEnd).padding(Tok.space4).semantics { contentDescription = "Neue Übung oder Liste" },
            containerColor = Tok.petrol, contentColor = androidx.compose.ui.graphics.Color.White,
        ) { Icon(Icons.add, null); Text("  Neu") }
    }
}

private val DESC = mapOf(
    ListKind.routine to "Eine Übung ist ein Ablauf an einem Gerät, die Reihenfolge ist die Wettkampfübung.",
    ListKind.list to "Eine Liste sammelt Elemente in beliebiger Reihenfolge, auch von mehreren Geräten.",
)

/** First asks Übung (routine) or Liste (list); a Übung needs its Gerät (apparatus). */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun NewSheet(step: String, onStep: (String) -> Unit, onCreate: (String?) -> Unit) {
    var app by remember { mutableStateOf("") }
    androidx.compose.material3.ModalBottomSheet({ onStep("") }) {
        Column(Modifier.padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space2)) {
            if (step == "kind") {
                Text("Was möchtest du anlegen?", style = MaterialTheme.typography.titleMedium)
                for ((label, text, go) in listOf(Triple("Übung", DESC.getValue(ListKind.routine)) { onStep("app") }, Triple("Liste", DESC.getValue(ListKind.list)) { onCreate(null) })) {
                    Column(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(onClick = go).padding(vertical = Tok.space2)) {
                        Text(label, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                        Muted(text)
                    }
                }
            } else {
                Text("Neue Übung: Gerät", style = MaterialTheme.typography.titleMedium)
                for ((c, n) in APPARATUS) Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(app == c, onClick = { app = c }, role = androidx.compose.ui.semantics.Role.RadioButton), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    Text(n, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (app == c) FontWeight.SemiBold else FontWeight.Normal))
                    if (app == c) Icon(Icons.check, "Ausgewählt", tint = Tok.petrol)
                }
                GButton("Anlegen", { onCreate(app) }, primary = true, enabled = app.isNotEmpty())
            }
        }
    }
}
