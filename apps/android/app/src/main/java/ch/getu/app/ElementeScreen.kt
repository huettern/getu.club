package ch.getu.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.Element
import ch.getu.api.models.ElementAbbreviation
import ch.getu.api.models.ElementListInput
import ch.getu.api.models.ElementListInputItemsInner
import ch.getu.api.models.ElementListSummary
import ch.getu.api.models.AppendElementListItemsRequest
import ch.getu.app.logic.APPARATUS
import ch.getu.app.logic.ListKind
import ch.getu.app.logic.Filters
import ch.getu.app.logic.Indexed
import ch.getu.app.logic.levelName
import ch.getu.app.logic.NO_SW
import ch.getu.app.logic.appCode
import ch.getu.app.logic.buildIndex
import ch.getu.app.logic.cleanTitle
import ch.getu.app.logic.isHeld
import ch.getu.app.logic.code
import ch.getu.app.logic.norm
import ch.getu.app.logic.searchElements
import coil3.compose.AsyncImage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private const val PAGE = 60
private val SW = listOf("SW4", "SW5", "SW6", "SW7", NO_SW)
private fun swLabel(v: String) = if (v == NO_SW) "Ohne SW (K, B)" else v

/** The whole catalogue is loaded once; searching and filtering happen here, in `logic/ElementSearch.kt`. */
class ElementeViewModel : ViewModel() {
    data class State(val index: List<Indexed>? = null, val levels: List<String> = emptyList(), val abbr: List<ElementAbbreviation> = emptyList(), val error: Boolean = false)

    val state = MutableStateFlow(State())

    suspend fun load() {
        val api = GetuApp.api
        state.update { it.copy(error = false) }
        state.update {
            try {
                val els = api.call { api.elements.listElements() }
                val abbr = api.call { api.elements.listElementAbbreviations() }
                State(buildIndex(els), els.flatMap { it.levels }.distinct().sortedWith(::natural), abbr)
            } catch (e: ApiError) { it.copy(error = true) }
        }
    }
}

