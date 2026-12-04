package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.CreateGymnastRequest
import ch.getu.api.models.Gymnast
import ch.getu.api.models.Me
import ch.getu.api.models.Person
import ch.getu.api.models.Role
import ch.getu.api.models.UpdateGymnastRequest
import ch.getu.app.logic.GroupRef
import ch.getu.app.logic.UiRole
import ch.getu.app.logic.also
import ch.getu.app.logic.groupLabel
import ch.getu.app.logic.groupRefs
import ch.getu.app.logic.initialFilter
import ch.getu.app.logic.movedText
import ch.getu.app.logic.trainingTimes
import ch.getu.app.logic.uiRole
import ch.getu.app.logic.visible
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.UUID

private const val FILTER_KEY = "admin_gymnast_filter"

class AdminTurnerViewModel : ViewModel() {
    data class State(val gymnasts: List<Gymnast>? = null, val groups: List<GroupRef> = emptyList(), val people: List<Person>? = null, val error: Boolean = false)

    private val api = GetuApp.api
    val state = MutableStateFlow(State())

    suspend fun reload() {
        try {
            val trainings = api.call { api.rules.listTrainings() }
            val all = api.call { api.gymnasts.listGymnasts(archived = true) }
            state.update { it.copy(gymnasts = all, groups = groupRefs(trainings, ::trainingTimes), error = false) }
        } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    suspend fun loadPeople() {
        try { state.update { it.copy(people = api.call { api.people.listPeople() }) } } catch (_: ApiError) {}
    }

    suspend fun patch(id: UUID, body: UpdateGymnastRequest) { api.call { api.gymnasts.updateGymnast(id, body) } }

    /** Either a new person (`name`) or an existing one (`personId`), never both. */
    suspend fun create(name: String?, personId: UUID?, groupId: UUID): Gymnast =
        api.call { api.gymnasts.createGymnast(CreateGymnastRequest(groupId, if (personId == null) name else null, personId)) }
}

/** Gymnast list by group with name search; add, move and archive (board `Admin-Turner-Android`). `group` preselects the filter. */
@Composable
fun AdminTurnerScreen(me: Me, group: String?, snack: SnackbarHostState, onBack: () -> Unit, onPeople: () -> Unit, vm: AdminTurnerViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val scope = rememberCoroutineScope()
    // remembered per viewer; «Alle» when none or the group is gone
    var filter by rememberSaveable { mutableStateOf(group ?: GetuApp.prefs.getString(FILTER_KEY, null)) }
    var q by rememberSaveable { mutableStateOf("") }
    var archived by rememberSaveable { mutableStateOf(false) }
    var pickGroup by rememberSaveable { mutableStateOf(false) }
    var open by rememberSaveable { mutableStateOf<String?>(null) } // gymnast id or "new"
    val all = st.gymnasts.orEmpty()
    val sel = initialFilter(filter, st.groups.map { it.id.toString() })
    fun pick(v: String) { filter = v; GetuApp.prefs.edit().putString(FILTER_KEY, v).apply() }
    val list = visible(all, if (sel == "all") null else UUID.fromString(sel), archived).filter { it.name.contains(q.trim(), ignoreCase = true) }
    val byId = st.groups.associateBy { it.id }
    fun count(id: UUID?) = visible(all, id, archived).size
    val selLabel = if (sel == "all") "Alle (${count(null)})" else st.groups.find { it.id.toString() == sel }?.let { "${groupLabel(it.name, it.level)} (${count(it.id)})" } ?: ""
    val admin = Role.club_admin in me.roles

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("Turner:innen", onBack)
            Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                PickerField("Gruppe", selLabel) { pickGroup = true }
                GField("Suchen", q, { q = it })
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
                    Text("Archivierte anzeigen", Modifier.weight(1f))
                    Switch(archived, { archived = it }, Modifier.semantics { contentDescription = "Archivierte anzeigen" }, colors = SwitchDefaults.colors(checkedTrackColor = Tok.petrol, checkedThumbColor = Color.White))
                }
            }
            HorizontalDivider(color = Tok.line)
            if (st.error) ErrorText("Die Turner:innen konnten nicht geladen werden.")
            LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 88.dp)) {
                if (st.gymnasts != null && list.isEmpty()) item { Muted("Keine Turner:innen in dieser Ansicht.", Modifier.padding(Tok.space4)) }
                items(list, key = { it.id }) { g ->
                    ListRow(g.name, listOf(g.groupId?.let { byId[it]?.let { r -> groupLabel(r.name, r.level) } } ?: "Keine Gruppe", if (g.archived) "Archiviert" else "", also(g)).filter { it.isNotEmpty() }.joinToString(" · "),
                        { open = g.id.toString() }, lead = { Text(g.name.take(1), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)) })
                    HorizontalDivider(color = Tok.line)
                }
                item { Muted("Turner:innen haben kein Login. Wer hier angelegt und einer Gruppe zugeteilt ist, erscheint in der Anwesenheitsliste.", Modifier.padding(Tok.space4)) }
            }
        }
        ExtendedFloatingActionButton(
            { open = "new"; scope.launch { vm.loadPeople() } }, Modifier.align(Alignment.BottomEnd).padding(Tok.space4).semantics { contentDescription = "Turner:in hinzufügen" },
            containerColor = Tok.petrol, contentColor = Color.White,
        ) { Icon(Icons.add, null); Text("  Turner:in") }
    }

    if (pickGroup) PickerSheet("Gruppe", listOf(Opt("all", "Alle · ${count(null)}")) + st.groups.map { Opt(it.id.toString(), "${groupLabel(it.name, it.level)} · ${count(it.id)}") }, sel, { pick(it); pickGroup = false }, { pickGroup = false })

    val g = all.find { it.id.toString() == open }
    if (g != null) androidx.compose.runtime.key(g.id) { GymnastDialog(g, st.groups, admin && also(g).isNotEmpty(), Role.js_coach in me.roles, { name, gid, js ->
        open = null
        val to = st.groups.find { it.id == gid }
        scope.launch {
            act(snack, vm::reload, if (gid != g.groupId) ({ vm.patch(g.id, UpdateGymnastRequest(groupId = g.groupId)) }) else null) {
                vm.patch(g.id, UpdateGymnastRequest(name = name.takeIf { it != g.name }, groupId = gid, jsNumber = js.takeIf { Role.js_coach in me.roles && it.isNotEmpty() && it != g.jsNumber })) // shortcut: a number cannot be cleared here (the client leaves unset fields out), clear it on the web
                if (gid != g.groupId && to != null) movedText(name, to.name) else "Gespeichert."
            }
        }
    }, {
        open = null
        scope.launch { act(snack, vm::reload, { vm.patch(g.id, UpdateGymnastRequest(groupId = g.groupId, archived = g.archived)) }) { vm.patch(g.id, UpdateGymnastRequest(groupId = g.groupId, archived = !g.archived)); if (g.archived) "${g.name} wiederhergestellt." else "${g.name} archiviert." } }
    }, { open = null; onPeople() }, { open = null }) }
    if (open == "new") AddDialog(st.groups, sel, st.people.orEmpty().filter { it.gymnastGroupId == null }, { name, pid, gid ->
        open = null
        scope.launch {
            act(snack, vm::reload) {
                val created = vm.create(name, pid, gid)
                pick(gid.toString())
                "${created.name} zu ${byId[gid]?.name} hinzugefügt"
            }
        }
    }) { open = null }
}

