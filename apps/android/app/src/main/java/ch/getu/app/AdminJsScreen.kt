package ch.getu.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.getu.api.models.GroupBase
import ch.getu.api.models.JsCourse
import ch.getu.api.models.JsCourseInput
import ch.getu.api.models.JsCoursePatch
import ch.getu.api.models.JsCoursePerson
import ch.getu.api.models.JsExportPreview
import ch.getu.api.models.Season
import ch.getu.api.models.SetJsNumberRequest
import ch.getu.app.logic.countsLine
import ch.getu.app.logic.courseStatus
import ch.getu.app.logic.exportBounds
import ch.getu.app.logic.exportRangeError
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.formatLong
import ch.getu.app.logic.jsWarningText
import ch.getu.app.logic.kindTiles
import ch.getu.app.logic.newCourseDefaults
import ch.getu.app.logic.numberError
import ch.getu.app.logic.peopleHead
import ch.getu.app.logic.roleInCourse
import ch.getu.app.logic.shownPeople
import ch.getu.app.logic.today
import ch.getu.app.logic.warningDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.LocalDate
import java.util.UUID

private fun List<GroupBase>.names(ids: Collection<UUID>) = filter { it.id in ids }.joinToString(", ") { it.name }

/** Admin › J+S (board `Admin-JS-Android`): the courses, the season, the NDS import. */
@Composable
fun AdminJsScreen(snack: SnackbarHostState, onBack: () -> Unit, onOpen: (UUID) -> Unit) {
    val api = GetuApp.api
    val scope = rememberCoroutineScope()
    var active by remember { mutableStateOf<List<JsCourse>?>(null) }
    var old by remember { mutableStateOf<List<JsCourse>?>(null) }
    var groups by remember { mutableStateOf<List<GroupBase>>(emptyList()) }
    var season by remember { mutableStateOf<Season?>(null) }
    var archived by rememberSaveable { mutableStateOf(false) }
    var sheet by rememberSaveable { mutableStateOf("") } // "new" or "import"
    val reload: suspend () -> Unit = {
        active = runCatching { api.call { api.js.listJsCourses(false) } }.getOrNull()
        old = runCatching { api.call { api.js.listJsCourses(true) } }.getOrNull()
        season = runCatching { api.call { api.system.getSeason() } }.getOrNull()
        groups = runCatching { api.call { api.schedule.listGroups() } }.getOrDefault(emptyList())
    }
    LaunchedEffect(Unit) { reload() }
    val shown = (if (archived) old else active).orEmpty()
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("J+S", onBack, actions = { GTextButton("NDS-Import", { sheet = "import" }) })
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 88.dp)) {
                Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                    SectionTitle("Kurse", Modifier.padding(0.dp))
                    GSegmented(listOf("Aktiv (${active?.size ?: 0})", "Archiviert (${old?.size ?: 0})"), if (archived) 1 else 0, { archived = it == 1 })
                }
                HorizontalDivider(color = Tok.line)
                shown.forEach { c ->
                    ListRow(c.name, listOfNotNull(c.ndsNumber, "${c.groupIds.size} Gruppen", "${c.people} Personen").joinToString(" · "), { onOpen(c.id) }, third = "${formatLong(c.from.toString())} – ${formatLong(c.to.toString())}",
                        trail = { Text(courseStatus(c.missingNumbers), Modifier.padding(end = Tok.space2), color = if (c.missingNumbers > 0) Tok.amber else Tok.present, style = MaterialTheme.typography.labelLarge) })
                    HorizontalDivider(color = Tok.line)
                }
                if (shown.isEmpty()) Muted(if (archived) "Keine archivierten Kurse." else "Noch kein Kurs. Lege mit «+ Kurs» den ersten an.", Modifier.padding(Tok.space4))
                Column(Modifier.padding(Tok.space4)) { SeasonCard(snack, "Entschädigung") { season = it } }
                Muted("Ein Kurs bündelt Gruppen für einen Zeitraum, wie in der NDS. «NDS-Import» oben liest J+S-Nummern aus einer NDS-Datei ein.", Modifier.padding(Tok.space4))
            }
        }
        ExtendedFloatingActionButton({ sheet = "new" }, Modifier.align(Alignment.BottomEnd).padding(Tok.space4), containerColor = Tok.petrol, contentColor = Color.White) { Icon(Icons.add, null); Text("  Kurs") }
    }
    when (sheet) {
        "new" -> CourseSheet(null, groups, season, { sheet = "" }) { scope.launch { act(snack, reload) { "Kurs angelegt." } } }
        "import" -> FormSheet("J+S-Nummern aus NDS einlesen", { sheet = ""; scope.launch { reload() } }) { NdsImport() }
    }
}

