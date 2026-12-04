package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.GeneratePlanRequest
import ch.getu.api.models.PlanItemGroupsInner.Action
import ch.getu.api.models.PlanPreview
import ch.getu.api.models.PlanRange
import ch.getu.api.models.PlanSummary
import ch.getu.app.logic.PCell
import ch.getu.app.logic.PCol
import ch.getu.app.logic.PGroup
import ch.getu.app.logic.STATUS
import ch.getu.app.logic.abbr
import ch.getu.app.logic.addDays
import ch.getu.app.logic.generateLabel
import ch.getu.app.logic.buildPreview
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.mondayOf
import ch.getu.app.logic.seasonEnd
import ch.getu.app.logic.subCells
import ch.getu.app.logic.today
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What was asked and what came back; `key` tells whether the inputs changed since. */
class Loaded(val pv: PlanPreview, val key: String, val from: String, val to: String)

class AdminVorschauViewModel : ViewModel() {
    data class State(val loaded: Loaded? = null, val busy: Boolean = false, val error: String = "", val done: PlanSummary? = null)

    private val api = GetuApp.api
    val state = MutableStateFlow(State())

    suspend fun load(from: String, to: String, mode: String): Boolean {
        state.update { it.copy(busy = true) }
        return try {
            val pv = api.call { api.planning.previewPlan(PlanRange(java.time.LocalDate.parse(from), java.time.LocalDate.parse(to), PlanRange.Mode.entries.first { it.value == mode })) }
            state.update { it.copy(loaded = Loaded(pv, key(from, to, mode), from, to), busy = false, error = "", done = null) }
            true
        } catch (e: ApiError) { state.update { it.copy(busy = false, error = errText(e)) }; false }
    }

    /** Returns the API code of a refusal (`preview_stale` is handled by the screen), null on success. */
    suspend fun generate(allow: Boolean): String? {
        val l = state.value.loaded ?: return null
        state.update { it.copy(busy = true) }
        return try {
            val r = api.call { api.planning.generatePlan(GeneratePlanRequest(java.time.LocalDate.parse(l.from), java.time.LocalDate.parse(l.to), l.pv.token, GeneratePlanRequest.Mode.entries.first { it.value == modeOf(l.key) }, allow)) }
            state.update { it.copy(loaded = null, busy = false, error = "", done = r) }
            null
        } catch (e: ApiError) { state.update { it.copy(busy = false, error = if (e.code == "preview_stale") "" else errText(e)) }; e.code }
    }

    companion object {
        fun key(from: String, to: String, mode: String) = "$from|$to|$mode"
        fun modeOf(key: String) = key.substringAfterLast('|')
    }
}

private sealed interface Line {
    data class Day(val date: String, val note: String) : Line
    data class Training(val col: PCol) : Line
    data class Group(val key: String, val g: PGroup, val cell: PCell) : Line
}

