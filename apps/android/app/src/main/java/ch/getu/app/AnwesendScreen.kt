package ch.getu.app

import androidx.compose.ui.semantics.clearAndSetSemantics
import ch.getu.app.logic.allButton
import ch.getu.app.logic.absenceWord
import ch.getu.app.logic.absenceNote
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.semantics.selected
import kotlinx.coroutines.async
import ch.getu.app.logic.reapply
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.AttendanceDay
import ch.getu.api.models.AttendanceCalendarDaysInner
import ch.getu.api.models.AttendanceDayGroupsInner
import ch.getu.api.models.AttendanceDayLogInner
import ch.getu.app.crypto.Fields
import ch.getu.app.logic.AttendanceKind
import ch.getu.api.models.Me
import ch.getu.api.models.Person
import ch.getu.api.models.TasksAttendanceInner
import ch.getu.app.logic.groupGaps
import ch.getu.api.models.SaveAttendanceRequestGroupsInner
import ch.getu.app.logic.ATTENDANCE_KINDS
import ch.getu.app.logic.DayState
import ch.getu.app.logic.TRAININGSTAG_MIN
import ch.getu.app.logic.WETTKAMPF_MIN
import ch.getu.app.logic.GroupTone
import ch.getu.app.logic.addDays
import ch.getu.app.logic.addMonths
import ch.getu.app.logic.defaultDate
import ch.getu.app.logic.nearestTraining
import ch.getu.app.logic.groupStatus
import ch.getu.app.logic.hasEdits
import ch.getu.app.logic.logSentence
import ch.getu.app.logic.openLabel
import ch.getu.app.logic.relTime
import ch.getu.app.logic.saveSummary
import ch.getu.app.logic.attendanceDiff
import ch.getu.app.logic.entryKey
import ch.getu.app.logic.presentKey
import ch.getu.app.logic.dayState
import ch.getu.app.logic.dayFor
import ch.getu.app.logic.durationFor
import ch.getu.app.logic.durationLabel
import ch.getu.app.logic.fahrtRows
import ch.getu.app.logic.groupLabel
import ch.getu.app.logic.leaderStatus
import ch.getu.app.logic.untilWarning
import ch.getu.app.logic.monthGrid
import ch.getu.app.logic.monthLabel
import ch.getu.app.logic.needsRecording
import ch.getu.app.logic.presentIds
import ch.getu.app.logic.today
import ch.getu.app.logic.saveGroups
import ch.getu.app.logic.saveRequest
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.formatHeading
import kotlinx.coroutines.Job
import kotlinx.coroutines.CoroutineScope
import androidx.compose.material3.SnackbarResult
import ch.getu.api.models.SaveAttendanceRequest
import ch.getu.app.logic.noTrainingDiff
import ch.getu.app.logic.undoEntries
import ch.getu.app.logic.openNote
import ch.getu.app.logic.closedEntry
import ch.getu.api.models.CalendarEntry
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID

private const val STALE = "Jemand anderes hat diese Anwesenheit inzwischen gespeichert."
private fun saveError(e: Exception) = if (e is ApiError && e.code == "list_stale") STALE else if (e is ApiError) errText(e) else if (e is ch.getu.app.crypto.ReadOnlyScope) e.text else "Speichern nicht möglich."
private val COACH_ROLES = setOf(ch.getu.app.logic.Role.coach, ch.getu.app.logic.Role.head_coach, ch.getu.app.logic.Role.club_admin)
private val ZURICH = ZoneId.of("Europe/Zurich")
private fun time(at: OffsetDateTime) = at.atZoneSameInstant(ZURICH).format(DateTimeFormatter.ofPattern("HH:mm"))
private fun slot(g: AttendanceDayGroupsInner) = if (g.startTime != null) "${g.startTime}–${g.endTime}" else "Ohne Zeit"
private fun logKey(e: AttendanceDayLogInner) = "${e.at}|${e.by.id}|${e.group?.id}|${e.entryKind}"

/** The Anwesenheit screen (web: `apps/web/src/Anwesenheit.tsx`). Local edits live here and survive rotation; a load replaces them, and nothing refetches by itself. */
class AnwesendViewModel : ViewModel() {
    private val api = GetuApp.api

    data class State(
        val loaded: AttendanceDay? = null, val present: Set<String> = emptySet(), val kind: String = AttendanceKind.Training, val duration: Int? = null,
        val leaders: Map<String, List<UUID>> = emptyMap(), // only the groups whose Leitung was edited here
        val drivers: Set<UUID> = emptySet(),
        val people: Map<UUID, String> = emptyMap(), // everybody by id, for the names in the log
        val coaches: List<Person> = emptyList(), val empties: Set<String> = emptySet(), val skips: Set<String> = emptySet(), val loading: Boolean = true, val loadError: Boolean = false, val busy: Boolean = false, val stale: Boolean = false, val error: String = "", val notice: String = "",
    ) {
        val names get() = coaches.associate { it.id to it.name } + loaded?.groups.orEmpty().flatMap { g -> g.leaders.map { it.id to it.name } }
        val diff get() = loaded?.let { attendanceDiff(it.groups, present, empties, leaders, skips) }.orEmpty()
        /** Everybody who leads a group now; a person who no longer leads cannot be the driver of a Fahrt (a paid trip). */
        val driving get() = loaded?.let { l -> fahrtRows(l.groups, leaders, names).map { it.id }.filter { it in drivers } }.orEmpty()
        /** Something unsaved: worth a warning when leaving. */
        val edits get() = loaded?.let { hasEdits(diff, kind != it.kind || duration != it.durationMin, driving.toSet() != it.drivers.map { d -> d.id }.toSet()) } ?: false
        val dayChanged get() = loaded?.let { kind != it.kind || duration != it.durationMin } ?: false
        val driversChanged get() = loaded?.let { driving.toSet() != it.drivers.map { d -> d.id }.toSet() } ?: false
        fun personName(id: UUID) = people[id] ?: if (people.isEmpty()) "…" else "gelöschte Person"
        fun leadersOf(g: AttendanceDayGroupsInner) = leaders[entryKey(g)] ?: g.leaders.map { it.id }
    }

    val state = MutableStateFlow(State())

