package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.CreateGroupRequest
import ch.getu.api.models.CreateHallRequest
import ch.getu.api.models.CreateTrainingRequest
import ch.getu.api.models.CreateTrainingTimeRequest
import ch.getu.api.models.DisciplineCode
import ch.getu.api.models.Group
import ch.getu.api.models.Hall
import ch.getu.api.models.HallResources
import ch.getu.api.models.PatchGroupRequest
import ch.getu.api.models.PatchHallRequest
import ch.getu.api.models.PatchTrainingRequest
import ch.getu.api.models.PatchTrainingTimeRequest
import ch.getu.api.models.Person
import ch.getu.api.models.Role
import ch.getu.api.models.SetRegularCoachesRequestInner
import ch.getu.api.models.Training
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingTime
import ch.getu.app.logic.LEGEND
import ch.getu.app.logic.abbr
import ch.getu.app.logic.groupLabel
import ch.getu.app.logic.trainingSummary
import ch.getu.app.logic.weekdayShort
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

class AdminPlanViewModel : ViewModel() {
    data class State(val trainings: List<Training>? = null, val halls: List<Hall>? = null, val coaches: List<Person> = emptyList(), val error: Boolean = false)

    private val api = GetuApp.api
    val state = MutableStateFlow(State())

    suspend fun reload() {
        try {
            val t = api.call { api.rules.listTrainings() }
            val h = api.call { api.rules.listHalls() }
            state.update { it.copy(trainings = t, halls = h, error = false) }
        } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    suspend fun loadCoaches() {
        try { state.update { s -> s.copy(coaches = api.call { api.people.listPeople() }.filter { Role.coach in it.roles }) } } catch (_: ApiError) {}
    }

    suspend fun createTraining() = api.call { api.rules.createTraining(CreateTrainingRequest("Neues Training")) }
    suspend fun patchTraining(id: UUID, b: PatchTrainingRequest) { api.call { api.rules.patchTraining(id, b) } }
    suspend fun createTime(t: UUID, b: CreateTrainingTimeRequest) { api.call { api.rules.createTrainingTime(t, b) } }
    suspend fun patchTime(id: UUID, b: PatchTrainingTimeRequest) { api.call { api.rules.patchTrainingTime(id, b) } }
    suspend fun deleteTime(id: UUID) { api.call { api.rules.deleteTrainingTime(id) } }
    suspend fun createGroup(t: UUID, n: Int) = api.call { api.rules.createGroup(t, CreateGroupRequest("Gruppe $n", "", 1)) }
    suspend fun patchGroup(id: UUID, b: PatchGroupRequest) { api.call { api.rules.patchGroup(id, b) } }
    suspend fun setCoaches(id: UUID, c: List<SetRegularCoachesRequestInner>) { api.call { api.rules.setRegularCoaches(id, c) } }
    suspend fun createHall() = api.call { api.rules.createHall(CreateHallRequest("Neue Halle")) }
    suspend fun patchHall(id: UUID, b: PatchHallRequest) { api.call { api.rules.patchHall(id, b) } }
}

private val CODES = listOf(DisciplineCode.Ba, DisciplineCode.Re, DisciplineCode.Bo, DisciplineCode.SSB, DisciplineCode.SR, DisciplineCode.Sp)
private val COLORS = listOf(TrainingColor.petrol to "Petrol", TrainingColor.slate to "Schiefer", TrainingColor.plum to "Pflaume")
private val WEEKDAYS = listOf("Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag")
private fun weekdayName(n: Int) = WEEKDAYS[n - 1]
private fun HallResources.of(c: DisciplineCode) = when (c) { DisciplineCode.Ba -> ba; DisciplineCode.Re -> re; DisciplineCode.Bo -> bo; DisciplineCode.SSB -> SSB; DisciplineCode.SR -> SR; DisciplineCode.Sp -> sp } ?: 0
private fun hallLine(h: Hall) = CODES.joinToString(" · ") { "${abbr(it)} ${h.resources.of(it)}" }

/** Admin › Trainingsplan: trainings and halls as lists, the entry to «Plan generieren» (board `Admin-Trainingsplan-Android`). `openTraining` comes from the Gruppen list. */
@Composable
fun AdminPlanScreen(openTraining: String?, snack: SnackbarHostState, onBack: () -> Unit, onPreview: () -> Unit, vm: AdminPlanViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.reload(); vm.loadCoaches() }
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf(openTraining) }
    var group by rememberSaveable { mutableStateOf<String?>(null) }
    var time by rememberSaveable { mutableStateOf<String?>(null) } // time id or "new"
    var hall by rememberSaveable { mutableStateOf<String?>(null) }
    val trainings = st.trainings.orEmpty().filter { !it.archived }
    val halls = st.halls.orEmpty().filter { !it.archived }
    val t = trainings.find { it.id.toString() == open }
    val g = t?.groups?.find { it.id.toString() == group }
    val x = t?.times?.find { it.id.toString() == time }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("Trainingsplan", onBack)
            if (st.error) ErrorText("Die Regeln konnten nicht geladen werden.")
            LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 88.dp)) {
                item { Muted("Trainings, Zeiten, Hallen und Gruppen. Training antippen, um die Regeln zu bearbeiten.", Modifier.padding(Tok.space4)); HorizontalDivider(color = Tok.line) }
                item { SectionTitle("Trainings") }
                items(trainings, key = { it.id }) { tr ->
                    ListRow(tr.name, trainingSummary(tr), { open = tr.id.toString() }, lead = { ColorSquare(tr.color) })
                    HorizontalDivider(color = Tok.line)
                }
                item { SectionTitle("Hallen") }
                item { Muted("Eine Halle stellt Geräte bereit. Der Plan prüft, dass nie mehr Gruppen gleichzeitig an einem Gerät sind, als die Halle davon hat.", Modifier.padding(horizontal = Tok.space4)) }
                items(halls, key = { it.id }) { h ->
                    ListRow(h.name, hallLine(h), { hall = h.id.toString() })
                    HorizontalDivider(color = Tok.line)
                }
                item { GTextButton("+ Halle", { scope.launch { act(snack, vm::reload) { vm.createHall().also { hall = it.id.toString() }; "" } } }, Modifier.padding(horizontal = Tok.space2)) }
                item { SectionTitle("Plan generieren") }
                item {
                    Column(Modifier.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        Muted("Nichts wird automatisch erzeugt. Die Vorschau zeigt, was sich ändern würde; erst «Plan generieren» schreibt es.")
                        GButton("Vorschau erstellen", onPreview, primary = true)
                        Muted(LEGEND)
                    }
                }
            }
        }
        ExtendedFloatingActionButton(
            { scope.launch { act(snack, vm::reload) { vm.createTraining().also { open = it.id.toString() }; "" } } },
            Modifier.align(Alignment.BottomEnd).padding(Tok.space4).semantics { contentDescription = "Training hinzufügen" }, containerColor = Tok.petrol, contentColor = Color.White,
        ) { Icon(Icons.add, null); Text("  Training") }
    }

    // key: a dialog opened for another training must not restore the saved fields of the previous one.
    if (t != null) androidx.compose.runtime.key(t.id) {
        TrainingDialog(t, { group = it.id.toString() }, { time = it }, { n -> scope.launch { act(snack, vm::reload) { vm.createGroup(t.id, n).also { group = it.id.toString() }; "" } } },
            { name, color -> scope.launch { act(snack, vm::reload) { vm.patchTraining(t.id, PatchTrainingRequest(name = name.takeIf { it != t.name }, color = color.takeIf { it != t.color })); "Gespeichert." } }; open = null },
            { open = null; scope.launch { act(snack, vm::reload) { vm.patchTraining(t.id, PatchTrainingRequest(archived = true)); "Archiviert." } } }, { open = null })
    }
    if (t != null && time != null && (x != null || time == "new")) androidx.compose.runtime.key(time) {
        TimeSheet(t, x, halls, vm, { time = null; scope.launch { act(snack, vm::reload) { it } } }, { time = null })
    }
    if (t != null && g != null) androidx.compose.runtime.key(g.id) {
        GroupSheet(t, g, st.coaches, vm, { group = null; scope.launch { act(snack, vm::reload) { it } } }, { group = null })
    }
    val h = halls.find { it.id.toString() == hall }
    if (h != null) androidx.compose.runtime.key(h.id) { HallSheet(h, vm, { hall = null; scope.launch { act(snack, vm::reload) { "Gespeichert." } } }, { hall = null }) }
}

