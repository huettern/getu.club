package ch.getu.app

import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role as A11yRole
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.AddSlotRequest
import ch.getu.api.models.*
import ch.getu.app.logic.AbsenceKind
import ch.getu.app.logic.Packet
import ch.getu.app.logic.Role
import ch.getu.app.logic.SlotOrigin
import ch.getu.app.logic.TrainingStatus
import ch.getu.app.logic.Cell
import ch.getu.app.logic.Rotated
import ch.getu.app.logic.addDays
import ch.getu.app.logic.buildRotated
import ch.getu.app.logic.buildTable
import ch.getu.app.logic.canRelease
import ch.getu.app.logic.canTake
import ch.getu.app.logic.canSetUntil
import ch.getu.app.logic.dayToggle
import ch.getu.app.logic.untilInitial
import ch.getu.app.logic.untilError
import ch.getu.app.logic.untilWarning
import ch.getu.app.logic.hasEnded
import ch.getu.app.logic.filterDays
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.formatHeading
import ch.getu.app.logic.mondayOf
import ch.getu.app.logic.nextTraining
import ch.getu.app.logic.releaseDeadline
import ch.getu.app.logic.tableRange
import ch.getu.app.logic.text
import ch.getu.app.logic.today
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.UUID

/** One range for table, day list and navigator: two weeks from `from`. */
class PlanViewModel : ViewModel() {
    private val api = GetuApp.api

    data class State(
        val from: String = mondayOf(today()), val all: List<Day>? = null,
        val people: List<Person>? = null, val error: Boolean = false,
    )

    val state = MutableStateFlow(State())

    suspend fun reload() {
        val from = state.value.from
        try {
            val all = planDays(api, GetuApp.keys, LocalDate.parse(from), LocalDate.parse(addDays(from, 13)))
            // An answer for a range that was left meanwhile must not show under the new header.
            state.update { if (it.from == from) it.copy(all = all, error = false) else it }
        } catch (e: ApiError) {
            state.update { if (it.from == from) it.copy(error = true) else it }
        }
    }

    fun setFrom(from: String) {
        state.update { it.copy(from = from, all = null, error = false) }
        viewModelScope.launch { reload() }
    }

    suspend fun loadPeople() {
        if (state.value.people == null) try { state.update { it.copy(people = peopleNames(api, GetuApp.keys).let { n -> api.call { api.people.listPeople() }.map { p -> p.copy(name = n[p.id] ?: p.name) }.let { l -> if (n.isEmpty()) l else l.sortedWith { a, b -> ch.getu.app.logic.byName(a.name, b.name) } } }) } } catch (_: ApiError) {}
    }
}