@Composable
private fun CourseSheet(course: JsCourse?, groups: List<GroupBase>, season: Season?, onClose: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    val dflt = newCourseDefaults(season?.startMonth ?: 8, season?.startDay ?: 1, today())
    var name by remember { mutableStateOf(course?.name ?: "") }
    var nds by remember { mutableStateOf(course?.ndsNumber ?: "") }
    var from by remember { mutableStateOf(course?.from?.toString() ?: dflt.first) }
    var to by remember { mutableStateOf(course?.to?.toString() ?: dflt.second) }
    var ids by remember { mutableStateOf(course?.groupIds?.toSet() ?: emptySet()) }
    var pick by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    FormSheet("Kurs", onClose) {
        GField("Name", name, { name = it })
        GField("NDS-Kursnummer", nds, { nds = it })
        PickerField("Von", formatDate(from)) { pick = "from" }
        PickerField("Bis", formatDate(to)) { pick = "to" }
        Text("Gruppen", style = MaterialTheme.typography.titleMedium)
        groups.filter { !it.archived || it.id in ids }.forEach { g -> SwitchRow(g.name, g.id in ids, { on -> ids = if (on) ids + g.id else ids - g.id }) }
        Muted("Eine Gruppe gehört im selben Zeitraum zu höchstens einem Kurs. Wer in diesen Gruppen turnt oder sie leitet, gehört zum Kurs.")
        ErrorText(error)
        GButton("Speichern", {
            scope.save({ busy = it }, { error = it }, { onClose(); onDone() }) {
                val api = GetuApp.api
                if (course == null) api.call { api.js.createJsCourse(JsCourseInput(name.trim(), LocalDate.parse(from), LocalDate.parse(to), ids, nds.trim().ifEmpty { null })) }
                else api.call { api.js.updateJsCourse(course.id, JsCoursePatch(name.trim(), nds.trim().ifEmpty { null }, LocalDate.parse(from), LocalDate.parse(to), ids)) } // shortcut: the NDS number cannot be cleared here (the client leaves null fields out), clear it on the web
                Unit
            }
        }, primary = true, enabled = !busy && name.isNotBlank() && from <= to)
    }
    when (pick) {
        "from" -> GDatePicker(from, { from = it }, { pick = "" })
        "to" -> GDatePicker(to, { to = it }, { pick = "" })
    }
}

