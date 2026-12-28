package ch.getu.app

import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.async
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.ElementList
import ch.getu.api.models.ElementListInput
import ch.getu.api.models.ElementListInputItemsInner
import ch.getu.api.models.GroupBase
import ch.getu.api.models.Participant
import ch.getu.api.models.PersonRef
import ch.getu.api.models.ReplaceElementListRequest
import ch.getu.app.logic.ListKind
import ch.getu.app.logic.APPARATUS
import ch.getu.app.logic.CATS
import ch.getu.app.logic.CAT_LABEL
import ch.getu.app.logic.Filters
import ch.getu.app.logic.ListItem
import ch.getu.app.logic.MAX_ITEMS
import ch.getu.app.logic.Status
import ch.getu.app.logic.checkRoutine
import ch.getu.app.logic.code
import ch.getu.app.logic.duplicates
import ch.getu.app.logic.groupLabel
import ch.getu.app.logic.move
import ch.getu.app.logic.searchElements
import ch.getu.app.logic.validate
import ch.getu.app.logic.whenText
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import ch.getu.app.crypto.UNREADABLE
import java.util.UUID

/** The editable copy of a list; apparatus and category are the contract's codes ("Bo", "K5"). */
data class Draft(val routine: Boolean, val name: String, val apparatus: String?, val category: String?, val items: List<ListItem>, val people: List<PersonRef>, val groups: List<PersonRef>) {
    /** Row keys are not content. */
    fun plain() = copy(items = items.map { it.copy(key = 0) })
}

private fun toDraft(l: ElementList) =
    Draft(l.kind == ListKind.routine, l.name, l.apparatus, l.category, l.items.mapIndexed { i, it -> ListItem(it.element, it.note.orEmpty(), i, it.id) }, l.people, l.groups)

private fun itemsOf(d: Draft) = d.items.map { GetuApp.keys.item(it.element.id, it.note.trim().ifEmpty { null }, it.id) }

class UebungViewModel : ViewModel() {
    data class State(
        val base: ElementList? = null, val draft: Draft? = null, val loadError: String = "", val err: String = "", val stale: Boolean = false,
        val busy: Boolean = false, val saved: Boolean = false, val people: List<Participant> = emptyList(), val groups: List<GroupBase> = emptyList(),
    ) { val dirty get() = draft != null && base != null && draft.plain() != toDraft(base).plain() }

    val state = MutableStateFlow(State())
    private var nextKey = 0
    /** The id of a copy not confirmed yet, per source state: a retry after a lost answer must not make a second one. */
    private var copyId: Pair<String, UUID>? = null

    private fun adopt(l: ElementList, saved: Boolean = false) {
        nextKey = l.items.size
        state.update { it.copy(base = l, draft = toDraft(l), stale = false, err = "", saved = saved, loadError = "") }
    }

    suspend fun load(id: UUID) {
        val api = GetuApp.api
        try { adopt(api.call { api.elements.getElementList(id) }.let { GetuApp.keys.shown(it, owners(api, GetuApp.keys)) }) }
        catch (e: ApiError) { state.update { it.copy(loadError = if (e.status == 404) "Diese Übung gibt es nicht (mehr)." else errText(e)) } }
    }

    /** People and groups for the assignee pickers; loaded once, failures leave the pickers empty. */
    suspend fun loadPeople() {
        val api = GetuApp.api
        if (state.value.people.isNotEmpty()) return
        try {
            val names = peopleNames(api, GetuApp.keys)
            val p = api.call { api.participants.listParticipants() }.filter { !it.archived }.map { it.copy(name = names[it.id] ?: it.name) }.let { l -> if (names.isEmpty()) l else l.sortedWith { a, b -> ch.getu.app.logic.byName(a.name, b.name) } }
            val g = api.call { api.schedule.listGroups() }.filter { !it.archived }.map(GetuApp.keys::shown)
            state.update { it.copy(people = p, groups = g) }
        } catch (e: ApiError) { state.update { it.copy(err = errText(e)) } }
    }

