package ch.getu.app

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.key
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.async
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.ElementDetail
import ch.getu.api.models.ElementHint
import ch.getu.api.models.ElementHintInput
import ch.getu.api.models.Me
import ch.getu.app.logic.ListKind
import ch.getu.app.logic.Role
import ch.getu.app.logic.Block
import ch.getu.app.logic.cleanTitle
import ch.getu.app.logic.levelName
import ch.getu.app.logic.Span
import ch.getu.app.logic.miniMarkdown
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID
import ch.getu.app.crypto.Fields

private const val MAX = 4000
private val WHEN = DateTimeFormatter.ofPattern("dd.MM.yyyy, HH:mm")
private fun whenText(t: java.time.OffsetDateTime) = t.atZoneSameInstant(ZoneId.of("Europe/Zurich")).format(WHEN)

class ElementViewModel : ViewModel() {
    data class State(val detail: ElementDetail? = null, val error: String = "")

    val state = MutableStateFlow(State())

    /** The club has the `lists` feature: without it `GET /element-lists` answers 403 `feature_off`, which replaces the whole screen. */
    private var withLists = false

    suspend fun load(id: Int, lists: Boolean = withLists) {
        withLists = lists
        val api = GetuApp.api
        try {
            val d = api.call { api.elements.getElement(id) }
            val o = owners(api, GetuApp.keys)
            // The lists of an element are copies without an envelope: their names open from the list of lists.
            val names = if (!withLists || d.lists.isEmpty()) emptyMap() else try { elementLists(api, GetuApp.keys, o).associate { it.id to it.name } } catch (e: ApiError) { emptyMap() }
            state.value = State(GetuApp.keys.shown(d, o, names))
        } catch (e: ApiError) { state.update { State(it.detail, if (e.status == 404) "Dieses Element gibt es nicht." else errText(e)) } }
    }

    /** Creates (`hint == null`) or edits a Hinweis; the error text, or null when it worked. */
    /** `newId` is the row id of a new Hinweis; it stays the same when the save is tried again. */
    suspend fun saveHint(id: Int, hint: UUID?, body: String, newId: UUID): String? {
        val api = GetuApp.api
        if (ch.getu.app.unreadable(body)) return "Speichern nicht möglich: Der Hinweis lässt sich nicht lesen."
        return try {
            val row = hint ?: newId
            val ct = GetuApp.keys.unlocking { GetuApp.keys.seal(Fields.HINT_BODY, row, body) }
            suspend fun update() { api.call { api.elements.updateElementHint(row, ElementHintInput(body, bodyCt = ct)) } }
            // 409 `id_taken`: the earlier attempt did arrive; the text may have changed since.
            if (hint != null) update() else try { api.call { api.elements.createElementHint(id, ElementHintInput(body, id = row, bodyCt = ct)) } } catch (e: ApiError) { if (e.code != "id_taken") throw e; update() }
            load(id)
            null
        } catch (e: ApiError) { load(id); errText(e) }
        catch (e: ch.getu.app.crypto.ReadOnlyScope) { e.text }
    }

    suspend fun deleteHint(id: Int, hint: UUID): String? {
        val api = GetuApp.api
        return try { api.call { api.elements.deleteElementHint(hint) }; load(id); null } catch (e: ApiError) { load(id); errText(e) }
    }
}