    private fun fresh(a: AttendanceDay, s: State = State()) = s.copy(
        loaded = a, present = presentIds(a.groups), kind = a.kind, duration = a.durationMin, leaders = emptyMap(), drivers = a.drivers.map { it.id }.toSet(),
        empties = emptySet(), skips = emptySet(), loading = false, loadError = false, busy = false, stale = false, error = "",
    )

    /** This freshly loaded day with the unsaved changes of `old` on top. */
    private fun State.withEditsOf(old: State): State {
        val before = old.loaded ?: return this
        return copy(
            present = reapply(present, presentIds(before.groups), old.present),
            kind = if (old.dayChanged) old.kind else kind, duration = if (old.dayChanged) old.duration else duration,
            drivers = if (old.driversChanged) old.drivers else drivers, leaders = old.leaders, empties = old.empties, skips = old.skips,
        )
    }

    private var loadJob: Job? = null

    /** The unsaved day of an ended session; a [load] with `keep` puts its changes on the fresh day. */
    fun restore(old: State) { state.value = old.copy(busy = false) }

    /** `keep` is «Neu laden» after `list_stale`: the same day again, with the unsaved changes kept. */
    fun load(date: String, keep: Boolean = false) {
        state.update { it.copy(loading = true, loadError = false) }
        loadJob?.cancel() // A slow answer for the previously picked day must not overwrite the current one.
        loadJob = viewModelScope.launch {
            try {
                val day = api.call { api.attendance.getAttendance(LocalDate.parse(date), perSession = true) }
                val o = owners(api, GetuApp.keys)
                val a = GetuApp.keys.openDay(day, o)
                // The people list only names and offers leaders; a failure must not hide the day.
                val all = try { api.call { api.people.listPeople() }.map { p -> p.copy(name = o.people[p.id] ?: p.name) } } catch (e: ApiError) { null }
                val coaches = all?.filter { p -> p.roles.any { it in COACH_ROLES } }?.let { l -> if (o.people.isEmpty()) l else l.sortedWith { x, y -> ch.getu.app.logic.byName(x.name, y.name) } } ?: state.value.coaches
                val people = all?.let { l -> l.associate { it.id to it.name } + o.people } ?: (state.value.people + o.people)
                ensureActive() // A replaced load can swallow its wrapped IOException in the inner catch, so check before writing.
                state.update { cur -> fresh(a, State(people = people, coaches = coaches)).let { if (keep) it.withEditsOf(cur) else it } }
            } catch (e: Exception) {
                ensureActive() // A cancelled load must not report an error: its IOException arrives wrapped as an ApiError. A present list that does not open (CryptoRefused) also shows as an error.
                // The old day must not stay under the new date: a save would write to the old one.
                state.update { if (keep) it.copy(loading = false) else it.copy(loading = false, loadError = true, loaded = null) }
            }
        }
    }

    // The answer to a save replaces the day, so a mark made meanwhile would be lost.
    private fun edit(f: (State) -> State) = state.update { if (it.busy) it else f(it).copy(error = if (it.stale) it.error else "") }
    fun toggle(g: AttendanceDayGroupsInner, id: UUID) = edit { val k = presentKey(g, id); it.copy(present = if (k in it.present) it.present - k else it.present + k) }
    fun setAll(g: AttendanceDayGroupsInner, on: Boolean) = edit { s ->
        val ids = allButton(g.members) { presentKey(g, it) in s.present }.second.map { presentKey(g, it) }
        s.copy(present = if (on) s.present + ids else s.present - ids.toSet())
    }
    // «Kein Training» and «Nicht erfasst» exclude each other (the server refuses both together).
    fun markEmpty(id: String) = edit { it.copy(empties = if (id in it.empties) it.empties - id else it.empties + id, skips = it.skips - id) }
    fun markSkipped(id: String) = edit { it.copy(skips = if (id in it.skips) it.skips - id else it.skips + id, empties = it.empties - id) }
    fun setLeaders(g: AttendanceDayGroupsInner, ids: List<UUID>) = edit { it.copy(leaders = it.leaders + (entryKey(g) to ids)) }
    fun flipDriver(id: UUID) = edit { it.copy(drivers = if (id in it.drivers) it.drivers - id else it.drivers + id) }
    fun setDuration(m: Int?) = edit { it.copy(duration = m) }
    /** A Fahrt (trip) belongs to a Wettkampf (competition): another Tätigkeit (activity) clears it. */
    fun setKind(k: String) = edit { it.copy(kind = k, duration = durationFor(k, it.duration), drivers = if (k == AttendanceKind.Wettkampf) it.drivers else emptySet()) }

    /** Records the gaps of one open line as «Kein Training / niemand da», sealed like any save; returns what [undoNoTraining] sends. */
    suspend fun noTraining(date: LocalDate, gaps: List<TasksAttendanceInner>): List<SaveAttendanceRequestGroupsInner> {
        val body = GetuApp.keys.unlocking {
            val a = GetuApp.keys.openDay(api.call { api.attendance.getAttendance(date, perSession = true) }, owners(api, GetuApp.keys))
            val diff = noTrainingDiff(a.groups, gaps) ?: throw ApiError(409, "list_stale")
            saveGroups(a.groups, presentIds(a.groups), diff, { null }) { f, row, v ->
                try { GetuApp.keys.seal(f, row, v) } catch (e: ch.getu.app.crypto.NotReleased) { null }
            }
        }
        val day = api.call { api.attendance.saveAttendance(date, SaveAttendanceRequest(groups = body), perSession = true) }
        reloadIfShown(date)
        return undoEntries(body, day.groups)
    }

    suspend fun undoNoTraining(date: LocalDate, entries: List<SaveAttendanceRequestGroupsInner>) {
        api.call { api.attendance.saveAttendance(date, SaveAttendanceRequest(groups = entries), perSession = true) }
        reloadIfShown(date)
    }

    // The calendar tab keeps its day; unsaved marks stay, and their save then answers `list_stale`.
    private fun reloadIfShown(date: LocalDate) = state.value.let { if (it.loaded?.date == date && !it.edits) load(date.toString()) }