    fun edit(f: (Draft) -> Draft) = state.update { s -> s.draft?.let { s.copy(draft = f(it), saved = false) } ?: s }

    fun add(e: ch.getu.api.models.Element) {
        if ((state.value.draft?.items?.size ?: 0) >= MAX_ITEMS) { state.update { it.copy(err = "Höchstens $MAX_ITEMS Elemente.") }; return }
        edit { it.copy(items = it.items + ListItem(e, "", nextKey++)) }
    }

    /** Puts the row `from` where the row `to` is. */
    fun swap(from: Int, to: Int) = edit { d ->
        val a = d.items.indexOfFirst { it.key == from }
        val b = d.items.indexOfFirst { it.key == to }
        if (a < 0 || b < 0) d else d.copy(items = d.items.toMutableList().apply { add(b, removeAt(a)) })
    }

    fun moveBy(key: Int, d: Int) = edit { x -> val i = x.items.indexOfFirst { it.key == key }; x.copy(items = move(x.items, i, d)) }

    suspend fun save() {
        val api = GetuApp.api
        val s = state.value
        val d = s.draft ?: return
        val base = s.base ?: return
        validate(if (d.routine) "routine" else "list", d.name, d.apparatus, d.items.size)?.let { m -> state.update { it.copy(err = m) }; return }
        state.update { it.copy(busy = true, err = "") }
        try {
            if (unreadable(d.name, *d.items.map { it.note }.toTypedArray(), *(d.people + d.groups).map { it.name }.toTypedArray())) { state.update { it.copy(busy = false, err = UNREADABLE_SAVE) }; return }
            val name = d.name.trim()
            val req = GetuApp.keys.unlocking {
                val (nameCt, assigneesCt) = GetuApp.keys.listCts(base.id, name, d.people.map { it.id }, d.groups.map { it.id })
                ReplaceElementListRequest(
                    kind = if (d.routine) ListKind.routine else ListKind.list, name = name,
                    items = itemsOf(d), people = d.people.map { it.id }, groups = d.groups.map { it.id }, updatedAt = base.updatedAt,
                    apparatus = d.apparatus, category = if (d.routine) d.category else null, nameCt = nameCt, assigneesCt = assigneesCt,
                )
            }
            adopt(api.call { api.elements.replaceElementList(base.id, req) }.let { GetuApp.keys.shown(it, owners(api, GetuApp.keys)) }, saved = true)
        } catch (e: ch.getu.app.crypto.ReadOnlyScope) {
            state.update { it.copy(err = e.text) }
        } catch (e: ApiError) {
            if (e.code == "list_stale") state.update { it.copy(stale = true) } else state.update { it.copy(err = errText(e)) }
        }
        state.update { it.copy(busy = false) }
    }

    /** «Verwerfen»: back to the saved list. A tab change keeps this ViewModel, so the draft must go. */
    fun discard() = state.update { s -> s.copy(draft = s.base?.let(::toDraft), err = "") }

    /** «Neu laden» (reload) after a 409 conflict: drops the draft. */
    suspend fun reload() { state.value.base?.let { load(it.id) } }

    suspend fun delete(): Boolean {
        val api = GetuApp.api
        val id = state.value.base?.id ?: return false
        return try { api.call { api.elements.deleteElementList(id) }; true } catch (e: ApiError) { state.update { it.copy(err = errText(e)) }; false }
    }

