package ch.getu.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.Absence
import ch.getu.app.logic.AbsenceKind
import ch.getu.app.logic.text
import ch.getu.api.models.Day
import ch.getu.api.models.ListHeadCoaches200ResponseInner
import ch.getu.api.models.SetMyAbsencesRequest
import ch.getu.api.models.Me
import ch.getu.api.models.SetMyAbsenceRequest
import ch.getu.app.logic.TrainingStatus
import ch.getu.app.logic.addDays
import ch.getu.app.logic.canRelease
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.formatHeading
import ch.getu.app.logic.groupByDate
import ch.getu.app.logic.hasEnded
import ch.getu.app.logic.releaseDeadline
import ch.getu.app.logic.nextAnswer
import ch.getu.app.logic.rangeError
import ch.getu.app.logic.rangeMessage
import ch.getu.app.logic.untilWarning
import ch.getu.app.logic.deadlineToday
import ch.getu.app.logic.leadsOn
import ch.getu.app.logic.ANSWERS
import ch.getu.app.logic.dayLine
import ch.getu.app.logic.giveUpQuestion
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.font.FontWeight
import ch.getu.app.logic.today
import ch.getu.app.logic.trainingDates
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate

/** The Meine Einsätze page (`apps/web/src/MeineEinsaetze.tsx`): the next 60 days of plan (two queries, the API allows 62 days) and the absences of its first 8 training days. */
class MeineViewModel : ViewModel() {
    data class State(val days: List<Day>? = null, val absences: List<Absence> = emptyList(), val heads: List<ListHeadCoaches200ResponseInner> = emptyList(), val error: Boolean = false, val refreshing: Boolean = false)

    val state = MutableStateFlow(State())
    /** How many training days «Meine Verfügbarkeit» lists; «Weitere Tage laden» raises it. */
    var count = 8
    /** The groups «Abwesend» gave up per date, named before the call: the server only counts them. Forgotten when the page is read anew. */
    val freed = mutableMapOf<String, List<String>>()

    suspend fun more() { count += 8; reload() }

