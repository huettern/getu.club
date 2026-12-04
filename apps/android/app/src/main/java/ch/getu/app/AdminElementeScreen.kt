package ch.getu.app

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.Element
import ch.getu.api.models.ElementAbbreviation
import ch.getu.api.models.ElementImport
import ch.getu.api.models.ElementsImportSummary
import ch.getu.api.models.ElementsPreview
import ch.getu.api.models.ElementsPreviewItemsInner.Action
import ch.getu.app.logic.abbrErrors
import ch.getu.app.logic.changeText
import ch.getu.app.logic.firstProblem
import ch.getu.app.logic.massWithdrawal
import ch.getu.app.logic.naturalCompare
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody

private fun sumText(s: ElementsImportSummary) = "${s.created} neu, ${s.changed} geändert, ${s.withdrawn} zurückgezogen, ${s.restored} wieder da"
private const val MAX_BYTES = 64L * 1024 * 1024
private const val SHOW = 100 // shortcut: long lists are cut, the counts above stay exact; add paging if admins need to review all
private val GROUPS = listOf(Action.create to "Neu", Action.update to "Geändert", Action.withdraw to "Zurückgezogen", Action.restore to "Wieder da")

class AdminElementeViewModel : ViewModel() {
    data class State(
        val elements: List<Element>? = null, val imports: List<ElementImport>? = null, val abbrs: List<ElementAbbreviation>? = null, val error: Boolean = false,
        // import
        val file: String = "", val size: Long = 0, val pv: ElementsPreview? = null, val importError: String = "", val done: String = "", val busy: Boolean = false, val forced: Boolean = false,
    )

    private val api = GetuApp.api
    val state = MutableStateFlow(State())
    private var bytes: ByteArray? = null // the file stays in memory, it is sent twice (preview, apply)

    suspend fun reload() {
        try {
            val e = api.call { api.elements.listElements(withdrawn = true) }
            val i = api.call { api.elements.listElementImports() }
            val a = api.call { api.elements.listElementAbbreviations() }
            state.update { it.copy(elements = e, imports = i, abbrs = a, error = false) }
        } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    suspend fun saveAbbrs(rows: List<ElementAbbreviation>) { api.call { api.elements.replaceElementAbbreviations(rows.map { ElementAbbreviation(it.abbr.trim(), it.expansion.trim()) }) } }

    fun reset() { bytes = null; state.update { it.copy(file = "", size = 0, pv = null, importError = "", done = "", busy = false, forced = false) } }

    suspend fun pick(ctx: Context, uri: Uri) {
        reset()
        val (name, size) = ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)) to c.getLong(c.getColumnIndexOrThrow(OpenableColumns.SIZE)) else null
        } ?: ("Datei" to 0L)
        state.update { it.copy(file = name, size = size) }
        if (size > MAX_BYTES) return state.update { it.copy(importError = "Die Datei ist zu gross.") }
        state.update { it.copy(busy = true) }
        bytes = withContext(Dispatchers.IO) { ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() } }
        preview()
    }

    private fun body() = bytes!!.toRequestBody("application/json".toMediaType())

    private suspend fun preview() {
        try {
            val pv = api.call { api.raw.previewImport(body()) }
            state.update { it.copy(pv = pv, busy = false, importError = "") }
        } catch (e: ApiError) {
            val p = if (e.code == "validation") firstProblem(String(bytes!!)) else ""
            state.update { it.copy(busy = false, importError = if (e.code == "validation") "Die Datei ist ungültig.${if (p.isNotEmpty()) " $p" else ""}" else errText(e)) }
        }
    }

    suspend fun apply(allow: Boolean) {
        val pv = state.value.pv ?: return
        state.update { it.copy(busy = true) }
        try {
            val r = api.call { api.raw.applyImport(pv.token, allow.takeIf { it }, body()) }
            bytes = null
            state.update { it.copy(done = "Import abgeschlossen: ${sumText(r)}.", pv = null, busy = false, importError = "") }
            reload()
        } catch (e: ApiError) {
            when (e.code) {
                "mass_withdrawal" -> state.update { it.copy(busy = false, forced = true, importError = "Es würden sehr viele Elemente zurückgezogen. Bestätige das unten extra.") }
                "preview_stale" -> { preview(); state.update { it.copy(importError = "Der Katalog hat sich inzwischen geändert. Die Vorschau wurde neu geladen.") } }
                else -> state.update { it.copy(busy = false, importError = errText(e)) }
            }
        }
    }
}