/** Preview of the plan generation as a list per day (board `Admin-Trainingsplan-Vorschau-Android`). */
@Composable
fun AdminVorschauScreen(mode0: String, snack: SnackbarHostState, onBack: () -> Unit, vm: AdminVorschauViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var from by rememberSaveable { mutableStateOf(addDays(mondayOf(today()), 7)) }
    var to by rememberSaveable { mutableStateOf(seasonEnd(today(), from)) }
    var mode by rememberSaveable { mutableStateOf(mode0) }
    var onlyChanges by rememberSaveable { mutableStateOf(false) }
    var training by rememberSaveable { mutableStateOf("") }
    var allow by rememberSaveable { mutableStateOf(false) }
    var pickDate by rememberSaveable { mutableStateOf("") } // "from", "to" or ""
    var pickTraining by rememberSaveable { mutableStateOf(false) }
    var confirm by rememberSaveable { mutableStateOf(false) }
    val end = if (to < from) from else to
    val key = AdminVorschauViewModel.key(from, end, mode)
    val l = st.loaded
    val stale = l != null && l.key != key
    LaunchedEffect(Unit) { if (vm.state.value.loaded == null) vm.load(from, end, mode) }
    val table = remember(l) { l?.let { buildPreview(it.pv, it.from, it.to) } }
    val lines = remember(table, onlyChanges, training) { table?.let { lines(it, onlyChanges, training) }.orEmpty() }
    val clashes = l?.pv?.clashes.orEmpty()
    val s = l?.pv?.summary

    Column(Modifier.fillMaxSize()) {
        AppBar("Vorschau", onBack)
        LazyColumn(Modifier.weight(1f)) {
            item {
                Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
                    Muted("Nichts wird automatisch erzeugt. Die Vorschau zeigt, was sich ändern würde; erst «Plan generieren» schreibt es.")
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                        Box(Modifier.weight(1f)) { PickerField("Von", formatDate(from)) { pickDate = "from" } }
                        Box(Modifier.weight(1f)) { PickerField("Bis", formatDate(end)) { pickDate = "to" } }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                        Muted("Modus")
                        GSegmented(listOf("Nur fehlende", "An Regeln anpassen"), if (mode == "fill") 0 else 1, { mode = if (it == 0) "fill" else "rebuild" })
                    }
                    if (mode == "rebuild") Text("Achtung: Bestehende Termine in diesem Zeitraum werden überschrieben oder entfernt, auch wenn die Regeln sie anders vorsehen. Von Hand geänderte Termine bleiben. Prüfe die Vorschau, bevor du generierst.", color = Tok.amber, style = MaterialTheme.typography.labelLarge)
                    GButton("Vorschau aktualisieren", { scope.launch { vm.load(from, end, mode) } }, enabled = !st.busy)
                    ErrorText(st.error)
                    st.done?.let { d ->
                        GCard { Column(Modifier.padding(Tok.space4)) { Text("Plan erstellt", style = MaterialTheme.typography.titleMedium); Muted("${d.create} neu, ${d.update} überschrieben, ${d.remove} entfernt.") } }
                        GButton("Zum Trainingsplan", onBack)
                    }
                    if (stale) Muted("Die Vorschau ist veraltet. Aktualisiere sie, bevor du generierst.")
                }
            }
            if (l != null && s != null) {
                item {
                    Column(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        Text("${formatDate(l.from)} bis ${formatDate(l.to)}", style = MaterialTheme.typography.titleMedium)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Pill("+ Neu · ${s.create}", Tok.addSoft); Pill("≠ Überschrieben · ${s.update}", Tok.absentSoft) }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { Pill("= Bleibt · ${s.unchanged}"); Pill("Von Hand · ${s.kept}") }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { if (s.remove > 0) Pill("− Entfällt · ${s.remove}", Tok.absentSoft); Pill("– Kein Training · ${l.pv.skipped.size}") }
                        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                            FilterChip(training.isNotEmpty(), { pickTraining = true }, { Text(training.ifEmpty { "Alle Trainings" }) }, Modifier.heightIn(min = 48.dp), colors = chipColors())
                            FilterChip(onlyChanges, { onlyChanges = !onlyChanges }, { Text("Nur Änderungen") }, Modifier.heightIn(min = 48.dp), colors = chipColors())
                        }
                    }
                    HorizontalDivider(Modifier.padding(top = Tok.space2), color = Tok.line)
                }
                items(lines.size) { i ->
                    Box(Modifier.alpha(if (stale) 0.5f else 1f)) { LineRow(lines[i]) }
                }
                if (lines.isEmpty()) item { Muted(if (onlyChanges) "Keine Änderungen in dieser Ansicht." else "Keine Termine im Zeitraum.", Modifier.padding(Tok.space4)) }
                if (clashes.isNotEmpty()) item {
                    Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        ErrorText("${clashes.size} ${if (clashes.size == 1) "Gerätekonflikt" else "Gerätekonflikte"}.")
                        clashes.take(5).forEach { c ->
                            Muted("${formatDate(c.date.toString()).take(6)} · ${c.hall.name} · ${c.from}–${c.to} · ${DISC_NAME[c.discipline] ?: abbr(c.discipline)}: ${c.groups.joinToString(" und ") { it.group }}, die Halle hat nur ${c.capacity}")
                        }
                        if (clashes.size > 5) Muted("… und ${clashes.size - 5} weitere")
                        Muted("Rotation oder Hallen-Geräte anpassen, oder trotzdem generieren.")
                        SwitchRow("Konflikte in Kauf nehmen", allow, { allow = it })
                    }
                }
            }
        }
        HorizontalDivider(color = Tok.line)
        Row(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
            Text(if (s == null) "Noch keine Vorschau" else "${s.create} neu · ${s.update} überschrieben" + if (s.remove > 0) " · ${s.remove} entfällt" else "", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
            Box(Modifier.weight(1f)) { GButton(if (s != null && !stale) generateLabel(s.create + s.update) else "Plan generieren", { confirm = true }, primary = true, enabled = l != null && !stale && !st.busy && (clashes.isEmpty() || allow)) }
        }
    }

    if (pickDate == "from") GDatePicker(from, { from = it }, { pickDate = "" })
    if (pickDate == "to") GDatePicker(end, { to = it }, { pickDate = "" })
    if (pickTraining) PickerSheet("Training", listOf(Opt("", "Alle Trainings")) + table?.columns.orEmpty().map { Opt(it.name, it.name, it.color) }, training, { training = it; pickTraining = false }, { pickTraining = false })
    if (confirm && l != null && s != null) Confirm(
        "Plan generieren?", "${formatDate(l.from)} bis ${formatDate(l.to)} · ${s.create} neu, ${s.update} überschrieben" + (if (s.remove > 0) ", ${s.remove} entfernt" else "") + ". Vorher wird automatisch gesichert. Von Hand geänderte Termine bleiben.", "Generieren",
        {
            confirm = false
            scope.launch {
                when (val code = vm.generate(allow)) {
                    null -> { allow = false; snack.currentSnackbarData?.dismiss(); snack.showSnackbar("Plan generiert: ${vm.state.value.done?.let { "${it.create} neu, ${it.update} überschrieben" }}") }
                    "preview_stale" -> { vm.load(l.from, l.to, AdminVorschauViewModel.modeOf(l.key)); allow = false; snack.showSnackbar(errText(ApiError(409, code))) }
                    else -> {}
                }
            }
        }, { confirm = false }, danger = false,
    )
}

