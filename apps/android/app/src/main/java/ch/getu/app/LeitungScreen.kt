package ch.getu.app

import androidx.compose.runtime.setValue
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.foundation.layout.width
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.BoardEntry
import ch.getu.api.models.GroupSession
import ch.getu.api.models.TrainingRef
import ch.getu.app.logic.addDays
import ch.getu.app.logic.conflictQuestion
import ch.getu.app.logic.hasEnded
import ch.getu.app.logic.mondayOf
import ch.getu.app.logic.weekLabel
import ch.getu.app.logic.coLeadersLine
import ch.getu.app.logic.isOpen
import ch.getu.app.logic.startGroupLabel
import ch.getu.app.logic.foldDates
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.groupByDate
import ch.getu.app.logic.today
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate

/** Open slots of the next 60 days (the query of `apps/web/src/Board.tsx`). */
class LeitungViewModel : ViewModel() {
    data class State(val all: List<BoardEntry>? = null, val error: Boolean = false, val refreshing: Boolean = false)

    val state = MutableStateFlow(State())

    suspend fun reload() {
        state.update { it.copy(refreshing = true) }
        val from = LocalDate.parse(today())
        val api = GetuApp.api
        try {
            val names = peopleNames(api, GetuApp.keys)
            val all = api.call { api.board.listBoard("open", from, from.plusDays(60)) }.map { e ->
                fun GroupSession.named() = copy(slots = slots.map { x -> x.copy(person = x.person?.let(names::ref)) })
                e.copy(slot = e.slot.copy(person = e.slot.person?.let(names::ref)), groupSession = e.groupSession.named())
            }
            state.update { State(all) }
        } catch (e: ApiError) { state.update { it.copy(error = true, refreshing = false) } }
    }
}

/** The `Item` of `apps/web/src/Board.tsx`: colour square, bold title, muted lines, one action on the right. */
@Composable
fun SlotItem(t: TrainingRef, start: String, end: String, g: GroupSession, extra: String?, warn: Boolean = false, co: String? = null, below: @Composable () -> Unit = {}, action: @Composable () -> Unit) =
    Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(start = Tok.space4, end = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(vertical = Tok.space2)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tok.space2)) {
                ColorSquare()
                WithDisc(g) {
                    Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                        GroupDot(g.group.color)
                        Text(startGroupLabel(g.group.name, g.group.level), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                    }
                }
            }
            Muted("${t.name} · $start–$end" + if (co != null && g.resources.isEmpty()) " · ohne Geräteplan" else "")
            if (co != null) Muted(co)
            if (extra != null) Text(extra, color = if (warn) Tok.amber else Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
            below()
        }
        action()
    }