    /** The snackbar text, or null when the save failed (the reason is in `state.error`). Saves everything changed in one request. */
    suspend fun save(meId: UUID): String? {
        val s = state.value
        val l = s.loaded?.takeIf { !s.loading } ?: return null // While another day loads, `loaded` is still the old day, so a save would write to it.
        state.update { it.copy(busy = true, error = "") }
        return try {
            var edited = s
            var asked = false
            val body = GetuApp.keys.unlocking {
                if (asked) {
                    // Read while locked, the day lacks what only the keys open (a Leitung's function): read it again and put the marks on top.
                    val day = api.call { api.attendance.getAttendance(l.date, perSession = true) }
                    edited = fresh(GetuApp.keys.openDay(day, owners(api, GetuApp.keys)), s).withEditsOf(s)
                }
                asked = true
                val base = edited.loaded ?: l
                val fn = s.coaches.associate { it.id to (it.coachFunctionCt?.let { ct -> runCatching { GetuApp.keys.open(Fields.COACH_FUNCTION, it.id, ct) }.getOrNull() } ?: it.coachFunction) }
                saveRequest(base, edited.kind, edited.duration, edited.driving, saveGroups(base.groups, edited.present, edited.diff, fn::get) { f, row, v ->
                    // Someone no admin has released yet saves attendance in plaintext, as before.
                    try { GetuApp.keys.seal(f, row, v) } catch (e: ch.getu.app.crypto.NotReleased) { null }
                })
            }
            val day = api.call { api.attendance.saveAttendance(l.date, body, perSession = true) }
            val o = owners(api, GetuApp.keys)
            val a = GetuApp.keys.openDay(day, o)
            val named = s.copy(people = s.people + o.people)
            val seen = l.log.map(::logKey).toSet()
            val others = a.log.filter { logKey(it) !in seen && it.by.id != meId }
            val notice = if (others.isEmpty()) "" else "Seit dem Laden geändert: ${others.joinToString("; ") { "${logSentence(it, named::personName)} (${time(it.at)})" }}"
            // The picked day changed while saving: the answer is for another day.
            state.update { cur -> if (cur.loading || cur.loaded?.date != l.date) cur.copy(busy = false) else fresh(a, cur).copy(people = named.people, notice = notice) }
            "Gespeichert · " + edited.diff.mapNotNull { d -> l.groups.find { it.group.id == d.groupId }?.group?.name }.distinct().ifEmpty { listOf(a.kind) }.joinToString(", ")
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            // Same guard as the success path: an answer for another day must not show its error here.
            val stale = e is ApiError && e.code == "list_stale"
            val text = saveError(e)
            state.update { cur -> if (cur.loading || cur.loaded?.date != l.date) cur.copy(busy = false) else cur.copy(busy = false, stale = stale, error = text) }
            null
        }
    }
}

/**
 * While `dirty`, asks before the screen is left: by the back gesture, the bottom bar or a view switch, and by the returned function (the app-bar arrow).
 * `send` first tries to save on its own; `onSave` is the dialog's save button. Both return true when nothing is left to lose.
 */
@Composable
fun leaveGuard(
    dirty: Boolean, onBack: () -> Unit, title: String, text: String, saveLabel: String,
    onSave: suspend () -> Boolean, onDiscard: () -> Unit, send: suspend () -> Boolean = { false },
): () -> Unit {
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    var job by remember { mutableStateOf<Job?>(null) }
    val scope = rememberCoroutineScope()
    fun proceed(go: () -> Unit) { pending = null; AttendanceGuard.dirty = false; AttendanceGuard.blocked = null; go() }
    fun ask(go: () -> Unit) { if (job?.isActive != true) job = scope.launch { if (send()) proceed(go) else pending = go } }
    SideEffect { AttendanceGuard.dirty = dirty }
    DisposableEffect(Unit) { onDispose { AttendanceGuard.dirty = false; AttendanceGuard.blocked = null } }
    LaunchedEffect(AttendanceGuard.blocked) { AttendanceGuard.blocked?.let(::ask) }
    BackHandler(dirty) { ask(onBack) }
    pending?.let { go ->
        UnsavedDialog(
            title, text, saveLabel, { onDiscard(); proceed(go) },
            { pending = null; job = scope.launch { if (onSave()) proceed(go) else AttendanceGuard.blocked = null } },
            { pending = null; AttendanceGuard.blocked = null },
        )
    }
    return { if (dirty) ask(onBack) else onBack() }
}

@Composable
private fun UnsavedDialog(title: String, text: String, saveLabel: String, onDiscard: () -> Unit, onSave: () -> Unit, onCancel: () -> Unit) =
    AlertDialog(
        onCancel, title = { Text(title) }, text = { Text(text) },
        confirmButton = {
            Row {
                GTextButton("Verwerfen", onDiscard, danger = true)
                GTextButton(saveLabel, onSave)
            }
        },
        dismissButton = { GTextButton("Abbrechen", onCancel) },
        containerColor = Tok.surfaceRaised,
    )

/** Lets the bottom bar ask the screen with unsaved work (attendance, a Übung, grades) before it leaves: `dirty` = something unsaved, `blocked` = the navigation waiting for the answer. */
object AttendanceGuard {
    var dirty by mutableStateOf(false)
    var blocked by mutableStateOf<(() -> Unit)?>(null)

    /** The open day while it has unsaved changes. */
    var open: AnwesendViewModel.State? = null

    /** [open] of a session the server ended, with the identity it belongs to; memory only. */
    var kept: Pair<String, AnwesendViewModel.State>? = null

    fun keep(identity: String) { open?.let { kept = identity to it } }
    fun dropUnless(identity: String) { if (kept?.first != identity) kept = null }
}
private const val NAV = "\u0000nav"

/** Runs `go` at once, or hands it to the screen with unsaved work, which asks first. */
fun askingFirst(go: () -> Unit) = if (AttendanceGuard.dirty) AttendanceGuard.blocked = go else go()