    /** Duplizieren (duplicate; `asList` false) or «Als Liste speichern» (save as list) from the saved list: a new list, assignees not copied; its id. */
    suspend fun copy(asList: Boolean): UUID? {
        val api = GetuApp.api
        val l = state.value.base ?: return null
        val routine = l.kind == ListKind.routine && !asList
        if (unreadable(l.name, *l.items.map { it.note.orEmpty() }.toTypedArray())) { state.update { it.copy(err = UNREADABLE_SAVE) }; return null }
        return try {
            val key = "$asList ${l.id} ${l.updatedAt}"
            val id = copyId?.takeIf { it.first == key }?.second ?: UUID.randomUUID().also { copyId = key to it }
            val name = (l.name + if (asList) " (Liste)" else " (Kopie)").take(120)
            val body = GetuApp.keys.unlocking {
                val (nameCt, assigneesCt) = GetuApp.keys.listCts(id, name, emptyList(), emptyList())
                ElementListInput(
                    kind = if (routine) ListKind.routine else ListKind.list, name = name,
                    items = l.items.map { GetuApp.keys.item(it.element.id, it.note, null) }, people = emptyList(), groups = emptyList(), apparatus = if (routine) l.apparatus else null, category = if (routine) l.category else null,
                    id = id, nameCt = nameCt, assigneesCt = assigneesCt,
                )
            }
            // 409 `id_taken`: the earlier attempt did arrive.
            try { api.call { api.elements.createElementList(body) } } catch (e: ApiError) { if (e.code != "id_taken") throw e }
            copyId = null
            id
        } catch (e: ApiError) { state.update { it.copy(err = errText(e)) }; null }
        catch (e: ch.getu.app.crypto.ReadOnlyScope) { state.update { it.copy(err = e.text) }; null }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UebungScreen(
    id: UUID, snack: SnackbarHostState, onBack: () -> Unit, onDeleted: () -> Unit, onOpenElement: (Int) -> Unit, onOpenList: (UUID) -> Unit, onPrint: () -> Unit,
    vm: UebungViewModel = viewModel(key = id.toString()),
) {
    val st by vm.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) { if (st.base == null) vm.load(id) }
    var menu by remember { mutableStateOf(false) }
    var sure by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    val d = st.draft
    val base = st.base
    val leave = leaveGuard(
        st.dirty, onBack, "Ungespeicherte Änderungen", "Deine Änderungen an «${base?.name.orEmpty()}» sind noch nicht gespeichert.", "Speichern",
        onSave = { vm.viewModelScope.async { vm.save() }.await(); !vm.state.value.dirty }, onDiscard = vm::discard,
    )
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar(base?.name ?: "Übung", leave) {
                if (base != null) {
                    IconButton(onPrint, enabled = !st.dirty) { Icon(Icons.print, "Drucken oder als PDF speichern") }
                    Box {
                        IconButton({ menu = true }) { Icon(Icons.moreVert, "Mehr") }
                        DropdownMenu(menu, { menu = false }, containerColor = Tok.surfaceRaised) {
                            DropdownMenuItem({ Text("Duplizieren") }, { menu = false; scope.launch { vm.copy(false)?.let(onOpenList) } }, enabled = !st.dirty)
                            if (base.kind == ListKind.routine) DropdownMenuItem({ Text("Als Liste speichern") }, { menu = false; scope.launch { vm.copy(true)?.let(onOpenList) } }, enabled = !st.dirty)
                            DropdownMenuItem({ Text("Löschen", color = Tok.absent) }, { menu = false; sure = true })
                        }
                    }
                }
            }
            if (d == null || base == null) {
                Column(Modifier.padding(Tok.space4)) { if (st.loadError.isNotEmpty()) ErrorText(st.loadError) else Muted("Lädt …") }
                return@Column
            }
            Editor(st, d, vm, Modifier.weight(1f), onOpenElement)
            HorizontalDivider(color = Tok.line)
            Row(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
                Muted(if (st.saved) "Gespeichert." else if (st.dirty) "Nicht gespeichert" else "", Modifier.weight(1f))
                GButton("Speichern", { vm.viewModelScope.launch { vm.save() } }, primary = true, enabled = st.dirty && !st.busy, modifier = Modifier)
            }
        }
        if (d != null) ExtendedFloatingActionButton(
            { adding = true }, Modifier.align(Alignment.BottomEnd).padding(end = Tok.space4, bottom = 88.dp),
            containerColor = Tok.petrol, contentColor = Color.White,
        ) { Icon(Icons.add, null); Text("  Element") }
    }
    if (sure && base != null) AlertDialog(
        { sure = false },
        confirmButton = { GTextButton("Ja, löschen", { sure = false; scope.launch { if (vm.delete()) onDeleted() } }, danger = true) },
        dismissButton = { GTextButton("Abbrechen", { sure = false }) },
        title = { Text("Löschen?") }, text = { Text("«${base.name}» wirklich löschen?") }, containerColor = Tok.surfaceRaised,
    )
    if (adding && d != null) AddElementSheet(d, vm) { adding = false }
}