private fun short(date: String) = "${formatDay(date).take(2)} ${date.takeLast(2).toInt()}."

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PlanScreen(me: Me, snack: SnackbarHostState, vm: PlanViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload() }
    val scope = rememberCoroutineScope()
    val api = GetuApp.api
    val now = today()
    var table by rememberSaveable { mutableStateOf(false) }
    var tid by rememberSaveable { mutableStateOf("all") }
    var mine by rememberSaveable { mutableStateOf(false) }
    var selDate by rememberSaveable { mutableStateOf<String?>(null) }
    var selGs by rememberSaveable { mutableStateOf<String?>(null) }
    var editing by rememberSaveable { mutableStateOf(false) }
    var pickTraining by rememberSaveable { mutableStateOf(false) }
    var report by rememberSaveable { mutableStateOf<ArrayList<String>?>(null) } // [date, group id, participant id or "", answer]
    var past by rememberSaveable { mutableStateOf(false) }

    val from = st.from
    val all = st.all.orEmpty()
    fun flt(days: List<Day>) = (if (tid == "all") days else filterDays(days, tid, me.id)).let { if (mine) filterDays(it, "mine", me.id) else it }
    val trainings = buildTable(all, from).trainings
    val cards = flt(all).filter { it.sessions.isNotEmpty() || (tid == "all" && !mine && it.calendar.isNotEmpty()) }
    val earlier = cards.filter { it.date.toString() < now }
    val shownCards = if (past) cards else cards.filter { it.date.toString() >= now }
    val next = nextTraining(all, now, me.id)
    val rot = buildRotated(all, from, me.id, mine)
    val manager = me.roles.any { it == Role.head_coach || it == Role.club_admin }

    val day = selDate?.let { sd -> all.find { it.date.toString() == sd } }
    val session = day?.sessions?.find { s -> s.groups.any { it.id.toString() == selGs } }
    val group = session?.groups?.find { it.id.toString() == selGs }
    fun pick(date: String, gs: UUID) { selDate = date; selGs = gs.toString() }
    fun close() { selDate = null; selGs = null; editing = false }
    fun run(undo: (suspend () -> Any?)? = null, block: suspend () -> String) { scope.launch { act(snack, vm::reload, undo, block) } }
    fun claim(slot: CoachSlot, g: GroupSession, date: String) =
        run(undo = { api.call { api.board.releaseSlot(slot.id) } }) { api.call { api.board.claimSlot(slot.id) }; "${g.group.name} am ${formatDay(date)} übernommen" }

    var busy by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf<StatusChange?>(null) }
    // One after another; `act` stops at the first failure, shows it and reloads.
    fun apply(c: StatusChange) {
        if (busy) return
        busy = true
        scope.launch { act(snack, { vm.reload(); busy = false }) { for (s in c.sessions) api.call { api.schedule.patchSession(s.id, PatchSessionRequest(status = c.status)) }; "" } }
    }

    Column(Modifier.fillMaxSize()) {
        AppBar("Trainingsplan", actions = {
            IconButton({ vm.setFrom(mondayOf(now)) }) { Icon(Icons.today, "Heute") }
        })
        @Composable fun weekHeader() {
            Column(Modifier.background(Tok.surfaceRaised).padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space2)) {
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    IconButton({ vm.setFrom(addDays(from, -7)) }) { Icon(Icons.chevron, "Vorherige Woche", Modifier.rotate(180f)) }
                    Text(tableRange(from), style = MaterialTheme.typography.titleMedium)
                    IconButton({ vm.setFrom(addDays(from, 7)) }) { Icon(Icons.chevron, "Nächste Woche") }
                }
                GSegmented(listOf("Tage", "Tabelle"), if (table) 1 else 0, { table = it == 1 })
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) {
                    GChip("Nur meine", mine, { mine = !mine })
                    // The Tabelle of `apps/web/src/phone.tsx` has no training filter, only «Nur meine»; this board shows both. The web wins where they differ.
                    if (!table) GChip(trainings.find { it.id.toString() == tid }?.name ?: "Alle Trainings", tid != "all", { pickTraining = true }, dropdown = true)
                }
            }
            HorizontalDivider(color = Tok.line)
        }
        @Composable fun notes() {
            ApparatusLegend()
            if (st.error) Box(Modifier.padding(Tok.space4)) { ErrorText("Der Plan konnte nicht geladen werden.") }
            if (st.all == null && !st.error) Box(Modifier.fillMaxWidth().padding(Tok.space6), Alignment.Center) { CircularProgressIndicator(color = Tok.petrol) }
        }
        BoxWithConstraints(Modifier.weight(1f)) {
        // In landscape or with large text a pinned header would fill the screen, so it scrolls with the content.
        val short = maxHeight < 480.dp * LocalDensity.current.fontScale
        Column(Modifier.fillMaxSize()) {
        if (!short) weekHeader()

        if (!table) {
            val threshold = with(LocalDensity.current) { 64.dp.toPx() }
            LazyColumn(
                Modifier.weight(1f).pointerInput(from) {
                    var dx = 0f
                    // Swipe right for the earlier week, left for the later week.
                    detectHorizontalDragGestures(onDragStart = { dx = 0f }, onDragEnd = { if (dx > threshold) vm.setFrom(addDays(from, -7)) else if (dx < -threshold) vm.setFrom(addDays(from, 7)) }) { _, d -> dx += d }
                },
                contentPadding = PaddingValues(bottom = Tok.space4), verticalArrangement = Arrangement.spacedBy(Tok.space4),
            ) {
                item { Column { if (short) weekHeader(); notes() } }
                val side = Modifier.padding(horizontal = Tok.space4)
                if (next != null) item {
                    GCard(side.clickable(role = A11yRole.Button) { pick(next.day.date.toString(), next.group.id) }) {
                        Column(Modifier.padding(Tok.space4).fillMaxWidth(), Arrangement.spacedBy(2.dp)) {
                            Text("DEIN NÄCHSTES TRAINING", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                            Text("${formatDay(next.day.date.toString())} · ${next.group.group.name} · ${next.session.startTime}", style = MaterialTheme.typography.titleMedium)
                            val others = next.group.slots.mapNotNull { x -> x.person?.takeIf { it.id != me.id }?.name }
                            listOf(disc(next.group), if (others.isEmpty()) "" else "mit ${others.joinToString(", ")}").filter { it.isNotEmpty() }.joinToString(" · ").let { if (it.isNotEmpty()) Muted(it) }
                        }
                    }
                }
                if (st.all != null && cards.isEmpty()) item { Text("In diesen zwei Wochen gibt es keine Trainings.", side) }
                if (earlier.isNotEmpty()) item { Box(side) { GButton(if (past) "Frühere Tage ausblenden" else "Frühere Tage anzeigen (${earlier.size})", { past = !past }) } }
                items(shownCards, key = { it.date.toString() }) { d ->
                    Box(side) { DaySection(d, all.first { it.date == d.date }, me, manager, busy, ::pick, ::claim, { report = it }) { if (it.question == null) apply(it) else ask = it } }
                }
            }
        } else Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            if (short) weekHeader()
            notes()
            if (st.all != null && rot.trainings.isEmpty()) Text(if (mine) "Du hast in diesen zwei Wochen keine Trainings." else "Keine Trainings.", Modifier.padding(Tok.space4))
            else PlanTableView(rot, rot.dates.indexOfFirst { it.date >= now }, ::pick)
            Muted("Zelle antippen öffnet die Gruppe.", Modifier.padding(Tok.space4))
        }
        }
        }
    }

    ask?.let { c ->
        AlertDialog(
            { ask = null },
            confirmButton = { GTextButton("Absagen", { ask = null; apply(c) }) },
            dismissButton = { GTextButton("Abbrechen", { ask = null }) },
            title = { Text(c.label) },
            text = { Text(c.question.orEmpty()) },
            containerColor = Tok.surfaceRaised,
        )
    }
    if (pickTraining) PickerSheet("Training", listOf(Opt("all", "Alle Trainings")) + trainings.map { Opt(it.id.toString(), it.name, dot = true) }, tid, { tid = it; pickTraining = false }, { pickTraining = false })
    if (day != null && session != null && group != null) {
        GroupSheet(day, session, group, me, manager, ::close, { editing = true }, ::claim, ::run, { report = it })
        if (editing && manager) EditSheet(session, group, st.people, { editing = false }, { h, b, done -> scope.launch { act(h, { vm.reload(); done() }, null, b) } }) { vm.loadPeople() }
    }
    report?.let { (date, groupId, personId, kind) ->
        val d = all.find { it.date.toString() == date }
        val g = d?.sessions?.flatMap { it.groups }?.find { it.group.id.toString() == groupId }?.group
        if (g != null) AbsenceSheet(date, g.id, g.name, personId, kind, d.participantAbsences.orEmpty(), { report = null }) { h, b, done -> scope.launch { act(h, { vm.reload(); done() }, null, b) } }
    }
}