@Composable
fun AnwesendScreen(me: Me, snack: SnackbarHostState, wantedDate: String? = null, wantedGroup: UUID? = null, vm: AnwesendViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val max = today()
    // A task or notification opens the day of the gap with its group in view. A date later than today is never valid.
    // Without a date, the latest training day still to record is picked. Once chosen it stays, so a save does not move the screen to another day.
    var date by rememberSaveable { mutableStateOf(wantedDate?.takeIf { it <= max } ?: AttendanceGuard.kept?.second?.loaded?.date?.toString() ?: "") }
    // The last weeks also feed the jump link of an empty day.
    var recent by remember { mutableStateOf<List<AttendanceCalendarDaysInner>>(emptyList()) }
    LaunchedEffect(Unit) {
        recent = try { GetuApp.api.call { GetuApp.api.attendance.getAttendanceCalendar(LocalDate.parse(addDays(max, -61)), LocalDate.parse(max), perSession = true) }.days } catch (e: ApiError) { emptyList() }
        if (date.isEmpty()) date = defaultDate(recent, max)
    }
    LaunchedEffect(date) {
        val back = AttendanceGuard.kept?.second?.takeIf { it.loaded?.date?.toString() == date }
        if (back != null) { AttendanceGuard.kept = null; vm.restore(back); vm.load(date, keep = true) }
        else if (date.isNotEmpty() && st.loaded == null && !st.loadError) vm.load(date)
    }
    val scope = rememberCoroutineScope()
    var pending by rememberSaveable { mutableStateOf<String?>(null) } // What waits for the answer: a date, or "" when leaving the screen.
    var leaving by remember { mutableStateOf(false) }
    fun changeDate(d: String) { if (d != date) { date = d; vm.load(d) } }
    fun pickDay(d: String) { if (d != date) { if (st.edits) pending = d else changeDate(d) } }
    fun cancel() { pending = null; AttendanceGuard.blocked = null }
    fun proceed(d: String) {
        pending = null
        when (d) { "" -> leaving = true; NAV -> { AttendanceGuard.dirty = false; AttendanceGuard.blocked?.invoke(); AttendanceGuard.blocked = null }; else -> changeDate(d) }
    }
    SideEffect { AttendanceGuard.dirty = st.edits }
    SideEffect { AttendanceGuard.open = st.takeIf { it.edits } }
    DisposableEffect(Unit) { onDispose { AttendanceGuard.dirty = false; AttendanceGuard.blocked = null; AttendanceGuard.open = null } }
    LaunchedEffect(AttendanceGuard.blocked) { if (AttendanceGuard.blocked != null) pending = NAV }
    val dispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    BackHandler(enabled = st.edits && !leaving) { pending = "" }
    LaunchedEffect(leaving) { if (leaving) dispatcher?.onBackPressed() }
    fun save(then: (() -> Unit)? = null) = scope.launch {
        // The log names the real person, also while acting as another (ADR 0025).
        // The save runs in the ViewModel's scope: rotation or a tab change must not cancel it half way.
        val text = vm.viewModelScope.async { vm.save(me.actingBy?.id ?: me.id) }.await() ?: return@launch
        snack.currentSnackbarData?.dismiss()
        then?.invoke()
        // The screen stays editable, so «Anpassen» only closes the note; it replaces the web's result card (`apps/web/src/Anwesenheit.tsx`).
        snack.showSnackbar(text, "Anpassen", duration = SnackbarDuration.Long)
    }

    var open by rememberSaveable { mutableStateOf(false) } // «Offen» (open) shows the list of groups still to record instead of the calendar day.
    var focus by rememberSaveable { mutableStateOf(wantedGroup?.toString()) } // The group of a tapped open entry.
    Column(Modifier.fillMaxSize()) {
        AppBar("Anwesenheit")
        GSegmented(listOf("Kalender", "Offen"), if (open) 1 else 0, { open = it == 1 }, Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2))
        val l = st.loaded
        if (open) OpenList(Modifier.weight(1f), vm, snack, scope) { d, g -> focus = g.toString(); open = false; pickDay(d) }
        else if (l == null) Column(Modifier.weight(1f).padding(Tok.space4), verticalArrangement = Arrangement.spacedBy(Tok.space4)) {
            if (st.loadError) { ErrorText("Die Anwesenheit konnte nicht geladen werden."); GButton("Nochmals versuchen", { vm.load(date) }) }
            else Muted("Lädt …")
        } else {
            // A pull reloads the day and would drop the unsaved edits, so it is skipped while there are any.
            PullToRefreshBox(st.loading, { if (st.edits) scope.launch { snack.showSnackbar("Zuerst speichern, dann aktualisieren.") } else vm.load(date) }, Modifier.weight(1f)) {
                Day(l, st, me, vm, date, focus?.let(UUID::fromString), nearestTraining(recent, date, max), ::pickDay, Modifier.fillMaxSize())
            }
            if (st.edits) SaveBar(st.busy, st.loading, st.error, st.stale) { if (st.stale) vm.load(date, keep = true) else save() }
        }
    }

    pending?.let { d ->
        UnsavedDialog(
            "Ungespeicherte Änderungen", st.loaded?.let { saveSummary(it.groups, st.diff, st.kind != it.kind || st.duration != it.durationMin, st.driversChanged) }.orEmpty(), "Speichern",
            { proceed(d) }, { save { proceed(d) }; pending = null }, { cancel() },
        )
    }
}

/** Pinned above the bottom bar while a group has unsaved edits: shows the progress, or the reason and a retry (the edits stay). */
@Composable
private fun SaveBar(saving: Boolean, loading: Boolean, error: String, stale: Boolean, onSave: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised)) {
        HorizontalDivider(color = Tok.line)
        Column(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space1)) {
            if (!saving) ErrorText(if (error.isEmpty()) "" else "$error Deine Änderungen sind noch da.")
            GButton(if (saving) "Wird gespeichert …" else if (stale) "Neu laden" else if (error.isNotEmpty()) "Erneut versuchen" else "Speichern", onSave, primary = true, enabled = !saving && !loading)
        }
    }
}