private fun apparatusLabel(c: String) = "${c.uppercase()} · ${APPARATUS.first { it.first == c }.second}"

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Editor(st: UebungViewModel.State, d: Draft, vm: UebungViewModel, modifier: Modifier, onOpenElement: (Int) -> Unit) {
    val scope = rememberCoroutineScope()
    val lazy = rememberLazyListState()
    var dragKey by remember { mutableStateOf<Int?>(null) }
    var dragDy by remember { mutableFloatStateOf(0f) }
    var sheet by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { vm.loadPeople() }
    val dup = remember(d.items) { duplicates(d.items) }
    val base = st.base!!

    LazyColumn(modifier.fillMaxWidth(), lazy, PaddingValues(bottom = 120.dp)) {
        item("fields") {
            Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
                GField("Name", d.name, { vm.edit { x -> x.copy(name = it.take(120)) } })
                Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                    Muted("Art")
                    GSegmented(listOf("Übung", "Liste"), if (d.routine) 0 else 1, { i -> vm.edit { it.copy(routine = i == 0) } })
                }
                PickerField("Gerät", d.apparatus?.let(::apparatusLabel) ?: if (d.routine) "Gerät wählen …" else "Gemischt") { sheet = "app" }
                if (d.routine) PickerField("Geturnt in Kategorie", d.category?.let { CAT_LABEL[it] } ?: "Kategorie wählen …") { sheet = "cat" }
                Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                    Muted("Zugewiesen an")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                        (d.people.map { it to false } + d.groups.map { it to true }).forEach { (p, g) ->
                            Row(Modifier.background(Tok.petrolSoft, MaterialTheme.shapes.small).padding(start = 12.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
                                Text(p.name + if (g) " (Gruppe)" else "", style = MaterialTheme.typography.labelLarge)
                                if (p.name != UNREADABLE) IconButton({ vm.edit { x -> if (g) x.copy(groups = x.groups.filter { it.id != p.id }) else x.copy(people = x.people.filter { it.id != p.id }) } }, Modifier.size(40.dp)) { Icon(Icons.close, "${p.name} entfernen", Modifier.size(18.dp)) }
                                else Spacer(Modifier.width(12.dp)) // an assignee list that does not open is not editable: a save would replace it
                            }
                        }
                    }
                    PickerField("Turner:in hinzufügen", "Turner:in wählen …") { sheet = "people" }
                    PickerField("Gruppe hinzufügen", "Gruppe wählen …") { sheet = "groups" }
                }
                Muted("Geändert von ${base.updatedBy.name}, ${whenText(base.updatedAt)}")
            }
        }
        item("check") { CheckSection(d) }
        item("head") {
            Row(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                Text("${d.items.size} Elemente", style = MaterialTheme.typography.titleMedium)
                Muted(if (d.routine) "wie geturnt, letztes = Abgang" else "Reihenfolge frei")
            }
        }
        if (d.items.isEmpty()) item("none") { Muted("Noch keine Elemente. Such mit «Element» oder im Katalog und füge welche hinzu.", Modifier.padding(horizontal = Tok.space4)) }
        itemsIndexed(d.items, key = { _, it -> it.key }) { i, it ->
            val dragging = dragKey == it.key
            ItemRow(
                i, it, d, i in dup, dragging, dragDy, vm, onOpenElement,
                onDragStart = { dragKey = it.key; dragDy = 0f },
                onDragEnd = { dragKey = null; dragDy = 0f },
                onDrag = { dy ->
                    dragDy += dy
                    val info = lazy.layoutInfo.visibleItemsInfo
                    val cur = info.firstOrNull { x -> x.key == it.key }
                    if (cur != null) {
                        val centre = cur.offset + cur.size / 2 + dragDy
                        val t = info.firstOrNull { x -> x.key is Int && x.key != it.key && centre >= x.offset && centre < x.offset + x.size }
                        if (t != null) {
                            vm.swap(it.key, t.key as Int)
                            // The row now sits where the target was: keep it under the finger.
                            dragDy -= if (t.offset > cur.offset) t.size else -t.size
                        }
                    }
                },
            )
        }
        item("hint") { if (d.items.size > 1) Muted("Ziehgriff halten und schieben ordnet um. Bedienungshilfe: «Mehr» › Nach oben / Nach unten.", Modifier.padding(Tok.space4)) }
        item("err") {
            Column(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                if (st.stale) {
                    ErrorText(errText(ApiError(409, "list_stale")))
                    GButton("Neu laden", { scope.launch { vm.reload() } })
                }
                ErrorText(st.err)
            }
        }
    }

    when (sheet) {
        "app" -> PickerSheet("Gerät", (if (d.routine) emptyList() else listOf(Opt("", "Gemischt"))) + APPARATUS.map { Opt(it.first, apparatusLabel(it.first)) }, d.apparatus ?: "", { v -> vm.edit { it.copy(apparatus = v.ifEmpty { null }) }; sheet = "" }, { sheet = "" }, search = false)
        "cat" -> PickerSheet("Geturnt in Kategorie", CATS.map { Opt(it, CAT_LABEL.getValue(it)) }, d.category ?: "", { v -> vm.edit { it.copy(category = v) }; sheet = "" }, { sheet = "" }, search = false)
        "people" -> PickerSheet("Turner:in hinzufügen", st.people.filter { g -> d.people.none { it.id == g.id } }.map { Opt(it.id.toString(), it.name) }, "", { v ->
            st.people.firstOrNull { it.id.toString() == v }?.let { g -> if (d.people.size < 50) vm.edit { it.copy(people = it.people + PersonRef(g.id, g.name)) } }; sheet = ""
        }, { sheet = "" }, search = true)
        "groups" -> PickerSheet("Gruppe hinzufügen", st.groups.filter { g -> d.groups.none { it.id == g.id } }.map { Opt(it.id.toString(), groupLabel(it.name, it.level)) }, "", { v ->
            st.groups.firstOrNull { it.id.toString() == v }?.let { g -> if (d.groups.size < 20) vm.edit { it.copy(groups = it.groups + PersonRef(g.id, g.name)) } }; sheet = ""
        }, { sheet = "" }, search = false)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LazyItemScope.ItemRow(
    i: Int, it: ListItem, d: Draft, dup: Boolean, dragging: Boolean, dragDy: Float, vm: UebungViewModel, onOpenElement: (Int) -> Unit,
    onDragStart: () -> Unit, onDragEnd: () -> Unit, onDrag: (Float) -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val e = it.element
    Column(
        (if (dragging) Modifier.zIndex(1f).graphicsLayer { translationY = dragDy } else Modifier.animateItem())
            .fillMaxWidth().background(if (dragging) Tok.petrolSoft else Tok.surface),
    ) {
        Row(Modifier.fillMaxWidth().padding(start = 4.dp, top = Tok.space2, bottom = Tok.space2), Arrangement.spacedBy(4.dp), Alignment.Top) {
            Box(
                Modifier.size(40.dp, 48.dp).semantics { contentDescription = "Ziehgriff: ${e.title}" }.pointerInput(it.key) {
                    detectDragGestures({ onDragStart() }, { onDragEnd() }, { onDragEnd() }) { change, amount -> change.consume(); onDrag(amount.y) }
                },
                Alignment.Center,
            ) { Icon(Icons.drag, null, Modifier.size(24.dp), tint = Tok.inkMuted) }
            Text(if (d.routine) "${i + 1}" else "•", Modifier.padding(top = 12.dp).size(width = 20.dp, height = 24.dp), style = MaterialTheme.typography.labelLarge)
            Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Pictogram(e, true, Modifier.size(width = 63.dp, height = 32.dp))
                    Text(e.title, Modifier.weight(1f).clickable(role = androidx.compose.ui.semantics.Role.Button) { onOpenElement(e.id) }.padding(vertical = 2.dp), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    ElChips(e)
                    if (dup) Text("doppelt", color = Tok.absent, style = MaterialTheme.typography.labelSmall)
                    if (e.withdrawn) Text("nicht mehr im Katalog", color = Tok.absent, style = MaterialTheme.typography.labelSmall)
                    if (d.routine && d.apparatus != null && e.apparatus != d.apparatus) Text("anderes Gerät", color = Tok.absent, style = MaterialTheme.typography.labelSmall)
                }
                OutlinedTextField(
                    it.note, { n -> vm.edit { x -> x.copy(items = x.items.map { y -> if (y.key == it.key) y.copy(note = n.take(200)) else y }) } },
                    Modifier.fillMaxWidth().semantics { contentDescription = "Notiz zu ${e.title}" }, textStyle = MaterialTheme.typography.bodyMedium,
                    placeholder = { Text("Notiz (z. B. Verbindung, Hilfestellung)", color = Tok.inkMuted, style = MaterialTheme.typography.bodyMedium) }, singleLine = true,
                    shape = MaterialTheme.shapes.medium, keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = Tok.line, focusedBorderColor = Tok.petrol, unfocusedContainerColor = Tok.surfaceRaised, focusedContainerColor = Tok.surfaceRaised),
                )
            }
            Box {
                IconButton({ menu = true }) { Icon(Icons.moreVert, "Mehr zu ${e.title}") }
                DropdownMenu(menu, { menu = false }, containerColor = Tok.surfaceRaised) {
                    DropdownMenuItem({ Text("Nach oben") }, { menu = false; vm.moveBy(it.key, -1) }, enabled = i > 0)
                    DropdownMenuItem({ Text("Nach unten") }, { menu = false; vm.moveBy(it.key, 1) }, enabled = i < d.items.size - 1)
                    DropdownMenuItem({ Text("Entfernen", color = Tok.absent) }, { menu = false; vm.edit { x -> x.copy(items = x.items.filter { y -> y.key != it.key }) } })
                }
            }
        }
        HorizontalDivider(color = Tok.line)
    }
}