/** Numbers inside the text compare as numbers ("K2" before "K10"), as `localeCompare` with `numeric: true` does in `apps/web/src/planTable.ts`. */
private fun natural(a: String, b: String): Int {
    val ca = Regex("\\d+|\\D+").findAll(a).map { it.value }.toList()
    val cb = Regex("\\d+|\\D+").findAll(b).map { it.value }.toList()
    for (i in 0 until minOf(ca.size, cb.size)) {
        val x = ca[i]
        val y = cb[i]
        val c = if (x[0].isDigit() && y[0].isDigit()) x.toBigInteger().compareTo(y.toBigInteger()) else ch.getu.app.logic.deCompare(x, y)
        if (c != 0) return c
    }
    return ca.size.compareTo(cb.size)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ElementeScreen(snack: SnackbarHostState, lists: Boolean, onBack: () -> Unit, onOpen: (Int) -> Unit, onLists: () -> Unit, vm: ElementeViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { if (st.index == null) vm.load() }
    val scope = rememberCoroutineScope()
    // Kept across the trip to an element page, in the nav entry's saved state.
    var q by rememberSaveable { mutableStateOf("") }
    var app by rememberSaveable { mutableStateOf("") }
    var swCsv by rememberSaveable { mutableStateOf("") }
    var group by rememberSaveable { mutableStateOf("") }
    var level by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableStateOf(PAGE) }
    var selecting by rememberSaveable { mutableStateOf(false) }
    var selectedCsv by rememberSaveable { mutableStateOf("") }
    var sheet by rememberSaveable { mutableStateOf("") }
    var onlySel by rememberSaveable { mutableStateOf(false) }
    var adding by rememberSaveable { mutableStateOf<List<Int>?>(null) }

    val sw = swCsv.split(',').filter { it in SW }
    val f = Filters(app, sw, if (app.isEmpty()) "" else group, level)
    val selected = selectedCsv.split(',').filter { it.isNotEmpty() }.map { it.toInt() }
    LaunchedEffect(q, app, swCsv, group, level) { limit = PAGE }

    val index = st.index
    val r = remember(index, st.abbr, q, f) { index?.let { searchElements(it, q, st.abbr, f) } }
    val groups = remember(index, app) { index.orEmpty().map { it.e }.filter { appCode(it) == app }.flatMap { it.groups }.distinct() }
    val filtered = q.isNotBlank() || app.isNotEmpty() || sw.isNotEmpty() || group.isNotEmpty() || level.isNotEmpty()
    fun reset() { q = ""; app = ""; swCsv = ""; group = ""; level = "" }
    fun toggle(id: Int) { selectedCsv = (if (id in selected) selected - id else selected + id).joinToString(",") }

    Column(Modifier.fillMaxSize()) {
        AppBar("Elemente", onBack)
        if (lists) ElementeTabs(0) { if (it == 1) onLists() }
        SearchField(q) { q = it }
        // What the abbreviations in the query were read as; the full list is behind the «?».
        Row(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            Text(
                if (r != null && r.exps.isNotEmpty()) buildAnnotatedString {
                    append("Gesucht nach: ")
                    r.exps.forEachIndexed { i, x ->
                        if (i > 0) append("  ")
                        withStyle(SpanStyle(color = Tok.inkMuted)) { append(x.from) }
                        append(" → ")
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(x.to) }
                    }
                } else buildAnnotatedString { append("Abkürzungen: rw, vw, geh …") },
                Modifier.weight(1f), color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall,
            )
            GTextButton("? Abkürzungen", { sheet = "abk" })
        }
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space2)) {
            GChip("Gerät" + if (app.isNotEmpty()) ": ${code(app)}" else "", app.isNotEmpty(), { sheet = "g" }, dropdown = true)
            GChip("Schwierigkeit" + if (sw.isNotEmpty()) ": ${sw.size}" else "", sw.isNotEmpty(), { sheet = "sw" }, dropdown = true)
            GChip("Gruppe" + if (group.isNotEmpty() && app.isNotEmpty()) ": $group" else "", group.isNotEmpty() && app.isNotEmpty(), { sheet = "gr" }, dropdown = true)
            GChip("Stufe" + if (level.isNotEmpty()) ": $level" else "", level.isNotEmpty(), { sheet = "st" }, dropdown = true)
        }
        HorizontalDivider(color = Tok.line)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                st.error -> Column(Modifier.padding(Tok.space4), verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                    ErrorText("Die Elemente konnten nicht geladen werden.")
                    GButton("Nochmals versuchen", { scope.launch { vm.load() } })
                }
                r == null -> Muted("Lädt …", Modifier.padding(Tok.space4))
                else -> LazyColumn(Modifier.fillMaxSize()) {
                    val shown = if (onlySel) index.orEmpty().map { it.e }.filter { it.id in selected } else r.results
                    item {
                        Row(Modifier.fillMaxWidth().padding(start = Tok.space4, end = Tok.space2), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                            Text(buildAnnotatedString { withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("${shown.size}") }; append(if (onlySel) (if (shown.size == 1) " ausgewähltes Element" else " ausgewählte Elemente") else if (shown.size == 1) " Element" else " Elemente") }, style = MaterialTheme.typography.labelLarge)
                            if (filtered) GTextButton("Filter zurücksetzen", ::reset)
                            if (lists) GTextButton(if (selecting) "Fertig" else "Auswählen", { selecting = !selecting; selectedCsv = ""; onlySel = false })
                        }
                        // The row stays, so the list does not jump when selecting starts.
                        if (lists) Muted(if (selected.isNotEmpty()) "${selected.size} ausgewählt" else if (selecting) "Elemente antippen zum Auswählen" else "Auswählen, um zu Übung/Liste hinzuzufügen", Modifier.padding(horizontal = Tok.space4))
                    }
                    if (shown.isEmpty()) item {
                        Column(Modifier.padding(Tok.space4), verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                            Text("Kein Element gefunden.", style = MaterialTheme.typography.titleMedium)
                            Muted("Weniger Wörter versuchen oder Filter zurücksetzen. Gesucht wird im Titel und in der Elementgruppe.")
                            GButton("Alles zurücksetzen", ::reset)
                        }
                    }
                    items(shown.take(limit), key = { it.id }) { e ->
                        ElementRow(e, selecting, e.id in selected, { if (selecting) toggle(e.id) else onOpen(e.id) }, { adding = listOf(e.id) }, lists)
                        HorizontalDivider(color = Tok.line)
                    }
                    if (shown.size > limit) item { GTextButton("Weitere anzeigen (${shown.size - limit})", { limit += PAGE }, Modifier.fillMaxWidth()) }
                }
            }
        }
        if (selecting && selected.isNotEmpty()) {
            HorizontalDivider(color = Tok.line)
            Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    Text("${selected.size} ausgewählt", style = MaterialTheme.typography.titleMedium)
                    GTextButton(if (onlySel) "Alle Treffer zeigen" else "Auswahl anzeigen", { onlySel = !onlySel })
                }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(2f)) { GButton("Zu Übung/Liste hinzufügen", { adding = selected }, primary = true) }
                    Box(Modifier.weight(1f)) { GButton("Aufheben", { selectedCsv = ""; onlySel = false }) }
                }
            }
        }
    }

    val counts = r?.counts.orEmpty()
    when (sheet) {
        "g" -> PickerSheet(
            "Gerät", // No counts before the catalogue has loaded: «0» would read as «no elements».
            listOf(Opt("", "Alle Geräte" + (r?.let { " · ${it.total}" } ?: ""))) + APPARATUS.map { (c, n) -> Opt(c, "${c.uppercase()} $n" + (r?.let { " · ${counts[c] ?: 0}" } ?: ""), enabled = r == null || (counts[c] ?: 0) > 0) },
            app, { app = it; group = ""; sheet = "" }, { sheet = "" }, search = false,
        )
        "abk" -> InfoSheet("Abkürzungen", st.abbr.joinToString("\n") { "${it.abbr} = ${it.expansion}" } + "\n½ = 1/2 = halb. Gross/klein und Umlaute sind egal.") { sheet = "" }
        "sw" -> MultiSheet("Schwierigkeit", SW.map { it to swLabel(it) }, sw, { swCsv = it.joinToString(",") }) { sheet = "" }
        "gr" ->
            if (app.isEmpty()) InfoSheet("Elementgruppe", "Wähle zuerst ein Gerät.") { sheet = "" }
            else PickerSheet("Elementgruppe (${ch.getu.app.logic.appName(app)})", listOf(Opt("", "Alle Gruppen")) + groups.map { Opt(it, it) }, group, { group = it; sheet = "" }, { sheet = "" }, search = true)
        "st" -> PickerSheet("Stufe", listOf(Opt("", "Alle")) + st.levels.map { Opt(it, levelName(it)?.let { n -> "$it · $n" } ?: it) }, level, { level = it; sheet = "" }, { sheet = "" })
    }
    adding?.let { ids ->
        AddToSheet(ids, { adding = null }) { msg ->
            adding = null; selecting = false; selectedCsv = ""
            scope.launch { snack.currentSnackbarData?.dismiss(); snack.showSnackbar(msg) }
        }
    }
}