@Composable
private fun TrainingDialog(
    t: Training, onGroup: (Group) -> Unit, onTime: (String) -> Unit, onNewGroup: (Int) -> Unit,
    onSave: (String, TrainingColor) -> Unit, onArchive: () -> Unit, onClose: () -> Unit,
) {
    var name by rememberSaveable { mutableStateOf(t.name) }
    var color by rememberSaveable { mutableStateOf(t.color.value) }
    var confirm by rememberSaveable { mutableStateOf(false) }
    val times = t.times.sortedWith(compareBy({ it.weekday }, { it.startTime }))
    val groups = t.groups.filter { !it.archived }
    FullDialog(t.name, "Speichern", name.isNotBlank(), { onSave(name.trim(), COLORS.first { it.first.value == color }.first) }, onClose) {
        GField("Name des Trainings", name, { name = it })
        Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
            Muted("Farbe")
            GSegmented(COLORS.map { it.second }, COLORS.indexOfFirst { it.first.value == color }, { color = COLORS[it].first.value })
        }
        Column {
            Text("Trainingszeiten", style = MaterialTheme.typography.titleMedium)
            times.forEach { x -> ListRow("${weekdayName(x.weekday)} ${x.startTime}–${x.endTime}", x.hall.name, { onTime(x.id.toString()) }); HorizontalDivider(color = Tok.line) }
            GTextButton("Trainingszeit hinzufügen", { onTime("new") })
        }
        Column {
            Text("Gruppen", style = MaterialTheme.typography.titleMedium)
            groups.forEach { g ->
                val coaches = times.joinToString(" · ") { x -> "${weekdayShort(x.weekday)}: " + g.regularCoaches.filter { it.timeId == x.id }.joinToString(", ") { it.person.name }.ifEmpty { "–" } }
                ListRow(groupLabel(g.name, g.level), "Rotation ${g.rotation.joinToString(" ") { abbr(it) }.ifEmpty { "–" }} · ${g.perSession} pro Training", { onGroup(g) }, third = if (times.isEmpty()) "" else "Stammleitung $coaches")
                HorizontalDivider(color = Tok.line)
            }
            GTextButton("Gruppe hinzufügen", { onNewGroup(groups.size + 1) })
        }
        Muted("Kommt eine dritte Trainingszeit dazu, erhält jede Gruppe eine dritte Stammleitung.")
        GTextButton("Training archivieren", { confirm = true }, Modifier.fillMaxWidth(), danger = true)
    }
    if (confirm) Confirm("Training «${t.name}» archivieren?", "Das Training erscheint nicht mehr im Plan. Bestehende Termine bleiben.", "Archivieren", { confirm = false; onArchive() }, { confirm = false })
}