/** The routine check, folded away until opened. */
@Composable
private fun CheckSection(d: Draft) {
    val app = d.apparatus
    if (!d.routine || app == null) return
    var open by rememberSaveable { mutableStateOf(false) }
    val cat = d.category
    val res = remember(app, cat, d.items) { cat?.let { checkRoutine(app, it, d.items.map { i -> i.element.id }, d.items.associate { i -> i.element.id to i.element }) } }
    val title = "Prüfung für ${cat?.let { CAT_LABEL[it] } ?: "Kategorie"} · ${APPARATUS.first { it.first == app }.second}"
    Column(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2).border(1.dp, Tok.line, MaterialTheme.shapes.medium).background(Tok.surfaceRaised, MaterialTheme.shapes.medium)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = androidx.compose.ui.semantics.Role.Button, onClickLabel = if (open) "Zuklappen" else "Aufklappen") { open = !open }.padding(start = Tok.space4, end = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                Muted(res?.let { r -> r.format + if (r.totalDeduction > 0) " · Abzug total ${"%.2f".format(r.totalDeduction)}" else "" } ?: "Wähle eine Kategorie, um die Übung zu prüfen.")
            }
            Icon(if (open) Icons.collapse else Icons.expand, if (open) "Prüfung zuklappen" else "Prüfung aufklappen", tint = Tok.inkMuted)
        }
        if (open && res != null) Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
            res.checks.forEach { c ->
                val (icon, word, color) = when (c.status) {
                    Status.ok -> Triple("✓", "erfüllt", Tok.present)
                    Status.miss -> Triple("✗", "fehlt", Tok.absent)
                    Status.check -> Triple("?", "von Hand prüfen", Tok.amber)
                    Status.info -> Triple("i", "Hinweis", Tok.inkMuted)
                }
                // The word is for screen readers only (the `.sr` class in `apps/web/src/app.css`).
                val said = "$word: ${c.label}${if (c.status == Status.miss && (c.deduction ?: 0.0) > 0) " (−${"%.2f".format(c.deduction)})" else ""}"
                Row(Modifier.clearAndSetSemantics { contentDescription = said + if (c.text != c.label) ". ${c.text}" else "" }, Arrangement.spacedBy(Tok.space2)) {
                    Text(icon, Modifier.size(20.dp), color = color, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold))
                    Column(Modifier.weight(1f)) {
                        Text(said.substringAfter(": "))
                        if (c.text != c.label) Muted(c.text)
                    }
                    Muted(c.section)
                }
            }
            Muted("Nach STV «Weisungen Einzelgeräteturnen 2026». ✓ erfüllt · ✗ fehlt (mit Abzug) · ? von Hand prüfen. Hinweis, kein Ersatz für das Kampfgericht.")
        }
    }
}