/** The open groups since the start of the J+S (Jugend+Sport, youth sport) course, as the server decides, one line per day, newest first. Loaded on each visit and after «Kein Training», so a recorded group is gone. */
@Composable
private fun OpenList(modifier: Modifier, vm: AnwesendViewModel, snack: SnackbarHostState, scope: CoroutineScope, onPick: (String, UUID) -> Unit) {
    var gaps by remember { mutableStateOf<List<TasksAttendanceInner>?>(null) }
    var others by remember { mutableStateOf<Map<String, Int>>(emptyMap()) } // Recorded entries per date (`planned` minus `open`).
    var entries by remember { mutableStateOf<List<CalendarEntry>>(emptyList()) } // The «Kein Training» entries over the open days, labels opened.
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var version by remember { mutableStateOf(0) }
    var picked by rememberSaveable { mutableStateOf<Boolean?>(null) } // null means «Nur meine Gruppen» (only my groups), the default when any entry is mine.
    LaunchedEffect(version) {
        val api = GetuApp.api
        val list = try { api.call { api.attendance.getMyTasks(perSession = true, catchUp = true) }.attendance } catch (e: ApiError) { failed = true; return@LaunchedEffect }
        failed = false
        gaps = list
        if (list.isEmpty()) return@LaunchedEffect
        val from = list.minOf { it.date }
        val to = list.maxOf { it.date }
        // The two notes are extras: without them the lines still work.
        try {
            others = generateSequence(from) { it.plusDays(62) }.takeWhile { it <= to }.toList()
                .flatMap { d -> api.call { api.attendance.getAttendanceCalendar(d, minOf(d.plusDays(61), to), perSession = true) }.days }
                .associate { it.date.toString() to it.planned - it.open }
            owners(api, GetuApp.keys)
            entries = api.call { api.rules.listCalendar(from, to) }.filter { it.noTraining }
                .map { it.copy(label = GetuApp.keys.shown(Fields.CALENDAR_LABEL, it.id, it.labelCt, it.label)) }
        } catch (e: ApiError) { }
    }
    fun noTraining(date: String, list: List<TasksAttendanceInner>) = scope.launch {
        busy = true
        val day = LocalDate.parse(date)
        // Each write runs in the ViewModel's scope: rotation must not cancel it half way.
        suspend fun write(block: suspend () -> String): String = try { vm.viewModelScope.async { block() }.await() } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            saveError(e)
        } finally { version++ }
        var undo: List<SaveAttendanceRequestGroupsInner>? = null
        val text = write { undo = vm.noTraining(day, list); "Kein Training: ${list.map { it.group.name }.distinct().joinToString(", ")}" }
        busy = false
        snack.currentSnackbarData?.dismiss()
        val answer = snack.showSnackbar(text, undo?.let { "Rückgängig" }, duration = SnackbarDuration.Long)
        val entries = undo ?: return@launch
        if (answer == SnackbarResult.ActionPerformed) snack.showSnackbar(write { vm.undoNoTraining(day, entries); "Rückgängig gemacht." })
    }
    Column(modifier.verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
        val all = gaps
        if (failed) ErrorText("Die offenen Gruppen konnten nicht geladen werden.")
        else if (all == null) Muted("Lädt …")
        else {
            val hasMine = all.any { it.mine == true }
            val onlyMine = hasMine && (picked ?: true)
            if (hasMine) GSegmented(listOf("Alle Gruppen", "Nur meine Gruppen"), if (onlyMine) 1 else 0, { picked = it == 1 })
            val days = groupGaps(all, onlyMine)
            if (days.isEmpty()) Text("Alles erfasst.", style = MaterialTheme.typography.bodyLarge)
            days.forEach { (d, list) ->
                val names = list.map { it.group.name }.distinct().joinToString(", ")
                val holiday = closedEntry(entries, LocalDate.parse(d), list)
                GCard(Modifier.border(2.dp, Tok.amber, MaterialTheme.shapes.large)) {
                    Column(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space1)) {
                        Text(formatHeading(d), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                        Text(names, style = MaterialTheme.typography.bodyLarge)
                        openNote(holiday, others[d] ?: 0)?.let { Muted(it) }
                        Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2)) {
                            val record = Modifier.semantics { contentDescription = "Anwesenheit ${formatDay(d)} · $names" }
                            val none = Modifier.semantics { contentDescription = "Kein Training ${formatDay(d)} · $names" }
                            if (holiday == null) GButton("Erfassen", { onPick(d, list.first().group.id) }, modifier = record)
                            else GTextButton("Erfassen", { onPick(d, list.first().group.id) }, record)
                            if (holiday != null) GButton("Kein Training", { noTraining(d, list) }, enabled = !busy, modifier = none)
                            else GTextButton("Kein Training", { noTraining(d, list) }, none, enabled = !busy)
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Day(l: AttendanceDay, st: AnwesendViewModel.State, me: Me, vm: AnwesendViewModel, date: String, wantedGroup: UUID?, jump: String?, onPickDay: (String) -> Unit, modifier: Modifier) {
    val manager = me.roles.any { it == ch.getu.app.logic.Role.head_coach || it == ch.getu.app.logic.Role.club_admin }
    var slotFilter by rememberSaveable { mutableStateOf("") }
    var showLog by rememberSaveable { mutableStateOf(false) }
    var showCal by rememberSaveable { mutableStateOf(false) }
    // A leader records their own groups (except a link to a group that is not theirs).
    var onlyMine by rememberSaveable { mutableStateOf(l.groups.any { it.mine } && l.groups.none { it.group.id == wantedGroup && !it.mine }) }
    LaunchedEffect(date) { showCal = false }
    var pickKind by rememberSaveable { mutableStateOf(false) }
    var pickDuration by rememberSaveable { mutableStateOf(false) }
    val slots = l.groups.map(::slot).distinct()
    val shown = l.groups.filter { (slotFilter.isEmpty() || slot(it) == slotFilter) && (!onlyMine || it.mine) }
    val max = today()

    Column(modifier.verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            Box(Modifier.width(56.dp).semantics(mergeDescendants = true) { contentDescription = "Vorheriger Tag" }) { GButton("‹", { onPickDay(addDays(date, -1)) }) }
            Box(Modifier.weight(1f).semantics(mergeDescendants = true) { contentDescription = "${formatDay(date)}, Kalender ${if (showCal) "schliessen" else "öffnen"}" }) {
                GButton(formatDay(date) + (if (st.kind != AttendanceKind.Training) " · ${st.kind}" else "") + (if (showCal) " ▴" else " ▾"), { showCal = !showCal })
            }
            Box(Modifier.width(56.dp).semantics(mergeDescendants = true) { contentDescription = "Nächster Tag" }) { GButton("›", { onPickDay(addDays(date, 1)) }, enabled = date < max) }
        }
        if (showCal) MonthCard(date, l, onlyMine, onPickDay)
        if (l.groups.isEmpty()) GCard {
            Column(Modifier.padding(Tok.space4).semantics(mergeDescendants = true) { }, Arrangement.spacedBy(Tok.space2)) {
                Text("Kein Training an diesem Tag.", style = MaterialTheme.typography.bodyLarge)
                if (jump != null) GButton("Zum nächsten Training: ${formatDay(jump)}", { onPickDay(jump) })
            }
        }
        if (l.groups.any { it.mine } && l.groups.any { !it.mine }) GSegmented(listOf("Alle Gruppen", "Nur meine Gruppen"), if (onlyMine) 1 else 0, { onlyMine = it == 1 })
        if (slots.size > 1) {
            val opts = listOf("") + slots
            var pick by rememberSaveable { mutableStateOf(false) }
            if (opts.size <= 3) Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                Text("Zeige Gruppen", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                GSegmented(opts.map { it.ifEmpty { "Alle" } }, opts.indexOf(slotFilter), { slotFilter = opts[it] })
            } else PickerField("Zeige Gruppen", slotFilter.ifEmpty { "Alle" }) { pick = true }
            if (pick) PickerSheet("Zeige Gruppen", opts.map { Opt(it, it.ifEmpty { "Alle" }) }, slotFilter, { slotFilter = it; pick = false }, { pick = false })
        }

        val (mine, others) = shown.partition { it.mine }
        mine.forEach { GroupCard(it, st, vm, "Deine Gruppe", it === l.groups.firstOrNull { x -> x.group.id == wantedGroup }, l.groups.any { x -> x !== it && x.group.id == it.group.id }) }
        if (others.isNotEmpty()) {
            HorizontalDivider(color = Tok.line, thickness = 2.dp)
            Text("Weitere Gruppen", color = Tok.inkMuted, style = MaterialTheme.typography.titleMedium)
        }
        others.forEach { GroupCard(it, st, vm, null, it === l.groups.firstOrNull { x -> x.group.id == wantedGroup }, l.groups.any { x -> x !== it && x.group.id == it.group.id }) }

        PickerField("Tätigkeit", st.kind) { pickKind = true }
        Muted((ATTENDANCE_KINDS.find { it.first == st.kind }?.second?.plus(". ") ?: "") + "Die Tätigkeit gilt für den ganzen Tag und alle Gruppen.")
        if (st.kind == AttendanceKind.Trainingstag) Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
            Text("Dauer", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
            GSegmented(TRAININGSTAG_MIN.map { "$it Min." }, TRAININGSTAG_MIN.indexOf(st.duration), { vm.setDuration(TRAININGSTAG_MIN[it]) })
        }
        if (st.kind == AttendanceKind.Wettkampf) {
            PickerField("Dauer", st.duration?.let(::durationLabel) ?: "Keine Dauer") { pickDuration = true }
            Muted("Optional. BASPO-Liste: 60, 75, 90, 120 … 300 Min.")
        }

        if (st.kind == AttendanceKind.Wettkampf) {
            Text("Fahrten", style = MaterialTheme.typography.titleMedium)
            GCard {
                Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                    Muted("Wer heute mit dem eigenen Auto an den Wettkampf fährt.")
                    fahrtRows(l.groups, st.leaders, st.names).forEach { r ->
                        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(r.name, style = MaterialTheme.typography.bodyLarge); Muted("Leitung ${r.groups}") }
                            GChip("Fahrt", r.id in st.drivers, { vm.flipDriver(r.id) })
                        }
                    }
                    Muted("Hier stehen alle, die heute bei einer Gruppe als Leitung erfasst sind.")
                }
            }
        }

        if (!st.edits) ErrorText(st.error)
        GCard {
            Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(6.dp)) {
                GTextButton("Verlauf (${l.log.size}) ${if (showLog) "▴" else "▾"}", { showLog = !showLog })
                if (showLog) {
                    if (l.log.isEmpty()) Muted("Noch nichts erfasst.")
                    val now = System.currentTimeMillis()
                    l.log.groupBy { it.group?.name ?: "Fahrten" }.forEach { (title, es) ->
                        Text(title, style = MaterialTheme.typography.titleMedium)
                        es.forEach { e -> Text("${logSentence(e, st::personName)} · ${relTime(now - e.at.toInstant().toEpochMilli())}", style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal), color = Tok.inkMuted) }
                    }
                    Muted("Alle dürfen ergänzen und korrigieren. Gespeicherte Änderungen erscheinen hier mit Name und Zeit.")
                }
            }
        }
        if (st.notice.isNotEmpty()) GCard { Text(st.notice, Modifier.padding(Tok.space4), style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal)) }
        Muted("Fehlt jemand? " + if (manager) "Turner:innen legst du im Browser an und teilst sie einer Gruppe zu." else "Frag die Hauptleitung, ob sie die Turner:in anlegt.")
    }
    if (pickKind) PickerSheet("Tätigkeit", ATTENDANCE_KINDS.map { (k, hint) -> Opt(k, k, sub = hint) }, st.kind, { v -> vm.setKind(v); pickKind = false }, { pickKind = false }, search = false)
    if (pickDuration) PickerSheet("Dauer", listOf(Opt("", "Keine Dauer")) + WETTKAMPF_MIN.map { Opt(it.toString(), durationLabel(it)) }, st.duration?.toString().orEmpty(), { v -> vm.setDuration(v.toIntOrNull()); pickDuration = false }, { pickDuration = false }, search = false)
}