/** Admin › Elemente: status, data quality, entries to the import, the abbreviations and the history (board `Admin-Elemente-Android`). */
@Composable
fun AdminElementeScreen(onBack: () -> Unit, onOpen: (String) -> Unit, vm: AdminElementeViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val all = st.elements.orEmpty()
    val active = all.filter { !it.withdrawn }
    val last = st.imports?.maxByOrNull { it.createdAt }
    val levels = active.flatMap { it.levels }.groupingBy { it }.eachCount().toSortedMap { a, b -> naturalCompare(a, b) }
    Column(Modifier.fillMaxSize()) {
        AppBar("Elemente", onBack)
        if (st.error) ErrorText("Der Katalog konnte nicht geladen werden.")
        LazyColumn(Modifier.weight(1f)) {
            item { SectionTitle("Katalog") }
            item {
                Column(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Pill("${active.size} Elemente aktiv", Tok.petrolSoft); Pill("${all.size - active.size} zurückgezogen") }
                    Pill("${active.count { it.pictogram != null }} Piktogramme")
                    Muted(last?.let { "Letzter Import ${stamp(it.createdAt)} · ${it.person?.name ?: "System"} · ${sumText(it.summary)}" } ?: if (st.imports == null) "" else "Noch kein Import.")
                }
            }
            item { SectionTitle("Datenqualität") }
            item { Muted("Was im STV-Katalog fehlt oder auffällt.", Modifier.padding(horizontal = Tok.space4)) }
            item { Quality(active.count { it.apparatus == null }, "Elemente ohne Gerät") }
            item { Quality(active.count { it.pictogram == null }, "Elemente ohne Piktogramm") }
            item { Quality(levels.size, "Stufen-Codes ohne Namen", levels.entries.joinToString(", ") { "${it.key} (${it.value})" }) }
            item { SectionTitle("Verwalten") }
            item { ListRow("Katalog aktualisieren", "Datei prüfen und importieren", { onOpen("import") }); HorizontalDivider(color = Tok.line) }
            item { ListRow("Abkürzungen für die Suche", st.abbrs?.let { "${it.size} Einträge" }.orEmpty(), { onOpen("kuerzel") }); HorizontalDivider(color = Tok.line) }
            item { ListRow("Frühere Importe", st.imports?.let { "${it.size} ${if (it.size == 1) "Import" else "Importe"}" }.orEmpty(), { onOpen("importe") }); HorizontalDivider(color = Tok.line) }
        }
    }
}

@Composable
private fun Quality(n: Int, label: String, sub: String = "") = Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
    Text(n.toString(), Modifier.width(48.dp), style = MaterialTheme.typography.headlineMedium)
    Column(Modifier.weight(1f)) { Text(label); if (sub.isNotEmpty()) Muted(sub) }
}

@Composable
private fun Steps(current: Int) = Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    listOf("Datei wählen", "Vorschau", "Importieren").forEachIndexed { i, l ->
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(24.dp).background(if (i < current) Tok.petrol else if (i == current) Tok.petrolSoft else Tok.surface, CircleShape), Alignment.Center) {
                if (i < current) Icon(Icons.check, null, Modifier.size(14.dp), tint = Color.White) else Text("${i + 1}", style = MaterialTheme.typography.labelLarge)
            }
            Text(l, style = MaterialTheme.typography.labelLarge.copy(fontWeight = if (i == current) FontWeight.Bold else FontWeight.Normal))
        }
    }
}