/** Material 3 (M3) search bar look: pill, search icon, clear button. */
@Composable
fun SearchField(q: String, onChange: (String) -> Unit) =
    OutlinedTextField(
        q, onChange, Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2).heightIn(min = 56.dp).semantics { contentDescription = "Elemente suchen" },
        placeholder = { Text("z. B. «rolle rw», «salto vw geh», «#222»", color = Tok.inkMuted, maxLines = 1) },
        leadingIcon = { Icon(Icons.search, null, tint = Tok.inkMuted) },
        trailingIcon = if (q.isEmpty()) null else ({ IconButton({ onChange("") }) { Icon(Icons.close, "Suche leeren", tint = Tok.inkMuted) } }),
        singleLine = true, shape = RoundedCornerShape(28.dp),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
        colors = OutlinedTextFieldDefaults.colors(
            unfocusedBorderColor = Tok.line, focusedBorderColor = Tok.petrol, unfocusedContainerColor = Tok.surfaceRaised, focusedContainerColor = Tok.surfaceRaised,
        ),
    )

/** A small label in a hairline box: the apparatus and difficulty ones are bold (`strong`). */
@Composable
fun ElChip(text: String, strong: Boolean = false) =
    Text(
        text, Modifier.clip(MaterialTheme.shapes.small).background(if (strong) Tok.petrolSoft else Tok.surfaceRaised).border(BorderStroke(1.dp, if (strong) Tok.petrolSoft else Tok.line), MaterialTheme.shapes.small).padding(horizontal = 6.dp, vertical = 1.dp),
        color = Tok.ink, style = MaterialTheme.typography.labelSmall.copy(fontWeight = if (strong) FontWeight.Bold else FontWeight.Medium),
    )