@Composable
fun ElementScreen(id: Int, me: Me, snack: SnackbarHostState, onBack: () -> Unit, onOpenList: (java.util.UUID) -> Unit, vm: ElementViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val lists = ch.getu.app.logic.isOn(me.club?.features.orEmpty(), ch.getu.app.logic.Feature.lists)
    LaunchedEffect(id, lists) { vm.load(id, lists) }
    val d = st.detail?.takeIf { it.element.id == id }
    var adding by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    var dropping by remember { mutableStateOf(false) }
    val typed = typedDrafts.any { it.hint }
    val back = { if (typed) dropping = true else onBack() }
    BackHandler(typed) { dropping = true }
    if (dropping) AlertDialog(
        { dropping = false },
        confirmButton = { GTextButton("Verwerfen", { dropping = false; onBack() }, danger = true) },
        dismissButton = { GTextButton("Weiterschreiben", { dropping = false }) },
        title = { Text("Hinweis verwerfen?") },
        text = { Text("Der Hinweis ist noch nicht gespeichert.") },
        containerColor = Tok.surfaceRaised,
    )
    Column(Modifier.fillMaxSize()) {
        AppBar(d?.element?.title?.let(::cleanTitle) ?: "Element", back)
        if (d == null) {
            Column(Modifier.padding(Tok.space4)) { if (st.error.isNotEmpty()) ErrorText(st.error) else Muted("Lädt …") }
            return@Column
        }
        val e = d.element
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            if (e.pictogram != null) Pictogram(e, false, Modifier.fillMaxWidth().aspectRatio(8f / 3f))
            else Box(Modifier.fillMaxWidth().aspectRatio(8f / 3f).background(Tok.surfaceRaised), Alignment.Center) { Muted("Kein Piktogramm") }
            Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                Text(cleanTitle(e.title), style = MaterialTheme.typography.headlineMedium)
                ElChips(e, more = true)
                e.levels.mapNotNull { l -> levelName(l)?.let { "$l = $it" } }.takeIf { it.isNotEmpty() }?.let { Muted(it.joinToString(" · ")) }
                Muted("${e.groups.joinToString(" / ").ifEmpty { "Ohne Gruppe" }} · STV-Nr. ${e.id}")
                if (e.withdrawn) Text("Nicht mehr im Katalog.", color = Tok.absent, style = MaterialTheme.typography.labelLarge)
            }
            Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                Text("Ausführungskriterien", style = MaterialTheme.typography.titleMedium)
                if (e.criteria.isEmpty()) Muted("Im STV-Katalog stehen für dieses Element keine Kriterien.")
                e.criteria.forEach { Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) { Text("•"); Text(it) } }
            }
            HorizontalDivider(color = Tok.line)
            Column(verticalArrangement = Arrangement.spacedBy(Tok.space4)) {
                Text("Hinweise der Leitung", style = MaterialTheme.typography.titleMedium)
                if (d.hints.isEmpty()) Muted("Noch keine Hinweise. Was hilft beim Lernen dieses Elements?")
                d.hints.forEach { h -> key(h.id) { Hint(h, Role.club_admin in me.roles, id, vm) } }
                // Keyed by the count, so the form empties after a new Hinweis (note).
                HintEditor(id, null, vm, key = d.hints.size) {}
            }
            HorizontalDivider(color = Tok.line)
            if (lists) Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                Text("In Übungen und Listen", style = MaterialTheme.typography.titleMedium)
                if (d.lists.isEmpty()) Muted("Dieses Element steckt noch in keiner Übung oder Liste.")
                d.lists.forEach { l -> Text(buildAnnotatedString { append(l.name); withStyle(SpanStyle(color = Tok.inkMuted)) { append(" (${if (l.kind == ListKind.routine) "Übung" else "Liste"})") } }, Modifier.fillMaxWidth().clickable(role = androidx.compose.ui.semantics.Role.Button) { onOpenList(l.id) }.heightIn(min = 48.dp).wrapContentHeight(Alignment.CenterVertically), color = Tok.petrol) }
            }
        }
        HorizontalDivider(color = Tok.line)
        if (lists) Box(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4)) { GButton("Zu Übung oder Liste", { adding = true }, primary = true) }
    }
    if (adding) AddToSheet(listOf(id), { adding = false }) { msg ->
        adding = false
        scope.launch { vm.load(id) }
        scope.launch { snack.currentSnackbarData?.dismiss(); snack.showSnackbar(msg) }
    }
}

/** The mini-markdown tree as text: bold, italic, line breaks, bullets. */
@Composable
fun MarkdownText(src: String) = Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
    fun spans(l: List<Span>): AnnotatedString = buildAnnotatedString {
        l.forEach { s -> withStyle(SpanStyle(fontWeight = if (s.bold) FontWeight.Bold else null, fontStyle = if (s.italic) FontStyle.Italic else null)) { append(s.text) } }
    }
    miniMarkdown(src).forEach { b ->
        when (b) {
            is Block.Para -> Text(buildAnnotatedString { b.lines.forEachIndexed { i, l -> if (i > 0) append("\n"); append(spans(l)) } })
            is Block.Bullets -> b.items.forEach { i -> Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) { Text("•"); Text(spans(i)) } }
        }
    }
}