/** A cancel or restore of whole sessions; `question` is null when nothing is asked first. */
private class StatusChange(val label: String, val question: String?, val sessions: List<Session>, val status: String)

@Composable
fun GChip(label: String, selected: Boolean, onClick: () -> Unit, dropdown: Boolean = false) =
    FilterChip(
        selected, onClick, { Text(label, style = MaterialTheme.typography.labelLarge) },
        trailingIcon = if (dropdown) ({ Icon(Icons.expand, null, Modifier.size(18.dp)) }) else null,
        colors = FilterChipDefaults.filterChipColors(
            containerColor = Tok.surfaceRaised, labelColor = Tok.ink, iconColor = Tok.ink,
            selectedContainerColor = Tok.petrolSoft, selectedLabelColor = Tok.ink, selectedTrailingIconColor = Tok.ink,
        ),
        border = FilterChipDefaults.filterChipBorder(true, selected, borderColor = Tok.inkMuted, selectedBorderColor = Tok.petrolSoft),
    )

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DaySection(
    d: Day, whole: Day, me: Me, manager: Boolean, busy: Boolean,
    pick: (String, UUID) -> Unit, claim: (CoachSlot, GroupSession, String) -> Unit, report: (ArrayList<String>) -> Unit, change: (StatusChange) -> Unit,
) {
    val date = d.date.toString()
    Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(formatHeading(date), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Column(horizontalAlignment = Alignment.End) {
                for ((k, label) in listOf(AbsenceKind.A to "Abwesend", AbsenceKind.E to "Eventuell")) {
                    val who = d.absences.filter { it.kind == k }.map { it.person.name }
                    if (who.isNotEmpty()) Muted("$label: ${who.joinToString(", ")}")
                }
            }
        }
        // The whole day, not the filtered one.
        if (manager) dayToggle(whole.sessions)?.let { (status, sessions) ->
            val off = status == TrainingStatus.cancelled
            val label = if (off) "Ganzen Tag absagen" else "Tag findet statt"
            GTextButton(label, { change(StatusChange(label, if (off) "Alle Trainings am ${formatDay(date)} fallen dann aus." else null, sessions, status)) }, Modifier.align(Alignment.End), enabled = !busy)
        }
        d.calendar.forEach { Muted(it.text) }
        val groupNames = d.sessions.flatMap { it.groups }.associate { it.group.id to it.group.name }
        d.clashes.forEach { c ->
            Text("Gerätekonflikt: ${c.from}–${c.to} · ${c.facility.name} · ${Packet.name(c.resource)}: ${c.groups.joinToString(" und ") { groupNames[it.groupId] ?: it.group }}, die Halle hat nur ${c.capacity}", color = Tok.absent, style = MaterialTheme.typography.labelLarge)
        }
        d.sessions.forEach { s ->
            Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised, MaterialTheme.shapes.medium).border(1.dp, Tok.line, MaterialTheme.shapes.medium)) {
                val off = s.status == TrainingStatus.cancelled
                Column(Modifier.fillMaxWidth().background(Tok.sportGetuSoft)) {
                    Row(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                        ColorSquare()
                        Text(s.training.name, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold, textDecoration = if (off) TextDecoration.LineThrough else null))
                        Muted("${s.startTime}–${s.endTime} · ${s.facility.name}")
                    }
                    if (manager && !hasEnded(date, s.endTime)) {
                        val label = if (off) "Findet statt" else "Training absagen"
                        val status = if (off) TrainingStatus.planned else TrainingStatus.cancelled
                        GTextButton(
                            label, { change(StatusChange(label, if (off) null else "${s.training.name} am ${formatDay(date)} fällt dann aus.", listOf(s), status)) },
                            Modifier.align(Alignment.End).semantics { contentDescription = "$label, ${s.training.name}, ${formatDay(date)}" }, enabled = !busy,
                        )
                    }
                }
                HorizontalDivider(color = Tok.sportGetu, thickness = 2.dp)
                s.groups.forEachIndexed { i, g ->
                    if (i > 0) HorizontalDivider(color = Tok.line)
                    GroupRow(d, s, g, me, { pick(date, g.id) }, claim)
                    Absences(d, s, g, me, Modifier.fillMaxWidth().background(if (g.slots.any { it.person?.id == me.id }) Tok.petrolSoft else Tok.surfaceRaised).padding(horizontal = Tok.space4), report)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GroupRow(d: Day, s: Session, g: GroupSession, me: Me, onOpen: () -> Unit, claim: (CoachSlot, GroupSession, String) -> Unit) {
    val cancelled = s.status == TrainingStatus.cancelled || g.status == TrainingStatus.cancelled
    val take = canTake(d, s, g, me.id) && !hasEnded(s.date.toString(), s.endTime)
    val open = g.slots.firstOrNull { it.person == null }
    val date = d.date.toString()
    Row(
        Modifier.fillMaxWidth().background(if (g.slots.any { it.person?.id == me.id }) Tok.petrolSoft else Tok.surfaceRaised).clickable(role = A11yRole.Button, onClickLabel = "Details", onClick = onOpen)
            .heightIn(min = 56.dp).padding(start = Tok.space4, end = Tok.space2),
        Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(vertical = Tok.space2)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2), itemVerticalAlignment = Alignment.CenterVertically) {
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                    GroupDot(g.group.color)
                    Text(g.group.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold, textDecoration = if (cancelled) TextDecoration.LineThrough else null))
                }
                g.resources.forEach { Apparatus(it) }
                if (cancelled) Text("Fällt aus", color = Tok.absent, style = MaterialTheme.typography.labelSmall)
            }
            Text(coachesLine(g, me.id), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
            g.slots.mapNotNull { untilWarning(it.until, s.endTime) }.distinct().forEach { Text(it, color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
        }
        if (take && open != null) GTextButton("Übernehmen", { claim(open, g, date) }, Modifier.semantics { contentDescription = "Übernehmen, ${g.group.name}, ${formatDay(date)}" })
        else Icon(Icons.chevron, null, Modifier.padding(end = Tok.space2).size(20.dp), tint = Tok.inkMuted)
    }
}