/** One course: its data, the people with inline J+S numbers (board `Kurs: Lücken direkt ergänzen`), archive. */
@Composable
fun AdminJsCourseScreen(id: UUID, snack: SnackbarHostState, onBack: () -> Unit, onExport: () -> Unit) {
    val api = GetuApp.api
    val scope = rememberCoroutineScope()
    var course by remember { mutableStateOf<JsCourse?>(null) }
    var people by remember { mutableStateOf<List<JsCoursePerson>>(emptyList()) }
    var groups by remember { mutableStateOf<List<GroupBase>>(emptyList()) }
    var error by remember { mutableStateOf("") }
    var edit by remember { mutableStateOf(false) }
    var gaps by rememberSaveable { mutableStateOf<Boolean?>(null) }
    var keep by remember { mutableStateOf(emptySet<String>()) } // rows filled in this view stay until reload
    val reload: suspend () -> Unit = {
        try {
            val all = api.call { api.js.listJsCourses(false) } + api.call { api.js.listJsCourses(true) }
            course = all.find { it.id == id }
            people = api.call { api.js.listJsCoursePeople(id) }
            groups = api.call { api.schedule.listGroups() }
            error = ""
        } catch (e: ApiError) { error = errText(e) }
    }
    LaunchedEffect(id) { reload() }
    val c = course
    val missing = people.count { it.jsNumber.isNullOrEmpty() }
    val onlyGaps = gaps ?: (missing > 0)
    Column(Modifier.fillMaxSize()) {
        AppBar(c?.name ?: "Kurs", onBack, actions = { if (c != null) GTextButton("Bearbeiten", { edit = true }) })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            ErrorText(error)
            if (c != null) {
                Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                    Muted("NDS-Kursnummer"); Text(c.ndsNumber ?: "–")
                    Muted("Zeitraum"); Text("${formatLong(c.from.toString())} – ${formatLong(c.to.toString())}")
                    Muted("Gruppen"); Text(groups.names(c.groupIds).ifEmpty { "–" })
                }
                HorizontalDivider(color = Tok.line)
                Text("Personen im Kurs", style = MaterialTheme.typography.titleMedium)
                Muted(peopleHead(people.size, missing))
                GSegmented(listOf("Lücken ($missing)", "Alle (${people.size})"), if (onlyGaps) 0 else 1, { gaps = it == 0 })
                val rows = shownPeople(people, onlyGaps, keep, { it.personId.toString() }, { it.jsNumber })
                rows.forEach { p -> androidx.compose.runtime.key(p.personId) { PersonRow(p) { keep = keep + it.toString(); scope.launch { reload() } } } }
                if (rows.isEmpty()) Muted(if (people.isNotEmpty()) "Alle haben eine J+S-Nummer." else "Noch niemand: Wähle Gruppen für den Kurs.")
                Muted("Eine Nummer wird gespeichert, sobald du das Feld verlässt. Sie gehört zur Person und gilt überall. Gerade ergänzte Zeilen bleiben bis zum Neuladen sichtbar.")
                GButton("NDS-Export", onExport, primary = true)
                HorizontalDivider(color = Tok.line)
                Muted("Archivierte Kurse bleiben lesbar und lassen sich weiter exportieren. Ihre Gruppen werden frei für einen neuen Kurs.")
                GButton(if (c.archived) "Kurs wieder aktivieren" else "Kurs archivieren", { scope.launch { act(snack, reload) { api.call { api.js.updateJsCourse(c.id, JsCoursePatch(archived = !c.archived)) }; if (c.archived) "Kurs wieder aktiv." else "Kurs archiviert." } } })
            }
        }
    }
    if (edit && c != null) CourseSheet(c, groups, null, { edit = false }) { scope.launch { act(snack, reload) { "Kurs gespeichert." } } }
}