@Composable
private fun TimeSheet(t: Training, x: TrainingTime?, halls: List<Hall>, vm: AdminPlanViewModel, onDone: (String) -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var weekday by rememberSaveable { mutableStateOf(x?.weekday ?: 1) }
    var start by rememberSaveable { mutableStateOf(x?.startTime ?: "18:00") }
    var end by rememberSaveable { mutableStateOf(x?.endTime ?: "20:00") }
    var hallId by rememberSaveable { mutableStateOf((x?.hall?.id ?: halls.firstOrNull()?.id)?.toString().orEmpty()) }
    var pickHall by rememberSaveable { mutableStateOf(false) }
    var confirm by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var pickDay by rememberSaveable { mutableStateOf(false) }
    val hallOpts = halls.map { Opt(it.id.toString(), it.name) }.let { o -> if (o.any { it.value == hallId }) o else o + Opt(hallId, x?.hall?.name.orEmpty()) }
    FormSheet(if (x == null) "Trainingszeit hinzufügen" else "Trainingszeit", onClose) {
        ErrorText(error)
        PickerField("Tag", weekdayName(weekday)) { pickDay = true }
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
            Box(Modifier.weight(1f)) { TimeField("Von", start) { start = it } }
            Box(Modifier.weight(1f)) { TimeField("Bis", end) { end = it } }
        }
        PickerField("Halle", hallOpts.find { it.value == hallId }?.label ?: "Halle wählen …") { pickHall = true }
        GButton(if (x == null) "Hinzufügen" else "Speichern", {
            scope.save({ busy = it }, { error = it }, { onDone(if (x == null) "Trainingszeit hinzugefügt." else "Gespeichert.") }) {
                if (x == null) vm.createTime(t.id, CreateTrainingTimeRequest(weekday, start, end, UUID.fromString(hallId)))
                else vm.patchTime(x.id, PatchTrainingTimeRequest(weekday.takeIf { it != x.weekday }, start.takeIf { it != x.startTime }, end.takeIf { it != x.endTime }, UUID.fromString(hallId).takeIf { it != x.hall.id }))
            }
        }, primary = true, enabled = !busy && hallId.isNotEmpty())
        if (x != null) GTextButton("Trainingszeit entfernen", { confirm = true }, Modifier.fillMaxWidth(), danger = true)
    }
    if (pickDay) PickerSheet("Tag", WEEKDAYS.mapIndexed { i, n -> Opt((i + 1).toString(), n) }, weekday.toString(), { weekday = it.toInt(); pickDay = false }, { pickDay = false })
    if (pickHall) PickerSheet("Halle", hallOpts, hallId, { hallId = it; pickHall = false }, { pickHall = false })
    if (confirm && x != null) Confirm("Trainingszeit entfernen?", "${weekdayName(x.weekday)} ${x.startTime}–${x.endTime} entfällt für alle Gruppen dieses Trainings.", "Entfernen", {
        confirm = false
        scope.save({ busy = it }, { error = it }, { onDone("Entfernt.") }) { vm.deleteTime(x.id) }
    }, { confirm = false })
}

