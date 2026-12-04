package ch.getu.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.CalendarEntry
import ch.getu.api.models.CalendarKind
import ch.getu.api.models.CreateCalendarEntryRequest
import ch.getu.api.models.Hall
import ch.getu.api.models.ListAffectedSessions200ResponseInner
import ch.getu.api.models.PatchCalendarEntryRequest
import ch.getu.api.models.Training
import ch.getu.app.logic.CALENDAR_KINDS
import ch.getu.app.logic.Period
import ch.getu.app.logic.defaultNoTraining
import ch.getu.app.logic.filterEntries
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.scopeBody
import ch.getu.app.logic.scopeValue
import ch.getu.app.logic.today
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID

private val FAR = LocalDate.parse("2000-01-01") to LocalDate.parse("2100-12-31") // same window as the web

class CalendarForm(val label: String, val kind: CalendarKind, val from: String, val to: String, val scope: String, val noTraining: Boolean)

class AdminKalenderViewModel : ViewModel() {
    data class State(
        val entries: List<CalendarEntry>? = null, val affected: List<ListAffectedSessions200ResponseInner> = emptyList(),
        val trainings: List<Training> = emptyList(), val halls: List<Hall> = emptyList(), val error: Boolean = false,
    )

    private val api = GetuApp.api
    val state = MutableStateFlow(State())

    suspend fun reload() {
        try {
            val entries = api.call { api.rules.listCalendar(FAR.first, FAR.second) }
            val affected = api.call { api.rules.listAffectedSessions() }
            val trainings = api.call { api.rules.listTrainings() }
            val halls = api.call { api.rules.listHalls() }
            state.value = State(entries, affected, trainings.filter { !it.archived }, halls.filter { !it.archived })
        } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    /** Throws ApiError. */
    suspend fun save(old: CalendarEntry?, f: CalendarForm) {
        val (t, h) = scopeBody(f.scope)
        val from = LocalDate.parse(f.from)
        val to = LocalDate.parse(f.to)
        if (old == null) api.call { api.rules.createCalendarEntry(CreateCalendarEntryRequest(from, to, f.label, f.noTraining, t, h, f.kind)) }
        else api.call { api.rules.patchCalendarEntry(old.id, PatchCalendarEntryRequest(t, h, from, to, f.label, f.noTraining, f.kind)) }
    }

    suspend fun delete(id: UUID) { api.call { api.rules.deleteCalendarEntry(id) } }
}

private val PERIODS = listOf(Period.upcoming to "Ab heute", Period.past to "Vergangene", Period.all to "Alle")
private fun range(e: CalendarEntry) = if (e.from == e.to) formatDate(e.from.toString()) else "${formatDate(e.from.toString())} – ${formatDate(e.to.toString())}"

@Composable
fun AdminKalenderScreen(snack: SnackbarHostState, onBack: () -> Unit, onPreview: () -> Unit, vm: AdminKalenderViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val scope = rememberCoroutineScope()
    var period by rememberSaveable { mutableStateOf(Period.upcoming) }
    var kind by rememberSaveable { mutableStateOf<CalendarKind?>(null) }
    var pickKind by rememberSaveable { mutableStateOf(false) }
    var editing by rememberSaveable { mutableStateOf<String?>(null) } // entry id, or "new"
    val scopes = listOf(Opt("all", "Alle Trainings")) + st.trainings.map { Opt("t:${it.id}", "Training: ${it.name}", it.color) } + st.halls.map { Opt("h:${it.id}", "Halle: ${it.name}") }
    fun scopeLabel(e: CalendarEntry) = (scopes.find { it.value == scopeValue(e.trainingId, e.hallId) } ?: Opt("", "Archiviert")).label
    val rows = filterEntries(st.entries.orEmpty(), period, kind, today())

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("Kalender", onBack)
            Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                GSegmented(PERIODS.map { it.second }, PERIODS.indexOfFirst { it.first == period }, { period = PERIODS[it].first })
                GChip("Art: " + (CALENDAR_KINDS.find { it.first == kind }?.second ?: "Alle"), kind != null, { pickKind = true }, dropdown = true)
            }
            HorizontalDivider(color = Tok.line)
            if (st.error) ErrorText("Der Kalender konnte nicht geladen werden.")
            LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 88.dp)) {
                if (st.entries != null && rows.isEmpty()) item { Muted("Keine Einträge.", Modifier.padding(Tok.space4)) }
                items(rows, key = { it.id }) { e ->
                    ListRow(e.label, "${CALENDAR_KINDS.first { it.first == e.kind }.second} · ${range(e)}", { editing = e.id.toString() },
                        third = "${scopeLabel(e)} · ${if (e.noTraining) "Kein Training" else "Nur Hinweis"}")
                    HorizontalDivider(color = Tok.line)
                }
                if (st.affected.isNotEmpty()) item {
                    GCard(Modifier.padding(Tok.space4)) {
                        Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                            Text("Auswirkung auf den Plan", style = androidx.compose.material3.MaterialTheme.typography.titleMedium)
                            Muted("Der Kalender ändert bestehende Termine nie. Diese geplanten Termine liegen in einem Eintrag mit «Kein Training»:")
                            st.affected.forEach { a -> Text("${formatDay(a.date.toString())} · ${a.training.name} · ${a.entry.label}") }
                            GButton("Zur Vorschau", onPreview)
                        }
                    }
                }
            }
        }
        ExtendedFloatingActionButton(
            { editing = "new" }, Modifier.align(Alignment.BottomEnd).padding(Tok.space4).semantics { contentDescription = "Eintrag hinzufügen" },
            containerColor = Tok.petrol, contentColor = Color.White,
        ) { Icon(Icons.add, null); Text("  Eintrag") }
    }

    if (pickKind) PickerSheet("Art", listOf(Opt("", "Alle Arten")) + CALENDAR_KINDS.map { Opt(it.first.value, it.second) }, kind?.value.orEmpty(), { v -> kind = CALENDAR_KINDS.find { it.first.value == v }?.first; pickKind = false }, { pickKind = false })
    val entry = st.entries?.find { it.id.toString() == editing }
    if (editing == "new" || entry != null) androidx.compose.runtime.key(editing) { EntryDialog(entry, scopes, { f -> vm.save(entry, f); vm.reload(); editing = null; scope.launch { snack.showSnackbar("Gespeichert.") } },
        { scope.launch { act(snack, vm::reload) { vm.delete(entry!!.id); "Entfernt." } }; editing = null }, { editing = null }) }
}