/** Gerät (apparatus), difficulty and the first two levels (`more` = all of them). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ElChips(e: Element, more: Boolean = false) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        e.apparatus?.let { Apparatus(it, Modifier.clip(MaterialTheme.shapes.small).background(Tok.petrolSoft).padding(horizontal = 6.dp, vertical = 1.dp), MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold), Tok.ink) } ?: ElChip("–", true)
        if (isHeld(e.title)) ElChip("Halteelement")
        e.difficulty?.let { ElChip(it, true) }
        (if (more) e.levels else e.levels.take(2)).forEach { ElChip(it) }
        if (!more && e.levels.size > 2) ElChip("+${e.levels.size - 2}")
    }

@Composable
private fun ElementRow(e: Element, selecting: Boolean, checked: Boolean, onClick: () -> Unit, onAdd: () -> Unit, lists: Boolean) =
    Row(
        Modifier.fillMaxWidth().heightIn(min = 72.dp).selectable(checked, onClick = onClick, role = if (selecting) Role.Checkbox else Role.Button)
            .semantics { contentDescription = cleanTitle(e.title) }.padding(start = Tok.space4, top = Tok.space2, bottom = Tok.space2),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        if (selecting) Box(Modifier.size(24.dp).border(2.dp, if (checked) Tok.petrol else Tok.inkMuted, MaterialTheme.shapes.small).background(if (checked) Tok.petrol else Tok.surfaceRaised, MaterialTheme.shapes.small), Alignment.Center) {
            if (checked) Icon(Icons.check, null, Modifier.size(18.dp), tint = Tok.surfaceRaised)
        }
        Pictogram(e, true, Modifier.size(width = 84.dp, height = 42.dp))
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(cleanTitle(e.title), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis)
            ElChips(e)
            if (e.groups.isNotEmpty()) Muted(e.groups.joinToString(" / "))
        }
        if (selecting || !lists) Box(Modifier.size(Tok.space2)) else IconButton(onAdd) { Icon(Icons.add, "Zu Übung oder Liste: ${cleanTitle(e.title)}", tint = Tok.petrol) }
    }

/** The drawing from the API (login-only, so Coil uses the app's authenticated client); an empty box where there is none. */
@Composable
fun Pictogram(e: Element, thumb: Boolean, modifier: Modifier) =
    e.pictogram?.let { AsyncImage(GetuApp.api.pictogram(it, thumb), if (thumb) null else "Piktogramm: ${e.title}", modifier.background(Tok.surfaceRaised), contentScale = ContentScale.Fit) } ?: Box(modifier)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun InfoSheet(title: String, text: String, onDismiss: () -> Unit) =
    ModalBottomSheet(onDismiss) {
        Text(title, Modifier.padding(horizontal = Tok.space4), style = MaterialTheme.typography.titleMedium)
        Muted(text, Modifier.padding(Tok.space4).padding(bottom = Tok.space6))
    }

