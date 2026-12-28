package ch.getu.app

import ch.getu.app.logic.clock
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.border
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.BoardEntry
import ch.getu.api.models.Day
import ch.getu.app.logic.CContest
import ch.getu.app.logic.ContestStatus
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.Feature
import ch.getu.app.logic.isOn
import ch.getu.api.models.Me
import ch.getu.app.logic.Role as ApiRole
import ch.getu.api.models.TasksAttendanceInner
import ch.getu.app.logic.Phase
import ch.getu.app.logic.canUndo
import ch.getu.app.logic.coachParts
import ch.getu.app.logic.startGroupLabel
import ch.getu.app.logic.slotGroups
import ch.getu.app.logic.untilWarning
import ch.getu.app.logic.groupByDate
import ch.getu.app.logic.groupGaps
import ch.getu.app.logic.nextLabel
import ch.getu.app.logic.phaseOf
import ch.getu.app.logic.conflictQuestion
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.formatHeading
import ch.getu.app.logic.myUpcoming
import ch.getu.app.logic.nextTrainingDay
import ch.getu.app.logic.today
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import java.time.LocalDate
import java.time.LocalTime

/** Plan of the next 14 days, open slots of the next 60 (the two queries of `apps/web/src/Start.tsx`). */
class StartViewModel : ViewModel() {
    private val api = GetuApp.api

    data class State(val days: List<Day>? = null, val open: List<BoardEntry>? = null, val gaps: List<TasksAttendanceInner> = emptyList(), val gapsFailed: Boolean = false, val error: Boolean = false, val refreshing: Boolean = false, val contests: List<CContest> = emptyList())

    val state = MutableStateFlow(State())
    /** Head coaches of a club with Anwesenheit also load their open attendances (set by the screen before it loads). */
    var withTasks = false

    /** The contest tiles only decorate, so a failure is no tile. */
    suspend fun loadLive() { val all = seasonContests(api); state.update { it.copy(contests = all) } }

    suspend fun reload() {
        state.update { it.copy(refreshing = true) }
        val now = LocalDate.parse(today())
        try {
            val o = owners(api, GetuApp.keys)
            val days = planDays(api, GetuApp.keys, now, now.plusDays(14), o)
            // The open-slot board only decorates; its failure must not hide the plan.
            val open = try { api.call { api.board.listBoard("open", now, now.plusDays(60)) }.map(o::board) } catch (e: ApiError) { null }
            // The tasks must not hide the plan either, but a missing list reads as «nothing open», so the failure is said.
            val gaps = if (withTasks) try { api.call { api.attendance.getMyTasks(perSession = true) }.attendance.map(o::gap) } catch (e: ApiError) { null } else emptyList()
            state.update { it.copy(days = days, open = open, gaps = gaps.orEmpty(), gapsFailed = gaps == null, error = false, refreshing = false) }
        } catch (e: ApiError) {
            state.update { it.copy(error = true, refreshing = false) }
        }
    }
}