private fun String.millis() = LocalDate.parse(this).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()

/** Full-screen create/edit (board `Admin-Kalender-Android`). `onSave` throws ApiError, shown in the dialog. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EntryDialog(entry: CalendarEntry?, scopes: List<Opt>, onSave: suspend (CalendarForm) -> Unit, onDelete: () -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var label by rememberSaveable { mutableStateOf(entry?.label.orEmpty()) }
    var kind by rememberSaveable { mutableStateOf(entry?.kind ?: CalendarKind.event) }
    var from by rememberSaveable { mutableStateOf(entry?.from?.toString() ?: today()) }
    var to by rememberSaveable { mutableStateOf(entry?.to?.toString() ?: today()) }
    var scopeV by rememberSaveable { mutableStateOf(entry?.let { scopeValue(it.trainingId, it.hallId) } ?: "all") }
    var noTraining by rememberSaveable { mutableStateOf(entry?.noTraining ?: false) }
    var pick by rememberSaveable { mutableStateOf("") } // kind, scope, from, to
    var confirmDelete by rememberSaveable { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val options = if (scopes.any { it.value == scopeV }) scopes else scopes + Opt(scopeV, "Archiviert")

    fun submit() {
        error = when {
            label.isBlank() -> "Bezeichnung fehlt. Gib dem Eintrag einen Namen."
            to < from -> "«Bis» liegt vor «Von». Wähle ein späteres Datum."
            else -> ""
        }
        if (error.isNotEmpty()) return
        busy = true
        scope.launch {
            try { onSave(CalendarForm(label.trim(), kind, from, to, scopeV, noTraining)) } catch (e: ApiError) { error = errText(e); busy = false }
        }
    }

    FullDialog(if (entry == null) "Neuer Eintrag" else "Eintrag bearbeiten", "Speichern", !busy, ::submit, onClose) {
        ErrorText(error)
        GField("Bezeichnung", label, { label = it })
        PickerField("Art", CALENDAR_KINDS.first { it.first == kind }.second) { pick = "kind" }
        PickerField("Von", formatDate(from)) { pick = "from" }
        PickerField("Bis", formatDate(to)) { pick = "to" }
        PickerField("Gilt für", options.first { it.value == scopeV }.label) { pick = "scope" }
        Muted("Alle Trainings, ein einzelnes Training oder eine Halle.")
        Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
            Muted("Wirkung")
            GSegmented(listOf("Kein Training", "Nur Hinweis"), if (noTraining) 0 else 1, { noTraining = it == 0 })
        }
        Muted("«Kein Training» lässt die betroffenen Termine beim Generieren aus; «Nur Hinweis» zeigt den Eintrag im Trainingsplan, das Training findet statt.")
        if (entry != null) GTextButton("Eintrag entfernen", { confirmDelete = true }, Modifier.fillMaxWidth(), danger = true)
    }

    when (pick) {
        "kind" -> PickerSheet("Art", CALENDAR_KINDS.map { Opt(it.first.value, it.second) }, kind.value, { v -> kind = CALENDAR_KINDS.first { it.first.value == v }.first; if (defaultNoTraining(kind)) noTraining = true; pick = "" }, { pick = "" })
        "scope" -> PickerSheet("Gilt für", options, scopeV, { scopeV = it; pick = "" }, { pick = "" })
        "from", "to" -> {
            val state = rememberDatePickerState((if (pick == "from") from else to).millis())
            DatePickerDialog(
                { pick = "" },
                { GTextButton("OK", { state.selectedDateMillis?.let { m -> Instant.ofEpochMilli(m).atZone(ZoneOffset.UTC).toLocalDate().toString().let { if (pick == "from") { from = it; if (to < it) to = it } else to = it } }; pick = "" }) },
                dismissButton = { GTextButton("Abbrechen", { pick = "" }) },
            ) { DatePicker(state) }
        }
    }
    if (confirmDelete) AlertDialog(
        { confirmDelete = false },
        confirmButton = { GTextButton("Entfernen", { confirmDelete = false; onDelete() }, danger = true) },
        dismissButton = { GTextButton("Abbrechen", { confirmDelete = false }) },
        title = { Text("Eintrag «${entry?.label}» entfernen?") },
        text = { Text("Bestehende Termine ändern sich dadurch nicht.") },
    )
}