@Composable
private fun GymnastDialog(g: Gymnast, groups: List<GroupRef>, showLeitung: Boolean, jsCoach: Boolean, onSave: (String, UUID?, String) -> Unit, onArchive: () -> Unit, onPeople: () -> Unit, onClose: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(g.name) }
    var gid by rememberSaveable { mutableStateOf(g.groupId?.toString()) }
    var js by rememberSaveable { mutableStateOf(g.jsNumber.orEmpty()) }
    var pick by rememberSaveable { mutableStateOf(false) }
    val cur = groups.find { it.id.toString() == gid }
    FullDialog(g.name, "Speichern", name.isNotBlank(), { onSave(name.trim(), gid?.let(UUID::fromString), js.trim()) }, onClose) {
        GField("Name", name, { name = it })
        if (jsCoach) GField("J+S-Nummer", js, { js = it.filter(Char::isDigit).take(10) }, number = true, caption = "4 bis 10 Ziffern, für den NDS-Export.")
        PickerField("Gruppe", cur?.let { groupLabel(it.name, it.level) } ?: "– keine –") { pick = true }
        Muted("Wechsel verschiebt die Person in die andere Gruppe; bisherige Anwesenheiten bleiben.")
        if (showLeitung) GCard {
            Row(Modifier.padding(start = Tok.space4).heightIn(min = 64.dp), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text("Auch Leitung mit Login", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)); Muted("Gleiche Person unter «Personen und Logins»") }
                GTextButton("Öffnen", onPeople)
            }
        }
        GTextButton(if (g.archived) "Wiederherstellen" else "Archivieren", onArchive, Modifier.fillMaxWidth(), danger = !g.archived)
        Muted("Archivieren nimmt die Person aus der Anwesenheitsliste; die bisherigen Anwesenheiten bleiben erhalten.")
    }
    if (pick) PickerSheet("Gruppe", groups.map { Opt(it.id.toString(), groupLabel(it.name, it.level)) }, gid.orEmpty(), { gid = it; pick = false }, { pick = false })
}

@Composable
private fun AddDialog(groups: List<GroupRef>, current: String, people: List<Person>, onAdd: (String?, UUID?, UUID) -> Unit, onClose: () -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var pid by rememberSaveable { mutableStateOf("") }
    var existing by rememberSaveable { mutableStateOf(false) } // two-step choice: new person or an existing one
    var gid by rememberSaveable { mutableStateOf(groups.find { it.id.toString() == current }?.id?.toString() ?: groups.firstOrNull()?.id?.toString().orEmpty()) }
    var pick by rememberSaveable { mutableStateOf("") }
    val person = people.find { it.id.toString() == pid }
    val group = groups.find { it.id.toString() == gid }
    FullDialog("Turner:in hinzufügen", "Hinzufügen", group != null && (if (existing) person != null else name.isNotBlank()), { onAdd(name.trim().takeIf { !existing }, person?.id.takeIf { existing }, group!!.id) }, onClose) {
        GSegmented(listOf("Neue Person", "Bestehende Person"), if (existing) 1 else 0, { existing = it == 1; name = ""; pid = "" })
        if (existing) PickerField("Bestehende Person", person?.name ?: "Person wählen …") { pick = "person" }
        else GField("Vor- und Nachname", name, { name = it })
        Muted("Wer schon unter «Personen und Logins» steht, wird hier nur einer Gruppe zugeteilt.")
        PickerField("Gruppe", group?.let { groupLabel(it.name, it.level) } ?: "Gruppe wählen …") { pick = "group" }
    }
    when (pick) {
        "person" -> PickerSheet("Bestehende Person", people.map { Opt(it.id.toString(), if (Role.coach in it.roles) "${it.name} · ${uiRole(it.roles).label}" else it.name) }, pid, { pid = it; pick = "" }, { pick = "" }, search = true)
        "group" -> PickerSheet("Gruppe", groups.map { Opt(it.id.toString(), groupLabel(it.name, it.level)) }, gid, { gid = it; pick = "" }, { pick = "" })
    }
}