/** Several options; each one toggles. «Alle» (all) clears, «Fertig» (done) closes. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MultiSheet(title: String, options: List<Pair<String, String>>, selected: List<String>, onChange: (List<String>) -> Unit, onDone: () -> Unit) =
    ModalBottomSheet(onDone) {
        Text(title, Modifier.padding(horizontal = Tok.space4), style = MaterialTheme.typography.titleMedium)
        val all = listOf("" to "Alle") + options
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = Tok.space2)) {
            all.forEach { (v, label) ->
                val on = if (v.isEmpty()) selected.isEmpty() else v in selected
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(on, onClick = { onChange(if (v.isEmpty()) emptyList() else if (on) selected - v else selected + v) }, role = Role.Checkbox).padding(horizontal = Tok.space4),
                    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                ) {
                    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal))
                    if (on) Icon(Icons.check, "Ausgewählt", tint = Tok.petrol)
                }
            }
        }
        Box(Modifier.padding(horizontal = Tok.space4).padding(bottom = Tok.space6)) { GButton("Fertig", onDone, primary = true) }
    }

private const val MAX_ITEMS = 60

/** Add elements to an existing Übung (routine) or Liste (list), as `apps/web/src/AddToList.tsx` does. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
/** `onDone` gets the snackbar text; the caller shows it, because this sheet leaves the composition (and its scope) at once. */
fun AddToSheet(ids: List<Int>, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    val api = GetuApp.api
    val scope = rememberCoroutineScope()
    var lists by remember { mutableStateOf<List<ElementListSummary>?>(null) }
    var pickedId by rememberSaveable { mutableStateOf<java.util.UUID?>(null) }
    val picked = lists?.find { it.id == pickedId }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var newName by rememberSaveable { mutableStateOf<String?>(null) }
    var newRoutine by rememberSaveable { mutableStateOf(false) }
    var newApp by rememberSaveable { mutableStateOf("") }
    var f by rememberSaveable { mutableStateOf("") }
    var showApps by remember { mutableStateOf(false) }
    // The new list keeps its id until the draft changes: a retry after a lost answer must not make a second one.
    val newId = rememberSaveable(newName, newRoutine, newApp) { java.util.UUID.randomUUID() }
    LaunchedEffect(Unit) {
        try { lists = elementLists(api, GetuApp.keys) } catch (e: ApiError) { lists = emptyList(); err = errText(e) }
    }
    val sorted = lists.orEmpty().filter { norm(it.name).contains(norm(f)) }.sortedByDescending { it.updatedAt }
    val recent = sorted.take(5)
    val rest = sorted.drop(5).sortedWith { a, b -> ch.getu.app.logic.deCompare(a.name, b.name) }
    /** Appends to the picked list, or first creates the one called `newName` («Anlegen», create). */
    fun add(create: String? = null, routine: Boolean = false, app: String = "") = scope.launch {
        val l = picked
        if (ids.size + (if (create != null) 0 else l?.itemCount ?: return@launch) > MAX_ITEMS) { err = "Eine Liste hat höchstens $MAX_ITEMS Elemente."; return@launch }
        busy = true
        err = ""
        try {
            // A new list is created with its items in one request: two calls once left an empty list behind when the second one failed.
            val target = if (create != null) {
                val id = newId
                val (nameCt, assigneesCt) = GetuApp.keys.unlocking { GetuApp.keys.listCts(id, create, emptyList(), emptyList()) }
                // 409 `id_taken`: the earlier attempt did arrive.
                try { api.call { api.elements.createElementList(ElementListInput(kind = if (routine) ListKind.routine else ListKind.list, name = create, items = ids.map { ElementListInputItemsInner(elementId = it) }, people = emptyList(), groups = emptyList(), apparatus = if (routine) app else null, id = id, nameCt = nameCt, assigneesCt = assigneesCt)) } } catch (e: ApiError) { if (e.code != "id_taken") throw e }
                id to create
            }
            else { val t = l!!; once("items ${t.id} $ids", ids.size) { item -> api.call { api.elements.appendElementListItems(t.id, AppendElementListItemsRequest(ids, item)) } }; t.id to t.name }
            onDone("${if (ids.size == 1) "1 Element" else "${ids.size} Elemente"} zu «${target.second}» hinzugefügt.")
        } catch (e: ApiError) { err = errText(e); busy = false }
        catch (e: ch.getu.app.crypto.ReadOnlyScope) { err = e.text; busy = false }
    }
    @Composable fun row(l: ElementListSummary) =
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(picked?.id == l.id, enabled = !busy, onClick = { pickedId = l.id; newName = null }, role = Role.RadioButton).padding(horizontal = Tok.space4),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(l.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (picked?.id == l.id) FontWeight.SemiBold else FontWeight.Normal))
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.CenterVertically) {
                    ElChip(if (l.kind == ListKind.routine) "Übung" else "Liste", l.kind == ListKind.routine)
                    Muted("${l.itemCount} ${if (l.itemCount == 1) "Element" else "Elemente"}")
                }
            }
            if (picked?.id == l.id) Icon(Icons.check, "Ausgewählt", tint = Tok.petrol)
        }
    if (showApps) PickerSheet("Gerät", APPARATUS.map { Opt(it.first, it.second) }, newApp, { newApp = it; showApps = false }, { showApps = false }, search = false)
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Row(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2), Alignment.Bottom) {
            Text("Zu Übung oder Liste", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Muted(if (ids.size == 1) "1 Element" else "${ids.size} Elemente")
        }
        if (!lists.isNullOrEmpty()) Box(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2)) { GField("Übungen und Listen suchen", f, { f = it }) }
        LazyColumn(Modifier.weight(1f, fill = false)) {
            if (lists == null) item { Muted("Lädt …", Modifier.padding(Tok.space4)) }
            else if (sorted.isEmpty() && err.isEmpty()) item { Muted("Es gibt noch keine Übung oder Liste.", Modifier.padding(Tok.space4)) }
            if (recent.isNotEmpty()) item { Text("Zuletzt geändert", Modifier.padding(start = Tok.space4, top = Tok.space4), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge) }
            items(recent, key = { it.id }) { row(it) }
            if (rest.isNotEmpty()) item { Text("Alle", Modifier.padding(start = Tok.space4, top = Tok.space4), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge) }
            items(rest, key = { it.id }) { row(it) }
        }
        Column(Modifier.imePadding().padding(Tok.space4).padding(bottom = Tok.space2), Arrangement.spacedBy(Tok.space2)) {
            val n = newName
            if (n == null) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                GTextButton("Neue Übung", { newName = ""; newRoutine = true; pickedId = null; newApp = "" }, Modifier.weight(1f))
                GTextButton("Neue Liste", { newName = ""; newRoutine = false; pickedId = null }, Modifier.weight(1f))
            }
            else {
                GField(if (newRoutine) "Name der neuen Übung" else "Name der neuen Liste", n, { newName = it.take(120) })
                if (newRoutine) PickerField("Gerät", APPARATUS.find { it.first == newApp }?.second ?: "Wählen …") { showApps = true }
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                    Box(Modifier.weight(1f)) { GButton("Abbrechen", { newName = null }) }
                    Box(Modifier.weight(1f)) { GButton("Anlegen", { add(n.trim(), newRoutine, newApp) }, primary = true, enabled = n.isNotBlank() && !busy && (!newRoutine || newApp.isNotEmpty())) }
                }
            }
            ErrorText(err)
            if (n == null) GButton("Hinzufügen", { add() }, primary = true, enabled = picked != null && !busy)
        }
    }
}