@Composable
private fun Hint(h: ElementHint, admin: Boolean, elementId: Int, vm: ElementViewModel) {
    val scope = rememberCoroutineScope()
    var edit by rememberSaveable { mutableStateOf(false) }
    var sure by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised, MaterialTheme.shapes.medium).padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(h.author.name) }
                append(" · ${whenText(h.createdAt)}${if (h.updatedAt != h.createdAt) " (bearbeitet)" else ""}${if (h.mine) " · von dir" else ""}")
            },
            color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal),
        )
        if (edit) HintEditor(elementId, h, vm) { edit = false } else MarkdownText(h.body)
        if (!edit && (h.mine || admin)) Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) {
            if (h.mine) GTextButton("Bearbeiten", { edit = true }, Modifier.semantics { contentDescription = "Hinweis von ${h.author.name} bearbeiten" })
            GTextButton("Hinweis löschen", { sure = true }, danger = true, modifier = Modifier.semantics { contentDescription = "Hinweis von ${h.author.name} löschen" })
        }
        ErrorText(err)
    }
    if (sure) AlertDialog(
        { sure = false },
        confirmButton = { GTextButton("Wirklich löschen", { sure = false; scope.launch { err = vm.deleteHint(elementId, h.id).orEmpty() } }, danger = true) },
        dismissButton = { GTextButton("Abbrechen", { sure = false }) },
        title = { Text("Hinweis löschen?") },
        text = { Text("Der Hinweis von ${h.author.name} ist dann weg.") },
        containerColor = Tok.surfaceRaised,
    )
}

/** Editor with the tabs «Schreiben» (write) and «Vorschau» (preview); a set `hint` means that hint is being edited. */
@Composable
private fun HintEditor(elementId: Int, hint: ElementHint?, vm: ElementViewModel, key: Int = 0, onDone: () -> Unit) {
    var text by rememberSaveable(key) { mutableStateOf(hint?.body.orEmpty()) }
    var tab by rememberSaveable { mutableStateOf(0) }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    // The row id of a new Hinweis stays until it is saved, so a retry after a lost answer does not add a second one.
    var row by rememberSaveable(key) { mutableStateOf(UUID.randomUUID()) }
    KeepDraft(text.isNotBlank() && text != hint?.body.orEmpty(), hint = true)
    val n = text.length
    val bad = text.isBlank() || n > MAX
    Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
        GSegmented(listOf("Schreiben", "Vorschau"), tab, { tab = it })
        if (tab == 0) OutlinedTextField(
            text, { text = it }, Modifier.fillMaxWidth().heightIn(min = 120.dp).semantics { contentDescription = if (hint != null) "Hinweis bearbeiten" else "Neuer Hinweis" },
            placeholder = { Text("Was hilft beim Lernen? **fett**, *kursiv*, Listen mit «- ».", color = Tok.inkMuted) },
            minLines = 4, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = Tok.inkMuted, focusedBorderColor = Tok.petrol, unfocusedContainerColor = Tok.surfaceRaised, focusedContainerColor = Tok.surfaceRaised),
        ) else Box(Modifier.fillMaxWidth().heightIn(min = 120.dp).background(Tok.surfaceRaised, MaterialTheme.shapes.medium).padding(Tok.space4).semantics { contentDescription = "Vorschau" }) {
            if (text.isBlank()) Muted("Nichts zu zeigen.") else MarkdownText(text)
        }
        Text("$n / $MAX${if (n > MAX) ": zu lang" else ""}", color = if (n > MAX) Tok.absent else Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
        ErrorText(err)
        Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) {
            Box(Modifier.weight(1f)) {
                GButton(if (hint != null) "Speichern" else "Hinweis speichern", {
                    scope.launch {
                        busy = true
                        err = vm.viewModelScope.async { vm.saveHint(elementId, hint?.id, text, row) }.await().orEmpty()
                        busy = false
                        if (err.isEmpty()) { if (hint == null) { text = ""; row = UUID.randomUUID() }; onDone() }
                    }
                }, primary = true, enabled = !bad && !busy)
            }
            if (hint != null) Box(Modifier.weight(1f)) { GButton("Abbrechen", onDone) }
        }
    }
}