/** Phone table: rows are groups, columns dates. The group column stays pinned; above 4 dates the date columns scroll and open at the next training day. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PlanTableView(rot: Rotated, nextCol: Int, pick: (String, UUID) -> Unit) {
    val scroll = rememberScrollState()
    val wide = rot.dates.size > 4
    val head = 62.dp
    BoxWithConstraints(Modifier.fillMaxWidth().background(Tok.surfaceRaised)) {
        val col = if (wide) 72.dp else (maxWidth - head) / rot.dates.size
        val colPx = with(LocalDensity.current) { col.toPx() }
        LaunchedEffect(wide, nextCol, rot.dates.size) { if (wide && nextCol >= 0) scroll.scrollTo((nextCol * colPx).toInt()) }
        @Composable fun TRow(height: androidx.compose.ui.unit.Dp, bg: androidx.compose.ui.graphics.Color, first: @Composable BoxScope.() -> Unit, cells: @Composable RowScope.() -> Unit) =
            Row(Modifier.fillMaxWidth().height(height)) {
                Box(Modifier.width(head).fillMaxHeight().background(bg).border(0.5.dp, Tok.line), Alignment.CenterStart, content = first)
                Row(Modifier.weight(1f).fillMaxHeight().horizontalScroll(scroll), content = cells)
            }
        Column {
            Row(Modifier.fillMaxWidth().height(72.dp)) {
                Box(Modifier.width(head).fillMaxHeight().border(0.5.dp, Tok.line).padding(4.dp), Alignment.CenterStart) { Text("Gruppe", style = MaterialTheme.typography.labelSmall) }
                Column(Modifier.weight(1f).horizontalScroll(scroll)) {
                    Row(Modifier.height(32.dp)) {
                        rot.weeks.forEach { w -> Box(Modifier.width(col * w.span).fillMaxHeight().border(0.5.dp, Tok.line), Alignment.Center) { Text(w.label, style = MaterialTheme.typography.labelSmall) } }
                    }
                    Row(Modifier.height(40.dp)) {
                        rot.dates.forEachIndexed { i, x ->
                            Column(Modifier.width(col).fillMaxHeight().background(if (i == nextCol) Tok.petrolSoft else Tok.surfaceRaised).border(0.5.dp, Tok.line), Arrangement.Center, Alignment.CenterHorizontally) {
                                Text(short(x.date), style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
                                if (x.closed != null) Text(x.closed, color = Tok.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
            }
            rot.trainings.forEach { t ->
                Row(Modifier.fillMaxWidth().background(Tok.sportGetuSoft).padding(horizontal = Tok.space2, vertical = 6.dp), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                    ColorSquare()
                    Text("${t.name} · ${t.time}", style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                }
                HorizontalDivider(color = Tok.sportGetu, thickness = 2.dp)
                t.groups.forEach { g ->
                    TRow(56.dp, if (g.cells.any { it.mine }) Tok.petrolSoft else Tok.surfaceRaised, {
                        Row(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(Tok.space1), Alignment.CenterVertically) {
                            GroupDot(g.color)
                            Text(g.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
                        }
                    }) {
                        g.cells.forEachIndexed { i, c ->
                            val date = rot.dates[i]
                            val cell = Modifier.width(col).fillMaxHeight().background(if (c.mine) Tok.petrolSoft else Tok.surfaceRaised).border(0.5.dp, Tok.line)
                            if (date.closed != null || c.cell is Cell.None || c.gsId == null) Box(cell.semantics { contentDescription = "${g.name}, ${formatDay(date.date)}, kein Training" }, Alignment.Center) { Text("–", color = Tok.inkMuted) }
                            else Box(cell.clickable(role = A11yRole.Button) { pick(date.date, c.gsId) }.semantics { contentDescription = "${g.name}, ${formatDay(date.date)}" }, Alignment.Center) {
                                when (val k = c.cell) {
                                    is Cell.Ok -> if (k.resources.isEmpty()) Text("frei", color = Tok.inkMuted, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall) else FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceEvenly) { k.resources.forEach { Apparatus(it) } }
                                    else -> Text("Fällt aus", color = Tok.inkMuted, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun GroupSheet(
    d: Day, s: Session, g: GroupSession, me: Me, manager: Boolean, onClose: () -> Unit, onEdit: () -> Unit,
    claim: (CoachSlot, GroupSession, String) -> Unit, run: ((suspend () -> Any?)?, suspend () -> String) -> Unit, report: (ArrayList<String>) -> Unit,
) {
    val date = s.date.toString()
    val cancelled = s.status == TrainingStatus.cancelled || g.status == TrainingStatus.cancelled
    val ended = hasEnded(date, s.endTime) // no actions once it has taken place
    val take = canTake(d, s, g, me.id) && !ended
    val holdsToday = d.sessions.any { x -> x.groups.any { y -> y.slots.any { it.person?.id == me.id } } }
    var confirmAbsent by remember { mutableStateOf(false) }
    val api = GetuApp.api
    ModalBottomSheet(onClose) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Column {
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.CenterVertically) { ColorSquare(); Text(s.training.name, style = MaterialTheme.typography.labelLarge) }
                Text("${g.group.name} · ${g.group.level}", style = MaterialTheme.typography.headlineMedium)
                Muted("${formatDay(date)} · ${s.startTime}–${s.endTime} · ${s.facility.name}")
                if (cancelled) Text("Fällt aus", color = Tok.absent, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
            }
            if (g.resources.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                Text("GERÄTE", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                    g.resources.forEach { c ->
                        Column(Modifier.border(1.dp, Tok.line, MaterialTheme.shapes.medium).padding(horizontal = Tok.space4, vertical = Tok.space2), horizontalAlignment = Alignment.CenterHorizontally) {
                            Apparatus(c, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold), color = Tok.ink)
                            Muted(Packet.name(c))
                        }
                    }
                }
            }
            Column {
                Text("LEITUNG", Modifier.padding(bottom = Tok.space1), color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                g.slots.forEach { x ->
                    val own = x.person?.id == me.id
                    val ok = canRelease(date, s.startTime)
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            if (x.person != null) Text(x.person.name + if (own) " (Du)" else "", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                            else Text("Offen", color = Tok.amber, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                            if (x.person != null && x.origin == SlotOrigin.regular) Muted("Stammleitung")
                            untilWarning(x.until, s.endTime)?.let { Text(it, color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
                            if (x.person != null && !cancelled && !ended && canSetUntil(own, me.roles)) UntilButtons(x, s, g, own, onClose, run)
                            if (own && !cancelled && !ended) Muted(if (ok) "Abgeben möglich bis ${releaseDeadline(date, s.startTime)}" else "Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung.")
                        }
                        if (own && !cancelled && !ended && ok) {
                            val label = if (untilWarning(x.until, s.endTime) != null) "Ersatz suchen" else "Abgeben"
                            GTextButton(label, { onClose(); run(null) { api.call { api.board.releaseSlot(x.id) }; "Abgegeben." } }, Modifier.semantics { contentDescription = "$label, ${g.group.name}, ${formatDay(date)}" })
                        }
                        if (x.person == null && take) GTextButton("Übernehmen", { onClose(); claim(x, g, date) }, Modifier.semantics { contentDescription = "Übernehmen, ${g.group.name}, ${formatDay(date)}" })
                    }
                }
            }
            Absences(d, s, g, me, Modifier.fillMaxWidth(), report)
            if (holdsToday && !ended) GTextButton("Ich bin an diesem Tag abwesend", { confirmAbsent = true })
            if (manager && !ended) Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                Text("NUR FÜR HAUPTLEITUNG", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                GButton("Termin bearbeiten", onEdit)
            }
        }
    }
    if (confirmAbsent) AlertDialog(
        { confirmAbsent = false },
        confirmButton = {
            GTextButton("Abwesend setzen", {
                confirmAbsent = false; onClose()
                run(null) { val n = api.call { api.absences.setMyAbsence(s.date, SetMyAbsenceRequest(AbsenceKind.A)) }.releasedSlots; "Abwesend gesetzt. $n Trainings freigegeben." }
            })
        },
        dismissButton = { GTextButton("Abbrechen", { confirmAbsent = false }) },
        title = { Text("Ich bin an diesem Tag abwesend") },
        text = { Text("Alle deine Trainings an diesem Tag werden freigegeben.") },
        containerColor = Tok.surfaceRaised,
    )
}

/** «Ich gehe früher: bis …» (holder) / «Leitung nur bis …» (head coach) opens the time picker; «Zurücksetzen» clears it. */
@Composable
private fun UntilButtons(x: CoachSlot, s: Session, g: GroupSession, own: Boolean, onClose: () -> Unit, run: ((suspend () -> Any?)?, suspend () -> String) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val api = GetuApp.api
    fun set(v: String?) { onClose(); run(null) {
        val err = v?.let { untilError(it, s.startTime, s.endTime) }
        if (err != null) err
        else { api.call { api.schedule.setSlotUntil(x.id, SetSlotUntilRequest(v)) }; "Gespeichert." }
    } }
    Row {
        val pick = {
            val (h, m) = untilInitial(x.until, s.endTime).split(":").map { it.toInt() }
            android.app.TimePickerDialog(ctx, { _, hh, mm -> set("%02d:%02d".format(hh, mm)) }, h, m, true).show()
        }
        val d = Modifier.semantics { contentDescription = "Gehen früher, ${g.group.name}, ${x.person?.name}" }
        // Your own early leave is a button; the others' «Leitung von X nur bis …» stays a link.
        if (x.until == null && own) GButton("Früher gehen…", pick, modifier = d)
        else GTextButton(if (x.until != null) "Gehen früher: bis ${x.until} ändern" else "Leitung von ${x.person?.name} nur bis …", pick, d)
        if (x.until != null) GTextButton("Zurücksetzen", { set(null) })
    }
}