/** Own screen: pick the file, review the preview, import (board `Admin-Elemente-Android`). */
@Composable
fun AdminImportScreen(snack: SnackbarHostState, onBack: () -> Unit, vm: AdminElementeViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { if (vm.state.value.elements == null) vm.reload() }
    var allow by rememberSaveable { mutableStateOf(false) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) scope.launch { allow = false; vm.pick(ctx, uri) } }
    val pv = st.pv
    val s = pv?.summary
    val n = s?.let { it.created + it.changed + it.withdrawn + it.restored } ?: 0
    val active = st.elements.orEmpty().count { !it.withdrawn }
    val mass = s != null && (st.forced || massWithdrawal(s.withdrawn, active))
    Column(Modifier.fillMaxSize()) {
        AppBar("Katalog aktualisieren", onBack)
        LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(Tok.space4), verticalArrangement = Arrangement.spacedBy(Tok.space4)) {
            item { Steps(if (st.done.isNotEmpty()) 3 else if (pv != null) 1 else 0) }
            item { Muted("Nur Admins, selten, wenn der STV den Katalog ändert. Wähle die Datei elements.json: Die Vorschau zeigt, was sich ändern würde. Noch nichts ist gespeichert.") }
            item { GButton(if (st.file.isEmpty()) "Datei wählen" else "Andere Datei wählen", { picker.launch(arrayOf("application/json", "*/*")) }, enabled = !st.busy) }
            if (st.file.isNotEmpty()) item { Muted("${st.file} · ${"%.1f".format(java.util.Locale.GERMAN, st.size / 1024.0 / 1024.0)} MB") }
            if (st.busy) item { Muted("Einen Moment …") }
            item { ErrorText(st.importError) }
            if (st.done.isNotEmpty()) item { GCard { Column(Modifier.padding(Tok.space4)) { Text(st.done) } } }
            if (pv != null && s != null) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                        Text("Vorschau", style = MaterialTheme.typography.titleMedium)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Pill("${s.created} neu", Tok.addSoft); Pill("${s.changed} geändert", Tok.petrolSoft) }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Pill("${s.withdrawn} zurückgezogen", Tok.absentSoft); Pill("${s.restored} wieder da") }
                        Pill("${s.unchanged} unverändert")
                        if (n == 0) Text("Der Katalog ist schon auf dem Stand dieser Datei.")
                    }
                }
                GROUPS.forEach { (a, label) ->
                    val items = pv.items.filter { it.action == a }
                    if (items.isNotEmpty()) item(key = a.value) { Expandable("$label (${items.size})", a == Action.update) { items.take(SHOW).forEach { i ->
                        Column(Modifier.fillMaxWidth().padding(vertical = Tok.space1)) {
                            Text("Nr. ${i.id}${i.apparatus?.let { x -> " · ${x.value.uppercase()}" } ?: ""} · ${i.title}", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                            i.changes?.forEach { Muted(changeText(it)) }
                        }
                    }; if (items.size > SHOW) Muted("… und ${items.size - SHOW} weitere") } }
                }
                if (mass) item {
                    Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                        ErrorText("Mehr als 10 % der Elemente würden zurückgezogen (zum Beispiel nach einem abgebrochenen Scrape). Prüfe die Datei, bevor du weitermachst.")
                        SwitchRow("Ja, so viele Elemente zurückziehen", allow, { allow = it })
                    }
                }
            }
        }
        if (pv != null) {
            HorizontalDivider(color = Tok.line)
            Row(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                GTextButton("Abbrechen", { vm.reset(); allow = false }, enabled = !st.busy)
                Box(Modifier.weight(1f)) { GButton("$n Änderungen importieren", { scope.launch { vm.apply(allow); if (vm.state.value.done.isNotEmpty()) snack.showSnackbar("Katalog aktualisiert.") } }, primary = true, enabled = !st.busy && n > 0 && (!mass || allow)) }
            }
        }
    }
}