/** Month calendar of the days with a training: green check = all recorded, amber ! = a group still open, dashed = still to come. Tap picks the day. Reloads after each save. */
@Composable
private fun MonthCard(date: String, loaded: AttendanceDay, onlyMine: Boolean, onPick: (String) -> Unit) {
    val api = GetuApp.api
    val max = today()
    var month by rememberSaveable { mutableStateOf(date.take(7)) }
    LaunchedEffect(date) { month = date.take(7) }
    val cells = monthGrid(month)
    var days by remember { mutableStateOf<Map<String, AttendanceCalendarDaysInner>>(emptyMap()) }
    // The marks are decorative: when their load fails, the month shows none.
    LaunchedEffect(month, loaded) {
        days = try { api.call { api.attendance.getAttendanceCalendar(LocalDate.parse("$month-01"), LocalDate.parse(cells.last()!!), perSession = true) }.days.associateBy { it.date.toString() } } catch (e: ApiError) { emptyMap() }
    }
    GCard {
        Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Box(Modifier.width(56.dp).semantics(mergeDescendants = true) { contentDescription = "Vorheriger Monat" }) { GButton("‹", { month = addMonths(month, -1) }) }
                Text(monthLabel(month), style = MaterialTheme.typography.titleMedium)
                Box(Modifier.width(56.dp).semantics(mergeDescendants = true) { contentDescription = "Nächster Monat" }) { GButton("›", { month = addMonths(month, 1) }, enabled = addMonths(month, 1) + "-01" <= max) }
            }
            Row(Modifier.fillMaxWidth()) { listOf("Mo", "Di", "Mi", "Do", "Fr", "Sa", "So").forEach { Text(it, Modifier.weight(1f), color = Tok.inkMuted, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelSmall) } }
            cells.chunked(7).forEach { week ->
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space1)) {
                    week.forEach { c -> Box(Modifier.weight(1f)) { if (c != null) CalendarDay(c, dayState(dayFor(days[c], onlyMine), c, max), openLabel(dayFor(days[c], onlyMine)), c == date, c <= max, onPick) } }
                    repeat(7 - week.size) { Box(Modifier.weight(1f)) }
                }
            }
            Muted("✓ alles erfasst · ! 2 offen = Gruppen noch nicht erfasst (bei «Nur meine Gruppen» deine) · gestrichelt geplant")
        }
    }
}