@OptIn(ExperimentalMaterial3Api::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun LeitungScreen(snack: SnackbarHostState, onMine: () -> Unit = {}, vm: LeitungViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val scope = rememberCoroutineScope()
    val api = GetuApp.api
    val from = today()
    var training by rememberSaveable { mutableStateOf("") }
    var possible by rememberSaveable { mutableStateOf(false) }
    var pick by rememberSaveable { mutableStateOf(false) }
    var later by rememberSaveable { mutableStateOf(false) }
    var confirm by rememberSaveable { mutableStateOf<String?>(null) }
    var openDays by rememberSaveable { mutableStateOf(listOf<String>()) }

    val all = st.all.orEmpty().filter { !hasEnded(it.session.date.toString(), it.session.endTime) }
    val trainings = all.map { it.session.training }.distinctBy { it.id }
    val shown = all.filter { (training.isEmpty() || it.session.training.id.toString() == training) && (!possible || it.myConflict == null) }
    val days = groupByDate(shown) { it.session.date.toString() }
    val fold = foldDates(days.map { it.first }, from)
    val nextWeeks = groupByDate(fold.next) { mondayOf(it) }
    val by = days.toMap()
    val n = all.count { it.session.date.toString() < addDays(from, 14) }

    fun take(e: BoardEntry) = scope.launch {
        val date = formatDay(e.session.date.toString())
        act(snack, vm::reload, undo = { api.call { api.board.releaseSlot(e.slot.id) } }) {
            api.call { api.board.claimSlot(e.slot.id) }
            "${startGroupLabel(e.groupSession.group.name, e.groupSession.group.level)} am $date übernommen"
        }
    }
    @Composable fun list(entries: List<BoardEntry>) = Column {
        entries.forEach { e ->
            val g = e.groupSession
            val date = formatDay(e.session.date.toString())
            SlotItem(e.session.training, e.session.startTime, e.session.endTime, g, e.myConflict?.let { "Du leitest dann schon ${it.group.name}" }, warn = true, co = coLeadersLine(g.slots)) {
                GButton("Übernehmen", { if (e.myConflict == null) take(e) else confirm = e.slot.id.toString() }, modifier = Modifier.semantics { contentDescription = "Übernehmen, ${startGroupLabel(g.group.name, g.group.level)}, $date" }.width(132.dp))
            }
        }
    }
    @Composable fun folded(d: String) {
        val on = isOpen(days.size, d in openDays)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { openDays = if (on) openDays - d else openDays + d }.padding(horizontal = Tok.space4)
                .semantics { contentDescription = "${formatDay(d)}, ${by.getValue(d).size} offen, ${if (on) "einklappen" else "ausklappen"}" },
            Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically,
        ) {
            Text(formatDay(d), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            Text("${by.getValue(d).size} offen", color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
            Icon(if (on) Icons.collapse else Icons.expand, null, tint = Tok.inkMuted)
        }
        if (on) list(by.getValue(d))
    }

    Column(Modifier.fillMaxSize()) {
        AppBar("Leiterplanung")
        PullToRefreshBox(st.refreshing, { scope.launch { vm.reload() } }, Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                if (st.error) Column(Modifier.padding(horizontal = Tok.space4)) { ErrorText("Die Leiterplanung konnte nicht geladen werden.") }
                if (st.all?.isEmpty() == true) Muted("Im Moment gibt es keine offenen Trainings.", Modifier.padding(horizontal = Tok.space4))
                if (all.isNotEmpty()) {
                    Text(buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("$n ${if (n == 1) "offener Platz" else "offene Plätze"}") }
                        append(" in den nächsten zwei Wochen")
                    }, Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2))
                    GTextButton("Meine nächsten Trainings", onMine, Modifier.padding(horizontal = Tok.space2))
                    Text("Training:", Modifier.padding(horizontal = Tok.space4), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge)
                    androidx.compose.foundation.layout.FlowRow(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        GChip(trainings.find { it.id.toString() == training }?.name ?: "Alle Trainings", training.isNotEmpty(), { pick = true }, dropdown = true)
                        GChip("Nur möglich für mich", possible, { possible = !possible })
                    }
                }
                fold.open.forEach { d ->
                    Row(Modifier.padding(start = Tok.space4, end = Tok.space4, top = Tok.space4, bottom = Tok.space2), verticalAlignment = Alignment.Bottom) {
                        Text(formatDay(d), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        Text("${by.getValue(d).size} offen", color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                    }
                    list(by.getValue(d))
                }
                nextWeeks.forEach { (_, ds) ->
                    Text(weekLabel(ds.first(), from), Modifier.padding(start = Tok.space4, end = Tok.space4, top = Tok.space4, bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                    ds.forEach { folded(it) }
                }
                if (fold.later.isNotEmpty()) {
                    GTextButton("Spätere Termine · ${fold.later.sumOf { by.getValue(it).size }} offen", { later = !later }, Modifier.padding(horizontal = Tok.space2))
                    if (isOpen(days.size, later)) fold.later.forEach { folded(it) }
                }
                ApparatusLegend()
            }
        }
    }
    all.find { it.slot.id.toString() == confirm }?.let { e ->
        AlertDialog(
            { confirm = null },
            confirmButton = { GTextButton("Übernehmen", { confirm = null; take(e) }) },
            dismissButton = { GTextButton("Abbrechen", { confirm = null }) },
            text = { Text(conflictQuestion(e.myConflict!!.group.name)) },
        )
    }
    if (pick) PickerSheet("Training", listOf(Opt("", "Alle Trainings")) + trainings.map { Opt(it.id.toString(), it.name, dot = true) }, training, { training = it; pick = false }, { pick = false })
}