@Composable
private fun Expandable(title: String, initiallyOpen: Boolean, content: @Composable () -> Unit) {
    var open by rememberSaveable { mutableStateOf(initiallyOpen) }
    GCard {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { open = !open }.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Icon(if (open) Icons.collapse else Icons.expand, null, tint = Tok.inkMuted)
        }
        if (open) Column(Modifier.padding(horizontal = Tok.space4).padding(bottom = Tok.space2)) { content() }
    }
}

/** Abbreviation list; one row opens the sheet, «+ Abkürzung» adds. The whole list is saved on every change (the contract replaces it). */
@Composable
fun AdminKuerzelScreen(snack: SnackbarHostState, onBack: () -> Unit, vm: AdminElementeViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf<Int?>(null) } // index, -1 = new
    val rows = st.abbrs.orEmpty()
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("Abkürzungen", onBack)
            if (st.error) ErrorText("Die Abkürzungen konnten nicht geladen werden.")
            LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 88.dp)) {
                item { Muted("Die Suche ersetzt ein Kürzel durch seine Bedeutung. «sw» allein = seitwärts; «sw» mit Ziffer ist die Schwierigkeit.", Modifier.padding(Tok.space4)); HorizontalDivider(color = Tok.line) }
                items(rows.size) { i -> ListRow(rows[i].abbr, rows[i].expansion, { open = i }); HorizontalDivider(color = Tok.line) }
            }
        }
        ExtendedFloatingActionButton({ open = -1 }, Modifier.align(Alignment.BottomEnd).padding(Tok.space4).semantics { contentDescription = "Abkürzung hinzufügen" }, containerColor = Tok.petrol, contentColor = Color.White) { Icon(Icons.add, null); Text("  Abkürzung") }
    }
    val i = open
    if (i != null && (i == -1 || i in rows.indices)) androidx.compose.runtime.key(i) {
        val cur = rows.getOrNull(i)
        var abbr by rememberSaveable { mutableStateOf(cur?.abbr.orEmpty()) }
        var exp by rememberSaveable { mutableStateOf(cur?.expansion.orEmpty()) }
        var error by remember { mutableStateOf("") }
        var busy by remember { mutableStateOf(false) }
        fun commit(next: List<ElementAbbreviation>, msg: String, bad: String = "") {
            if (bad.isNotEmpty()) { error = bad; return }
            scope.save({ busy = it }, { error = it }, { open = null; scope.launch { act(snack, vm::reload) { msg } } }) { vm.saveAbbrs(next) }
        }
        FormSheet(if (cur == null) "Abkürzung hinzufügen" else "Abkürzung", { open = null }) {
            ErrorText(error)
            GField("Kürzel", abbr, { abbr = it.lowercase().take(10) })
            GField("Bedeutet", exp, { exp = it.take(60) })
            GButton(if (cur == null) "Hinzufügen" else "Speichern", {
                val next = if (cur == null) rows + ElementAbbreviation(abbr, exp) else rows.mapIndexed { j, r -> if (j == i) ElementAbbreviation(abbr, exp) else r }
                commit(next, "Gespeichert.", abbrErrors(next)[if (cur == null) next.lastIndex else i])
            }, primary = true, enabled = !busy && (cur != null || rows.size < 200))
            if (cur != null) GTextButton("Entfernen", { commit(rows.filterIndexed { j, _ -> j != i }, "Entfernt.") }, Modifier.fillMaxWidth(), danger = true)
        }
    }
}

@Composable
fun AdminImporteScreen(onBack: () -> Unit, vm: AdminElementeViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    Column(Modifier.fillMaxSize()) {
        AppBar("Frühere Importe", onBack)
        LazyColumn {
            if (st.imports?.isEmpty() == true) item { Muted("Noch kein Import.", Modifier.padding(Tok.space4)) }
            items(st.imports.orEmpty(), key = { it.id }) { i ->
                Column(Modifier.fillMaxWidth().padding(Tok.space4)) { Text("${stamp(i.createdAt)} · ${i.person?.name ?: "–"}", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)); Muted(sumText(i.summary)) }
                HorizontalDivider(color = Tok.line)
            }
        }
    }
}