/** Catalogue search, same engine as the Elemente tab, pre-filtered to the list's Gerät; the sheet stays open to add several. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddElementSheet(d: Draft, vm: UebungViewModel, cat: ElementeViewModel = viewModel(), onDone: () -> Unit) {
    val st by cat.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { if (st.index == null) cat.load() }
    var q by remember { mutableStateOf("") }
    var all by remember { mutableStateOf(false) }
    var added by remember { mutableStateOf("") }
    val f = Filters(if (all) "" else d.apparatus.orEmpty())
    val r = remember(st.index, st.abbr, q, f) { st.index?.let { searchElements(it, q, st.abbr, f) } }
    ModalBottomSheet(onDone) {
        Text("Element hinzufügen", Modifier.padding(horizontal = Tok.space4), style = MaterialTheme.typography.titleMedium)
        Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
            SearchField(q) { q = it }
            Muted("Gleiche Suche wie im Katalog" + if (d.apparatus != null && !all) ", vorgefiltert auf ${code(d.apparatus)}." else ".")
            if (d.apparatus != null) GTextButton(if (all) "Nur ${code(d.apparatus)} suchen" else "Im ganzen Katalog suchen", { all = !all })
            if (st.error) ErrorText("Die Elemente konnten nicht geladen werden.")
            if (r == null && !st.error) Muted("Lädt …")
            if (added.isNotEmpty()) Muted(added)
        }
        LazyColumn(Modifier.weight(1f, fill = false)) {
            items30(r?.results.orEmpty()) { e ->
                Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = Tok.space4), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Pictogram(e, true, Modifier.size(width = 84.dp, height = 42.dp))
                    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                        Text(e.title, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                        ElChips(e)
                    }
                    IconButton({ vm.add(e); added = "${e.title} hinzugefügt." }) { Icon(Icons.add, "${e.title} hinzufügen", tint = Tok.petrol) }
                }
                HorizontalDivider(color = Tok.line)
            }
            if ((r?.results?.size ?: 0) > 30) item { Muted("Weitere Treffer: Suche eingrenzen.", Modifier.padding(Tok.space4)) }
        }
        Box(Modifier.padding(Tok.space4).padding(bottom = Tok.space2)) { GButton("Fertig", onDone, primary = true) }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.items30(l: List<ch.getu.api.models.Element>, row: @Composable (ch.getu.api.models.Element) -> Unit) =
    items(l.take(30), key = { it.id }) { row(it) }

private const val UNREADABLE_SAVE = "Speichern nicht möglich: Ein Wert dieser Übung lässt sich nicht lesen."