@Composable
private fun CalendarDay(c: String, st: DayState, open: String, selected: Boolean, enabled: Boolean, onPick: (String) -> Unit) {
    val (bg, edge, fg) = if (selected) Triple(Tok.petrol, Tok.petrol, Color.White) else when (st) {
        DayState.Tracked -> Triple(Tok.addSoft, Tok.present, Tok.present)
        DayState.Open -> Triple(Tok.surfaceRaised, Tok.amber, Tok.amber)
        else -> Triple(Color.Transparent, Color.Transparent, Tok.ink)
    }
    val label = when (st) { DayState.None -> "kein Training"; DayState.Planned -> "Training geplant"; DayState.Open -> "noch nicht alles erfasst"; DayState.Tracked -> "erfasst" }
    Box(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).background(bg, MaterialTheme.shapes.medium)
            .border(BorderStroke(1.5.dp, edge), MaterialTheme.shapes.medium)
            .then(if (st == DayState.Planned && !selected) Modifier.drawBehind { drawRoundRect(Tok.inkMuted, cornerRadius = CornerRadius(8.dp.toPx()), style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f)))) } else Modifier)
            .alpha(if (enabled) 1f else 0.5f)
            .selectable(selected, enabled = enabled, role = Role.Button) { onPick(c) }.semantics { contentDescription = "${formatDay(c)}, $label" + if (open.isNotEmpty() && st == DayState.Open) ", $open" else "" },
        Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(c.takeLast(2).toInt().toString() + when (st) { DayState.Tracked -> " ✓"; DayState.Open -> " !"; else -> "" }, color = fg, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (selected || st == DayState.Tracked || st == DayState.Open) FontWeight.Bold else FontWeight.Normal))
            if (open.isNotEmpty() && st == DayState.Open) Text(open, color = fg, style = MaterialTheme.typography.labelSmall)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GroupCard(g: AttendanceDayGroupsInner, st: AnwesendViewModel.State, vm: AnwesendViewModel, overline: String?, wanted: Boolean, sibling: Boolean) {
    val ms = g.members.filter { it.moved != true }
    val here = ms.count { presentKey(g, it.id) in st.present }
    val ro = g.readOnly == true
    val off = ro || st.busy
    val key = entryKey(g)
    val all = allButton(g.members) { presentKey(g, it) in st.present }.first
    val bring = remember { BringIntoViewRequester() }
    LaunchedEffect(wanted) { if (wanted) bring.bringIntoView() }
    val ids = st.leadersOf(g)
    val plan = if (g.leadersPrefilled) g.leaders.map { it.id }.toSet() else emptySet()
    val status = leaderStatus(g)
    var adding by rememberSaveable(key) { mutableStateOf(false) }
    val changed = st.diff.any { it.groupId == g.group.id && it.sessionId == g.sessionId }
    val need = needsRecording(g, changed)
    val gs = groupStatus(g.recordedBy != null, g.empty, here, ms.size, changed, need, g.skipped == true)
    GCard(Modifier.bringIntoViewRequester(bring).alpha(if (ro) 0.5f else 1f), color = if (g.mine) Tok.petrolSoft else Tok.surfaceRaised, edge = if (need) Tok.amber else Tok.line, edgeWidth = if (need) 2.dp else 1.dp) {
        Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(12.dp)) {
            if (overline != null) Text(overline.uppercase(), color = Tok.petrol, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
            Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                        GroupDot(g.group.color)
                        Text(groupLabel(g.group.name, g.group.level), style = MaterialTheme.typography.titleMedium)
                    }
                    Muted((if (g.startTime != null) "${slot(g)} · " else if (g.sessionId == null && sibling) "Ohne Trainingszeit · " else "") + "${ms.size} Turner:innen")
                    if (gs.text.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                        Text(gs.text, color = when (gs.tone) { GroupTone.Done -> Tok.present; GroupTone.Need -> Tok.amber; GroupTone.Empty, GroupTone.Skipped -> Tok.ink; else -> Tok.inkMuted }, style = MaterialTheme.typography.labelLarge.copy(fontWeight = if (gs.tone == GroupTone.Changed || gs.tone == GroupTone.None) FontWeight.Normal else FontWeight.Bold))
                    }
                    if (!changed) g.recordedBy?.let { Muted("Erfasst von ${it.name}, ${time(g.recordedAt!!)}") }
                }
                Box(Modifier.semantics(mergeDescendants = true) { contentDescription = "${if (all) "Keine" else "Alle"}, ${g.group.name}" }) {
                    GButton(if (all) "Keine" else "Alle", { vm.setAll(g, !all) }, enabled = !off, modifier = Modifier.widthIn(min = 88.dp))
                }
            }
            // Cell = padding + check icon + the longest expected word (a first name or a hyphen-separated surname part), so a name breaks only at a space or hyphen; it grows with the font scale.
            BoxWithConstraints {
                val gap = Tok.space2
                val cols = ((maxWidth + gap) / (160.dp * LocalDensity.current.fontScale + gap)).toInt().coerceIn(1, 4)
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    g.members.chunked(cols).forEach { row ->
                        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(gap)) {
                            row.forEach { m -> Box(Modifier.weight(1f)) { NameToggle(m.name, presentKey(g, m.id) in st.present, m.moved == true || off, absenceWord(m.absence).takeIf { m.moved != true }) { vm.toggle(g, m.id) } } }
                            repeat(cols - row.size) { Box(Modifier.weight(1f)) }
                        }
                    }
                }
            }
            absenceNote(g.members).let { if (it.isNotEmpty()) Muted(it) }
            if (ro) Muted("Nur lesbar, hier lässt sich nichts ändern.")
            if (gs.action && !ro) Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), Alignment.CenterStart) {
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                    if (gs.tone == GroupTone.Need) Icon(Icons.warn, null, Modifier.size(16.dp), tint = Tok.amber)
                    GTextButton((if (key in st.empties) "✓ " else "") + "Kein Training / niemand da", { vm.markEmpty(key) }, Modifier.semantics { selected = key in st.empties })
                }
            }
            if (gs.action && !ro) Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), Alignment.CenterStart) {
                Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                    GTextButton((if (key in st.skips) "✓ " else "") + "Nicht erfasst", { vm.markSkipped(key) }, Modifier.semantics { selected = key in st.skips })
                }
            }
            HorizontalDivider(color = Tok.line)
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Text("Leitung", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
                if (status.isNotEmpty()) Text(status, color = if (status.contains("offen")) Tok.amber else Tok.inkMuted, style = MaterialTheme.typography.labelLarge)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                ids.forEach { id -> LeaderChip(st.names[id].orEmpty(), id in plan) { if (!ro) vm.setLeaders(g, ids - id) } }
                repeat(g.openSlots) { OpenChip() }
                if (g.leadersPrefilled && ids.isNotEmpty() && key !in st.leaders) GButton("Leitung bestätigen", { vm.setLeaders(g, ids) }, enabled = !off)
                Box(Modifier.semantics(mergeDescendants = true) { contentDescription = "Leitung hinzufügen, ${g.group.name}" }) { GButton("+ Leitung", { adding = true }, enabled = !off) }
            }
            g.endTime?.let { end -> g.leaders.filter { it.id in ids }.mapNotNull { untilWarning(it.until, end) }.distinct() }.orEmpty()
                .forEach { Text(it, color = Tok.amber, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
        }
    }
    if (adding) PickerSheet("Leitung hinzufügen", st.coaches.filter { it.id !in ids }.map { Opt(it.id.toString(), it.name) }, "", { v -> vm.setLeaders(g, ids + UUID.fromString(v)); adding = false }, { adding = false }, search = true)
}