@Composable
private fun GroupSheet(t: Training, g: Group, coaches: List<Person>, vm: AdminPlanViewModel, onDone: (String) -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf(g.name) }
    var level by rememberSaveable { mutableStateOf(g.level) }
    var needed by rememberSaveable { mutableStateOf(g.coachesNeeded) }
    var per by rememberSaveable { mutableStateOf(g.perSession) }
    var rot by remember { mutableStateOf(g.rotation) }
    var chosen by remember { mutableStateOf(g.regularCoaches.map { it.timeId to it.person.id }.toSet()) }
    var pickTime by rememberSaveable { mutableStateOf<String?>(null) }
    var confirm by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val times = t.times.sortedWith(compareBy({ it.weekday }, { it.startTime }))
    val before = g.regularCoaches.map { it.timeId to it.person.id }.toSet()
    val byId = (coaches.map { it.id to it.name } + g.regularCoaches.map { it.person.id to it.person.name }).toMap()

    FormSheet("Gruppe bearbeiten", onClose) {
        ErrorText(error)
        GField("Gruppe", name, { name = it })
        GField("Stufe", level, { level = it })
        Stepper("Leitungen benötigt", needed, 0, 10, { needed = it })
        Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
            Muted("Geräte-Rotation · ziehen zum Ordnen")
            RotationEditor(rot, { rot = it; per = minOf(per, it.size) })
        }
        Stepper("Geräte pro Training", per, 0, rot.size, { per = it })
        times.forEach { x ->
            val names = chosen.filter { it.first == x.id }.map { byId[it.second] ?: "?" }
            PickerField("Stammleitung ${weekdayName(x.weekday)}", names.joinToString(", ").ifEmpty { "–" }) { pickTime = x.id.toString() }
        }
        GButton("Übernehmen", {
            scope.save({ busy = it }, { error = it }, { onDone("Gespeichert.") }) {
                vm.patchGroup(g.id, PatchGroupRequest(
                    name = name.trim().takeIf { it != g.name }, level = level.trim().takeIf { it != g.level }, coachesNeeded = needed.takeIf { it != g.coachesNeeded },
                    rotation = rot.takeIf { it != g.rotation }, perSession = minOf(per, rot.size).takeIf { it != g.perSession },
                ))
                if (chosen != before) vm.setCoaches(g.id, chosen.map { SetRegularCoachesRequestInner(it.first, it.second) })
            }
        }, primary = true, enabled = !busy && name.isNotBlank())
        GTextButton("Gruppe entfernen", { confirm = true }, Modifier.fillMaxWidth(), enabled = g.gymnastCount == 0, danger = true)
        if (g.gymnastCount > 0) Muted("Eine Gruppe lässt sich erst entfernen, wenn niemand mehr zugeteilt ist.")
    }
    val tid = pickTime?.let(UUID::fromString)
    val pt = times.find { it.id == tid }
    if (pt != null) PeopleSheet("Stammleitung ${weekdayName(pt.weekday)}", coaches, chosen.filter { it.first == pt.id }.map { it.second }.toSet(), { ids -> chosen = chosen.filter { it.first != pt.id }.toSet() + ids.map { pt.id to it } }, { pickTime = null })
    if (confirm) Confirm("Gruppe ${groupLabel(g.name, g.level)} entfernen?", "Niemand ist mehr zugeteilt. Vergangene Termine und Anwesenheiten bleiben im Verlauf erhalten.", "Entfernen", {
        confirm = false
        scope.save({ busy = it }, { error = it }, { onDone("Gruppe entfernt.") }) { vm.patchGroup(g.id, PatchGroupRequest(archived = true)) }
    }, { confirm = false })
}