/** Head coach (Hauptleitung): who coaches, open slots, cancel, devices; each change is saved at once. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EditSheet(s: Session, g: GroupSession, people: List<Person>?, onClose: () -> Unit, run: (SnackbarHostState, suspend () -> String, () -> Unit) -> Unit, loadPeople: suspend () -> Unit) {
    // A snackbar of the screen would sit behind this sheet's window, so the sheet has its own (the API's error, e.g. already_coaching, must be seen).
    val local = remember { SnackbarHostState() }
    LaunchedEffect(Unit) { loadPeople() }
    val api = GetuApp.api
    val coaches = people.orEmpty().filter { Role.coach in it.roles }
    var pickSlot by remember { mutableStateOf<CoachSlot?>(null) }
    // Each change sends the whole set as last loaded, so a second one before the reload would undo the first.
    var busy by remember { mutableStateOf(false) }
    fun save(block: suspend () -> Any?) { if (!busy) { busy = true; run(local, { block(); "" }) { busy = false } } }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) { Box {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Termin bearbeiten", style = MaterialTheme.typography.headlineMedium)
                    Muted("${g.group.name} · ${formatDay(s.date.toString())}")
                }
                GTextButton("Fertig", onClose)
            }
            g.slots.forEachIndexed { i, x ->
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.Bottom) {
                    Box(Modifier.weight(1f)) { PickerField("Leitung ${i + 1}", x.person?.name ?: "Offen") { if (!busy) pickSlot = x } }
                    if (x.person == null) GTextButton("Entfernen", { save { api.call { api.schedule.deleteSlot(x.id) } } }, enabled = !busy, danger = true, modifier = Modifier.semantics { contentDescription = "Leitung ${i + 1} entfernen" })
                }
            }
            GButton("Offene Stelle hinzufügen", { save { once("slot ${g.id}", 1) { api.call { api.schedule.addSlot(g.id, AddSlotRequest(it.single())) } } } }, enabled = !busy)
            val cancelled = g.status == TrainingStatus.cancelled
            GButton(if (cancelled) "Findet statt" else "Fällt aus", { save { api.call { api.schedule.patchGroupSession(g.id, PatchGroupSessionRequest(status = if (cancelled) TrainingStatus.planned else TrainingStatus.cancelled)) } } }, enabled = !busy)
            Column {
                Text("Disziplinen (höchstens 3)", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                Packet.codes.forEach { code ->
                    val on = code in g.resources
                    val enabled = !busy && (on || g.resources.size < 3)
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(on, enabled, A11yRole.Checkbox) {
                            save { api.call { api.schedule.patchGroupSession(g.id, PatchGroupSessionRequest(resources = (if (on) g.resources - code else g.resources + code).toSet())) } }
                        },
                        Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically,
                    ) {
                        Checkbox(on, null, enabled = enabled, colors = CheckboxDefaults.colors(checkedColor = Tok.petrol, uncheckedColor = Tok.inkMuted))
                        Text(Packet.name(code), color = if (enabled) Tok.ink else Tok.inkMuted)
                    }
                }
            }
        }
        GSnackbarHost(local, Modifier.align(Alignment.BottomCenter))
    } }
    pickSlot?.let { x ->
        val opts = listOf(Opt("", "Offen")) + coaches.map { Opt(it.id.toString(), it.name) }
        PickerSheet("Leitung ${g.slots.indexOfFirst { it.id == x.id } + 1}", opts, x.person?.id?.toString() ?: "", { v ->
            pickSlot = null
            if (v != (x.person?.id?.toString() ?: "")) save { if (v.isEmpty()) api.call { api.schedule.assignSlot(x.id, AssignSlotRequest(null)) } else api.call { api.schedule.assignSlot(x.id, AssignSlotRequest(UUID.fromString(v))) } }
        }, { pickSlot = null }, search = true)
    }
}