/** A leader of the group: dark when saved; dashed petrol-soft with the tag «Plan» while it only comes from the plan. Tap removes. */
@Composable
private fun LeaderChip(name: String, plan: Boolean, onRemove: () -> Unit) {
    val fg = if (plan) Tok.ink else Color.White
    Row(
        Modifier.heightIn(min = 48.dp).background(if (plan) Tok.petrolSoft else Tok.ink, MaterialTheme.shapes.medium)
            .then(if (plan) Modifier.drawBehind { drawRoundRect(Tok.petrol, cornerRadius = CornerRadius(8.dp.toPx()), style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 8f)))) } else Modifier)
            .clickable(role = Role.Button, onClick = onRemove).semantics { contentDescription = if (plan) "$name, aus Plan, entfernen" else "$name entfernen" }.padding(horizontal = 12.dp),
        Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
    ) {
        Text(name, color = fg, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
        if (plan) Text("aus Plan", Modifier.border(1.dp, Tok.petrol, RoundedCornerShape(4.dp)).padding(horizontal = 4.dp), color = Tok.petrol, style = MaterialTheme.typography.labelSmall)
        Icon(Icons.close, null, Modifier.size(16.dp), tint = fg)
    }
}

/** An empty coach slot of the plan (amber, always with the word). */
@Composable
private fun OpenChip() =
    Row(
        Modifier.heightIn(min = 48.dp).background(Tok.surfaceRaised, MaterialTheme.shapes.medium).border(BorderStroke(1.5.dp, Tok.amber), MaterialTheme.shapes.medium).padding(horizontal = 12.dp),
        Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
    ) {
        Icon(Icons.warn, null, Modifier.size(16.dp), tint = Tok.amber)
        Text("Offen", color = Tok.amber, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
    }

/** Selected = sport-colour fill, white text and a white check (the check and the checkbox state also say it without colour); a moved member is greyed and cannot be changed. */
@Composable
private fun NameToggle(name: String, on: Boolean, moved: Boolean, absence: String?, onChange: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).alpha(if (moved) 0.5f else 1f)
            .background(if (on) Tok.sportGetu else Tok.surfaceRaised, RoundedCornerShape(20.dp))
            .border(BorderStroke(1.dp, if (on) Tok.sportGetu else Tok.inkMuted), RoundedCornerShape(20.dp))
            .toggleable(on, !moved, Role.Checkbox) { onChange() }.padding(horizontal = Tok.space2, vertical = Tok.space1),
        Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
    ) {
        if (on) Icon(Icons.check, null, Modifier.size(18.dp), tint = Color.White)
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(name, Modifier.semantics { contentDescription = listOfNotNull(name, absence).joinToString(", ") }, color = if (on) Color.White else Color.Unspecified, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal))
            // Spoken with the name above, so not a second time.
            if (absence != null) Text(absence, Modifier.clearAndSetSemantics { }, color = if (on) Color.White else Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
            if (moved) Text("nicht mehr in der Gruppe", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
        }
    }
}