    suspend fun reload() {
        state.update { it.copy(refreshing = true) }
        val api = GetuApp.api
        val from = today()
        try {
            val o = owners(api, GetuApp.keys)
            val days = planDays(api, GetuApp.keys, LocalDate.parse(from), LocalDate.parse(addDays(from, 30)), o) +
                planDays(api, GetuApp.keys, LocalDate.parse(addDays(from, 31)), LocalDate.parse(addDays(from, 61)), o)
            val last = trainingDates(days, count).lastOrNull()
            // The contact list is optional: the page works without it.
            val heads = try { api.call { api.people.listHeadCoaches() }.map { h -> o.people[h.id]?.let { h.copy(name = it) } ?: h }.let { l -> if (o.people.isEmpty()) l else l.sortedWith { a, b -> ch.getu.app.logic.byName(a.name, b.name) } } } catch (e: ApiError) { emptyList() }
            state.value = State(days, last?.let { api.call { api.absences.listMyAbsences(LocalDate.parse(from), LocalDate.parse(it), true) } }.orEmpty(), heads)
        } catch (e: ApiError) { state.update { it.copy(error = true, refreshing = false) } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MeineScreen(me: Me, snack: SnackbarHostState, onBack: () -> Unit, vm: MeineViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.freed.clear(); vm.reload() }
    val scope = rememberCoroutineScope()
    val api = GetuApp.api
    val dates = trainingDates(st.days.orEmpty(), vm.count)
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var rangeFrom by rememberSaveable { mutableStateOf(today()) }
    var rangeTo by rememberSaveable { mutableStateOf(today()) }
    var picking by rememberSaveable { mutableStateOf("") }
    val mine = st.days.orEmpty().flatMap { d ->
        d.sessions.filter { it.status == TrainingStatus.planned }.flatMap { t ->
            t.groups.filter { it.status == TrainingStatus.planned }.flatMap { g -> g.slots.filter { it.person?.id == me.id && !hasEnded(t.date.toString(), t.endTime) }.map { Triple(it, t, g) } }
        }
    }
    fun setRange() = scope.launch {
        act(snack, vm::reload) {
            rangeError(rangeFrom, rangeTo) ?: api.call { api.absences.setMyAbsences(SetMyAbsencesRequest(LocalDate.parse(rangeFrom), LocalDate.parse(rangeTo), AbsenceKind.A)) }.let { rangeMessage(it.days, it.releasedSlots) }
        }
    }
    var givingUp by rememberSaveable { mutableStateOf<String?>(null) } // The date whose «Abwesend» waits for a yes.
    fun leads(date: String) = leadsOn(st.days.orEmpty().find { it.date.toString() == date }, me.id)
    fun set(date: String, k: String?) = scope.launch {
        val led = leads(date)
        act(snack, vm::reload) {
            if (k == null) { api.call { api.absences.clearMyAbsence(LocalDate.parse(date)) }; "Gespeichert." }
            else api.call { api.absences.setMyAbsence(LocalDate.parse(date), SetMyAbsenceRequest(k)) }.releasedSlots
                .let { if (k == AbsenceKind.A) { if (it > 0) vm.freed[date] = led; "Abwesend gesetzt. $it Trainings freigegeben." } else "Gespeichert." }
        }
    }

    Column(Modifier.fillMaxSize()) {
        AppBar("Meine Einsätze", onBack)
        PullToRefreshBox(st.refreshing, { scope.launch { vm.freed.clear(); vm.reload() } }, Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
                Text("Meine nächsten Trainings", style = MaterialTheme.typography.titleMedium)
                if (st.error) ErrorText("Deine Trainings konnten nicht geladen werden.")
                if (st.days != null && mine.isEmpty()) Muted("Du hast in den nächsten 60 Tagen keine Trainings.")
                groupByDate(mine) { it.second.date.toString() }.forEach { (date, items) ->
                    Column {
                        Text(formatHeading(date), Modifier.padding(bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                        GCard {
                            items.forEachIndexed { i, (s, t, g) ->
                                if (i > 0) HorizontalDivider(color = Tok.line)
                                val ok = canRelease(date, t.startTime)
                                val warn = untilWarning(s.until, t.endTime)
                                val label = if (warn != null) "Ersatz suchen" else "Abgeben"
                                SlotItem(t.training, t.startTime, t.endTime, g, if (ok) "Abgeben möglich bis ${releaseDeadline(date, t.startTime)}" else "Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung" + if (st.heads.isEmpty()) "." else ":",
                                    below = {
                                        if (ok) deadlineToday(date, t.startTime, today())?.let { Pill(it, fg = Tok.amber) }
                                        warn?.let { Text(it, color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
                                        if (!ok) st.heads.forEach { h ->
                                            if (h.email != null) GTextButton(h.name, { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_SENDTO, android.net.Uri.parse("mailto:${h.email}"))) }, Modifier.semantics { contentDescription = "E-Mail an ${h.name}" })
                                            else Muted(h.name)
                                        }
                                    },
                                ) {
                                    if (ok) GTextButton(label, {
                                        scope.launch { act(snack, vm::reload) { api.call { api.board.releaseSlot(s.id) }; "Abgegeben." } }
                                    }, Modifier.semantics { contentDescription = "$label, ${g.group.name}, ${formatDay(date)}" })
                                }
                            }
                        }
                    }
                }
                Text("Meine Verfügbarkeit", style = MaterialTheme.typography.titleMedium)
                if (st.days != null && dates.isEmpty()) Muted("Keine Trainingstage in den nächsten 60 Tagen.")
                dates.forEach { date ->
                    val kind = st.absences.find { it.date.toString() == date }?.kind
                    val day = st.days.orEmpty().find { it.date.toString() == date }
                    val leads = leads(date)
                    GCard {
                        Column(Modifier.padding(Tok.space4).semantics { contentDescription = "Verfügbarkeit ${formatDay(date)}" }, Arrangement.spacedBy(Tok.space2)) {
                            Text(formatDay(date), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold))
                            day?.calendar?.forEach { Muted(it.text) }
                            val freed = if (kind == AbsenceKind.A) vm.freed[date].orEmpty() else emptyList()
                            if (leads.isEmpty() && freed.isNotEmpty()) Text(dayLine(leads, freed), color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                            else Muted(dayLine(leads, freed))
                            GSegmented(ANSWERS.map { it.second }, ANSWERS.indexOfFirst { it.first == kind }, {
                                val next = nextAnswer(kind, ANSWERS[it].first)
                                if (next == AbsenceKind.A && leads.isNotEmpty()) givingUp = date else set(date, next)
                            })
                        }
                    }
                }
                if (st.days != null && dates.size < trainingDates(st.days.orEmpty(), Int.MAX_VALUE).size) GTextButton("Weitere Tage laden", { scope.launch { vm.more() } })
                GCard {
                    Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        Text("Zeitraum abwesend (von–bis)", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold))
                        PickerField("Von", formatDay(rangeFrom)) { picking = "from" }
                        PickerField("Bis", formatDay(rangeTo)) { picking = "to" }
                        GButton("Zeitraum abwesend setzen", { setRange() })
                        Muted("Deine Trainings in diesem Zeitraum werden freigegeben.")
                    }
                }
                if (ch.getu.app.logic.isOn(me.club?.features.orEmpty(), ch.getu.app.logic.Feature.attendance)) MeineEinsaetzeSection()
                givingUp?.let { date ->
                    AlertDialog(
                        { givingUp = null }, title = { Text("Abwesend am ${formatDay(date)}?") }, text = { Text(giveUpQuestion(leads(date))) },
                        confirmButton = { GTextButton("Abwesend", { givingUp = null; set(date, AbsenceKind.A) }) },
                        dismissButton = { GTextButton("Abbrechen", { givingUp = null }) },
                        containerColor = Tok.surfaceRaised,
                    )
                }
                if (picking.isNotEmpty()) GDatePicker(if (picking == "from") rangeFrom else rangeTo, { d -> if (picking == "from") { rangeFrom = d; if (rangeTo < d) rangeTo = d } else rangeTo = d }, { picking = "" })
            }
        }
    }
}