@Composable
fun StartScreen(me: Me, snack: SnackbarHostState, onMore: () -> Unit, go: (String) -> Unit, vm: StartViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val features = me.club?.features.orEmpty()
    val plan = isOn(features, Feature.trainingsplan)
    val attendance = isOn(features, Feature.attendance)
    val manager = me.roles.any { it == ApiRole.head_coach || it == ApiRole.club_admin }
    vm.withTasks = attendance && manager
    LaunchedEffect(plan) { if (plan) vm.reload() }
    val contests = isOn(features, Feature.contests)
    LaunchedEffect(contests) { if (contests) vm.loadLive() }
    var allTasks by rememberSaveable { mutableStateOf(false) }
    var allGroups by rememberSaveable { mutableStateOf(false) }
    var view by rememberSaveable { mutableStateOf("") }
    var confirm by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val now = today()
    val days = st.days.orEmpty()
    val upcoming = myUpcoming(days, now, me.id)
    val next = upcoming.firstOrNull()
    val nday = nextTrainingDay(days, now)
    val open = st.open.orEmpty()
    val nMine = st.gaps.count { it.mine == true }
    val mine = (view.ifEmpty { if (nMine > 0) "mine" else "all" }) == "mine"
    val shown = groupGaps(st.gaps, mine).flatMap { it.second }
    val phase = next?.let { (day, s) -> phaseOf(day.date.toString(), s.startTime, s.endTime, now, LocalTime.now(clock).toString().take(5)) } ?: Phase.Upcoming

    fun take(e: BoardEntry) = scope.launch {
        val label = "${formatDay(e.session.date.toString())} · ${startGroupLabel(e.groupSession.group.name, e.groupSession.group.level)}"
        act(snack, vm::reload, undo = if (canUndo(e.session.date.toString(), e.session.startTime)) { { GetuApp.api.call { GetuApp.api.board.releaseSlot(e.slot.id) } } } else null) {
            GetuApp.api.call { GetuApp.api.board.claimSlot(e.slot.id) }
            "Übernommen: $label"
        }
    }

    PullToRefreshBox(st.refreshing, { scope.launch { if (plan) vm.reload(); if (contests) vm.loadLive() } }, Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            me.club?.let { ClubMark(it) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(hoi(me.name), style = MaterialTheme.typography.displayLarge)
                    Muted(formatHeading(now))
                }
                Box(Modifier.size(48.dp).background(Tok.petrolSoft, CircleShape).clickable(role = Role.Button, onClickLabel = "Mehr öffnen") { onMore() }.semantics { contentDescription = if (me.name.isEmpty()) "Mehr" else "Mehr, ${me.name}" }, Alignment.Center) {
                    if (me.name.isEmpty()) Icon(Icons.person, null) else Text(me.name.take(1), style = MaterialTheme.typography.headlineMedium)
                }
            }
            if (st.error) ErrorText("Der Plan konnte nicht geladen werden.")
            st.contests.filter { it.status == ContestStatus.live }.forEach { LiveTile(it, canEnter(me, it), onStart = true, open = go) }

            if (st.gapsFailed) ErrorText("Offene Anwesenheiten konnten nicht geladen werden.")
            if (st.gaps.isNotEmpty()) Column(Modifier.semantics { contentDescription = "Offene Anwesenheiten" }) {
                Text("Offene Anwesenheiten", Modifier.padding(bottom = Tok.space2), color = Tok.amber, style = MaterialTheme.typography.titleMedium)
                if (nMine > 0) GSegmented(listOf("Meine ($nMine)", "Alle (${st.gaps.size})"), if (mine) 0 else 1, { view = if (it == 0) "mine" else "all" }, Modifier.padding(bottom = Tok.space2))
                groupByDate(if (allTasks) shown else shown.take(5)) { it.date.toString() }.forEach { (d, list) ->
                    Text(formatHeading(d), Modifier.padding(top = Tok.space2, bottom = Tok.space1), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge)
                    GCard(Modifier.border(2.dp, Tok.amber, MaterialTheme.shapes.large)) {
                        list.forEachIndexed { i, t ->
                            if (i > 0) HorizontalDivider(color = Tok.line)
                            Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { go("anwesend?date=${t.date}&group=${t.group.id}") }.semantics { contentDescription = "Anwesenheit ${formatDay(d)} · ${t.group.name}" }.heightIn(min = 72.dp).padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.Center) {
                                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.CenterVertically) {
                                    Text(t.group.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                                    if (t.mine == true) Text("Deine", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                                }
                                Text("${t.training.name}${t.startTime?.let { " · $it" }.orEmpty()} · nicht erfasst", color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                            }
                        }
                    }
                }
                if (shown.size > 5) GTextButton(if (allTasks) "Weniger anzeigen" else "Alle anzeigen (${shown.size})", { allTasks = !allTasks })
            }

            // Plan, Leiterplanung and Anwesenheit belong to the club's features; with Trainingsplan off Start is only the greeting.
            if (plan) {
                // The sport colour, not `training.color`: clients colour a training by its sport (design brief), today always getu.
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(Tok.radiusTile)).background(Tok.sportGetu).clickable(role = Role.Button) { go("plan") }) {
                    Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        // `apps/web/src/Start.tsx` says "Nächstes Training"; «Dein nächstes Training» is the phone card of the Trainingsplan.
                        Text(nextLabel(phase, next?.day?.date.toString() == now, attendance).uppercase(), color = Color.White, style = MaterialTheme.typography.labelSmall)
                        if (next != null) {
                            val (day, s, g) = next
                            WithDisc(g, Color.White) { Text("${formatHeading(day.date.toString())} · ${startGroupLabel(g.group.name, g.group.level)}", color = Color.White, style = MaterialTheme.typography.titleMedium) }
                            Text("${s.startTime}–${s.endTime} · ${s.facility.name} · ${coachNames(g, me.id)}", color = Color.White, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
                            // Not primary: a petrol button would vanish on the blue tile.
                            if (attendance && day.date.toString() <= now) GButton("Anwesenheit erfassen", { go("anwesend") })
                        } else if (st.days != null) Text("Kein Training in den nächsten 14 Tagen", color = Color.White, style = MaterialTheme.typography.titleMedium)
                        if (nday != null && !allGroups) GButton("Alle Gruppen anzeigen", { allGroups = true })
                    }
                }
            }

            st.contests.filter { it.status == ContestStatus.closed }.maxByOrNull { it.date }?.let { c ->
                Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                    Text("Zuletzt abgeschlossen", style = MaterialTheme.typography.titleMedium)
                    GCard {
                        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button) { go("wettkampf/${c.id}") }.padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(c.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                                Muted("${formatDate(c.date)}, in der Jahresrangliste")
                            }
                            Icon(Icons.chevron, null, Modifier.size(20.dp), tint = Tok.inkMuted)
                        }
                    }
                }
            }

            if (plan) {
                if (nday != null && allGroups) Column {
                    Text("Nächster Trainingstag · ${formatHeading(nday.day.date.toString())}" + if (nday.day.date.toString() == now) " (heute)" else "", Modifier.padding(bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                    GCard {
                        slotGroups(nday.rows) { "${it.session.startTime}–${it.session.endTime}" }.forEachIndexed { si, (time, rows) ->
                            if (si > 0) HorizontalDivider(color = Tok.line)
                            Text(time, Modifier.padding(start = Tok.space4, top = Tok.space2), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge)
                            rows.forEach { (s, g) ->
                                val own = g.slots.any { it.person?.id == me.id }
                                Column(Modifier.fillMaxWidth().background(if (own) Tok.petrolSoft else Tok.surfaceRaised).clickable(role = Role.Button) { go("plan") }.heightIn(min = 72.dp).padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.Center) {
                                    val c = coachParts(g, me.id)
                                    Text(startGroupLabel(g.group.name, g.group.level) + if (own) " (Du)" else "", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                                    if (g.resources.isEmpty()) Muted("kein Geräteplan") else FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) { g.resources.forEach { Apparatus(it) } }
                                    if (c.names.isEmpty() && c.open == 0) Muted("Leitung: –")
                                    else Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(buildAnnotatedString {
                                            append("Leitung: " + c.names.joinToString(", ") + if (c.names.isNotEmpty() && c.open > 0) ", " else "")
                                            if (c.open > 0) withStyle(SpanStyle(color = Tok.amber, fontWeight = FontWeight.SemiBold)) { append((if (c.open > 1) "${c.open}× " else "") + "Leitung offen") }
                                        }, Modifier.weight(1f, fill = false), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge)
                                        if (c.open > 0) GTextButton("Übernehmen", { go("leitung") })
                                    }
                                    g.slots.mapNotNull { untilWarning(it.until, s.endTime) }.distinct().forEach { Text(it, color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
                                }
                            }
                        }
                    }
                    GTextButton("Alle ${nday.rows.size} Gruppen im Plan", { go("plan") })
                }

                if (open.isNotEmpty()) Column {
                    Text("Offene Leitungsplätze (${open.size})", Modifier.padding(bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                    GCard {
                        open.take(3).forEachIndexed { i, e ->
                            if (i > 0) HorizontalDivider(color = Tok.line)
                            val date = formatDay(e.session.date.toString())
                            val g = e.groupSession
                            Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(start = Tok.space4, end = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                                Column(Modifier.weight(1f).padding(vertical = Tok.space2)) {
                                    Text("$date · ${startGroupLabel(g.group.name, g.group.level)}", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                                    Muted("${e.session.startTime}–${e.session.endTime} · ${e.session.training.name}")
                                    if (e.myConflict != null) Text("Du leitest dann schon ${e.myConflict.group.name}", color = Tok.amber, style = MaterialTheme.typography.labelLarge)
                                }
                                GButton("Übernehmen", { if (e.myConflict == null) take(e) else confirm = e.slot.id.toString() }, modifier = Modifier.semantics { contentDescription = "Übernehmen, ${startGroupLabel(g.group.name, g.group.level)}, $date" }.widthIn(min = 132.dp))
                            }
                        }
                    }
                    GTextButton("Zur Leiterplanung", { go("leitung") })
                }

                if (upcoming.size > 1 && open.isNotEmpty()) Column {
                    Text("Danach", Modifier.padding(bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                    GCard {
                        upcoming.drop(1).take(3).forEachIndexed { i, (day, s, g) ->
                            if (i > 0) HorizontalDivider(color = Tok.line)
                            Column(Modifier.fillMaxWidth().padding(Tok.space4)) {
                                WithDisc(g) { Text("${formatDay(day.date.toString())} · ${startGroupLabel(g.group.name, g.group.level)}", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)) }
                                Muted("${s.startTime}–${s.endTime} · ${s.facility.name} · ${coachNames(g, me.id)}")
                            }
                        }
                    }
                }

                // No open slot to take: your own next Einsätze instead.
                if (open.isEmpty() && upcoming.isNotEmpty()) Column {
                    Text("Meine nächsten Einsätze", Modifier.padding(bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                    GCard {
                        upcoming.take(3).forEachIndexed { i, (day, s, g) ->
                            if (i > 0) HorizontalDivider(color = Tok.line)
                            Column(Modifier.fillMaxWidth().padding(Tok.space4)) {
                                WithDisc(g) { Text("${formatDay(day.date.toString())} · ${startGroupLabel(g.group.name, g.group.level)}", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)) }
                                Muted("${s.startTime}–${s.endTime} · ${s.facility.name} · ${coachNames(g, me.id)}")
                            }
                        }
                    }
                }
            }
        }
    }
    // A reload under the question can lift the conflict; then there is nothing left to ask.
    open.find { it.slot.id.toString() == confirm }?.let { e ->
        e.myConflict?.let { c ->
            AlertDialog(
                { confirm = null },
                confirmButton = { GTextButton("Übernehmen", { confirm = null; take(e) }) },
                dismissButton = { GTextButton("Abbrechen", { confirm = null }) },
                text = { Text(conflictQuestion(c.group.name)) },
            )
        }
    }
}