@Composable
private fun PersonRow(p: JsCoursePerson, saved: (UUID) -> Unit) {
    val scope = rememberCoroutineScope()
    var v by remember(p.jsNumber) { mutableStateOf(p.jsNumber ?: "") }
    var state by remember { mutableStateOf("") } // "", "saved" or "error"
    var err by remember { mutableStateOf("") }
    var had by remember { mutableStateOf(false) }
    val commit = {
        val n = v.trim()
        if (n != (p.jsNumber ?: "")) {
            val bad = numberError(n)
            if (bad.isNotEmpty()) { state = "error"; err = bad }
            else scope.launch {
                try {
                    GetuApp.api.call { GetuApp.api.js.setJsNumber(p.personId, SetJsNumberRequest(n.ifEmpty { null })) }
                    state = "saved"; err = ""; saved(p.personId)
                } catch (e: ApiError) { state = "error"; err = errText(e) }
            }
        }
    }
    Column(Modifier.onFocusChanged { if (it.hasFocus) had = true else if (had) { had = false; commit() } }, verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
        Text(p.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
        Muted(roleInCourse(p.inCourseAs.value) + " · " + p.groups.joinToString(", ") { it.name })
        GField("J+S-Nummer", v, { v = it }, number = true)
        when {
            err.isNotEmpty() -> Text(err, color = Tok.absent, style = MaterialTheme.typography.labelLarge)
            state == "saved" -> Text("Gespeichert", color = Tok.present, style = MaterialTheme.typography.labelLarge)
            p.jsNumber.isNullOrEmpty() -> Text("Fehlt", color = Tok.amber, style = MaterialTheme.typography.labelLarge)
        }
        HorizontalDivider(color = Tok.line)
    }
}

/** NDS-Export of one course: period, preview with warnings, the file into the share sheet (board `NDS-Export: Vorschau mit Warnungen`). */
@Composable
fun AdminJsExportScreen(id: UUID, onBack: () -> Unit, onOpenDay: (String) -> Unit) {
    val api = GetuApp.api
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var course by remember { mutableStateOf<JsCourse?>(null) }
    var from by rememberSaveable { mutableStateOf("") }
    var to by rememberSaveable { mutableStateOf("") }
    var pick by remember { mutableStateOf("") }
    var pv by remember { mutableStateOf<JsExportPreview?>(null) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(id) {
        try {
            val c = (api.call { api.js.listJsCourses(false) } + api.call { api.js.listJsCourses(true) }).find { it.id == id } ?: return@LaunchedEffect
            course = c
            if (from.isEmpty()) exportBounds(c.from.toString(), c.to.toString(), today()).let { from = it.first; to = it.second }
        } catch (e: ApiError) { error = errText(e) }
    }
    val c = course
    val bad = if (c == null) "" else exportRangeError(c.from.toString(), c.to.toString(), from, to, today())
    val file = { format: String ->
        busy = true
        scope.launch {
            try {
                val body = api.call { api.raw.jsExport(id.toString(), format, from, to) }
                withContext(Dispatchers.IO) { shareFile(ctx, (if (format == "nds") "nds-awk" else "anwesenheit") + "-$from-$to.csv", "text/csv", body) }
                error = ""
            } catch (e: ApiError) { error = errText(e) } catch (e: IOException) { error = "Speichern hat nicht geklappt." }
            busy = false
        }
        Unit
    }
    Column(Modifier.fillMaxSize()) {
        AppBar("NDS-Export", onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            c?.let { Text(it.name, style = MaterialTheme.typography.titleMedium) }
            Muted("Exportiert die Anwesenheit dieses Kurses für die NDS. Der Zeitraum liegt innerhalb des Kurses.")
            PickerField("Von", if (from.isEmpty()) "" else formatDate(from)) { pick = "from" }
            PickerField("Bis", if (to.isEmpty()) "" else formatDate(to)) { pick = "to" }
            ErrorText(bad)
            GButton("Vorschau prüfen", {
                scope.launch {
                    try { pv = api.call { api.js.previewJsCourseExport(id, LocalDate.parse(from), LocalDate.parse(to)) }; error = "" } catch (e: ApiError) { pv = null; error = errText(e) }
                }
            }, enabled = c != null && bad.isEmpty())
            ErrorText(error)
            pv?.let { p ->
                Text("Vorschau · ${formatLong(p.from.toString())} – ${formatLong(p.to.toString())}", style = MaterialTheme.typography.titleMedium)
                Text(countsLine(p.counts.days, p.counts.groups, p.counts.gymnasts, p.counts.leaders))
                Muted(kindTiles(p.counts.trainings, p.counts.competitions, p.counts.trainingDays, p.counts.camps).joinToString(" · ") { "${it.first} ${it.second}" })
                if (p.warnings.isNotEmpty()) Text(if (p.warnings.size == 1) "1 Warnung" else "${p.warnings.size} Warnungen", color = Tok.amber, style = MaterialTheme.typography.titleMedium)
                p.warnings.forEach { w ->
                    val dates = w.dates.map { it.toString() }
                    Text("Warnung · " + jsWarningText(w.kind.value, dates, w.groupName, w.people.map { it.name }))
                    warningDate(w.kind.value, dates)?.let { d -> GTextButton("In der Anwesenheit öffnen", { onOpenDay(d) }) }
                }
                Muted("Herunterladen geht auch mit Warnungen; Personen ohne J+S-Nummer fehlen in der Datei.")
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                    GButton("Tabelle", { file("sheet") }, enabled = !busy)
                    GButton("NDS-Datei herunterladen", { file("nds") }, primary = true, enabled = !busy)
                }
            }
        }
    }
    when (pick) {
        "from" -> GDatePicker(from.ifEmpty { today() }, { from = it; pv = null }, { pick = "" })
        "to" -> GDatePicker(to.ifEmpty { today() }, { to = it; pv = null }, { pick = "" })
    }
}