@Composable
private fun chipColors() = FilterChipDefaults.filterChipColors(selectedContainerColor = Tok.petrolSoft, selectedLabelColor = Tok.ink, containerColor = Tok.surfaceRaised, labelColor = Tok.ink)

private fun lines(t: ch.getu.app.logic.PreviewTable, onlyChanges: Boolean, training: String): List<Line> = t.rows.flatMap { r ->
    val groups = t.columns.filter { training.isEmpty() || it.name == training }.mapNotNull { c ->
        val cells = c.groups.mapNotNull { g -> r.cells[g.key]?.let { Line.Group(g.key, g, it) } }.filter { !onlyChanges || it.cell.action in listOf(Action.create, Action.update, Action.remove) }
        if (cells.isEmpty()) null else listOf<Line>(Line.Training(c)) + cells
    }.flatten()
    val note = r.labels.joinToString(", ").let { if (it.isEmpty()) "" else "– Kein Training · $it" }
    if (onlyChanges && groups.isEmpty()) emptyList() else listOf<Line>(Line.Day(r.date, note)) + groups
}

@Composable
private fun LineRow(line: Line) {
    when (line) {
        is Line.Day -> Column(Modifier.fillMaxWidth().background(Tok.surface).padding(horizontal = Tok.space4, vertical = Tok.space2)) {
            Text(formatDay(line.date), style = MaterialTheme.typography.titleMedium)
            if (line.note.isNotEmpty()) Muted(line.note)
        }
        is Line.Training -> Row(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space1).heightIn(min = 32.dp), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            ColorSquare(line.col.color); Text(line.col.name, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)); Muted(line.col.time)
        }
        is Line.Group -> {
            val a = line.cell.action
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                Text(line.g.name, Modifier.weight(0.8f), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                Text(
                    buildAnnotatedString {
                        val before = line.cell.before
                        if (a == Action.update && before != null) {
                            withStyle(SpanStyle(color = Tok.inkMuted, textDecoration = TextDecoration.LineThrough)) { append(before.joinToString(" ") { abbr(it) }) }
                            append("  →  ")
                            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(line.cell.now.joinToString(" ") { abbr(it) }) }
                        } else subCells(line.cell).forEachIndexed { i, x ->
                            if (i > 0) append("  ")
                            x.old?.let { withStyle(SpanStyle(color = Tok.inkMuted, textDecoration = TextDecoration.LineThrough)) { append(abbr(it)) } }
                            x.text?.let { append(abbr(it)) }
                        }
                    },
                    Modifier.weight(1f),
                )
                Pill(STATUS.getValue(a), if (a == Action.create) Tok.addSoft else if (a == Action.update || a == Action.remove) Tok.absentSoft else Tok.surface)
            }
            HorizontalDivider(color = Tok.line)
        }
    }
}