/** Rotation as a list with a drag handle per row; «Nach oben/unten» as TalkBack actions. Unused devices are added with «+». */
@Composable
private fun RotationEditor(rot: List<DisciplineCode>, onChange: (List<DisciplineCode>) -> Unit) {
    val rowPx = with(LocalDensity.current) { 56.dp.toPx() }
    var dragging by remember { mutableStateOf<DisciplineCode?>(null) }
    var dy by remember { mutableFloatStateOf(0f) }
    val current by androidx.compose.runtime.rememberUpdatedState(rot)
    fun move(c: DisciplineCode, d: Int) {
        val i = current.indexOf(c)
        if (i + d !in current.indices) return
        onChange(current.toMutableList().apply { removeAt(i); add(i + d, c) })
    }
    Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised, MaterialTheme.shapes.medium)) {
        rot.forEach { c ->
            androidx.compose.runtime.key(c) {
                val drag = dragging == c
                Row(
                    Modifier.fillMaxWidth().height(56.dp).then(if (drag) Modifier.zIndex(1f).graphicsLayer { translationY = dy }.background(Tok.petrolSoft) else Modifier)
                        .semantics { customActions = listOf(CustomAccessibilityAction("Nach oben") { move(c, -1); true }, CustomAccessibilityAction("Nach unten") { move(c, 1); true }, CustomAccessibilityAction("Entfernen") { onChange(rot - c); true }) },
                    Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier.size(48.dp).pointerInput(c) {
                            detectDragGestures({ dragging = c; dy = 0f }, { dragging = null; dy = 0f }, { dragging = null; dy = 0f }) { change, amount ->
                                change.consume()
                                dy += amount.y
                                val i = current.indexOf(c)
                                if (dy > rowPx / 2 && i < current.size - 1) { move(c, 1); dy -= rowPx } else if (dy < -rowPx / 2 && i > 0) { move(c, -1); dy += rowPx }
                            }
                        }, Alignment.Center,
                    ) { Icon(Icons.drag, "${abbr(c)} verschieben", Modifier.size(24.dp), tint = Tok.inkMuted) }
                    Text(abbr(c), Modifier.width(36.dp), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold))
                    Text(DISC_NAME.getValue(c), Modifier.weight(1f))
                    androidx.compose.material3.IconButton({ onChange(rot - c) }) { Icon(Icons.close, "${abbr(c)} entfernen") }
                }
                HorizontalDivider(color = Tok.line)
            }
        }
    }
    val free = CODES.filter { it !in rot }
    if (free.isNotEmpty()) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
        free.forEach { c -> androidx.compose.foundation.layout.Box(Modifier.weight(1f)) { GButton("+ ${abbr(c)}", { onChange(rot + c) }) } }
    }
}


/** People with checkboxes and a search field; «Fertig» returns the selection. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PeopleSheet(title: String, people: List<Person>, selected: Set<UUID>, onDone: (Set<UUID>) -> Unit, onClose: () -> Unit) =
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        var q by remember { mutableStateOf("") }
        var sel by remember { mutableStateOf(selected) }
        Column(Modifier.fillMaxWidth().imePadding()) {
            Text(title, Modifier.padding(horizontal = Tok.space4), style = MaterialTheme.typography.headlineMedium)
            Box(Modifier.padding(Tok.space4)) { GField("Suchen", q, { q = it }) }
            LazyColumn(Modifier.weight(1f, fill = false)) {
                items(people.filter { q.isBlank() || it.name.contains(q.trim(), ignoreCase = true) }, key = { it.id }) { p ->
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { sel = if (p.id in sel) sel - p.id else sel + p.id }.padding(horizontal = Tok.space4), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                        Checkbox(p.id in sel, null, colors = CheckboxDefaults.colors(checkedColor = Tok.petrol))
                        Text(p.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                    }
                }
            }
            Box(Modifier.padding(Tok.space4)) { GButton("Fertig", { onDone(sel); onClose() }, primary = true) }
        }
    }

@Composable
private fun HallSheet(h: Hall, vm: AdminPlanViewModel, onDone: () -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf(h.name) }
    var res by rememberSaveable { mutableStateOf(CODES.map { h.resources.of(it) }) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    FormSheet("Halle bearbeiten", onClose) {
        ErrorText(error)
        GField("Halle", name, { name = it })
        Muted("Geräte, die die Halle bereitstellt")
        CODES.forEachIndexed { i, c -> Stepper("${abbr(c)} · ${DISC_NAME.getValue(c)}", res[i], 0, 20, { v -> res = res.toMutableList().also { it[i] = v } }) }
        GButton("Speichern", {
            scope.save({ busy = it }, { error = it }, onDone) {
                vm.patchHall(h.id, PatchHallRequest(name.trim().takeIf { it != h.name }, HallResources(res[0], res[1], res[2], res[3], res[4], res[5])))
            }
        }, primary = true, enabled = !busy && name.isNotBlank())
    }
}
