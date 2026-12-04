package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.ElementImport
import ch.getu.api.models.Feature
import ch.getu.app.logic.isOn
import ch.getu.api.models.Gymnast
import ch.getu.api.models.JsCourse
import ch.getu.api.models.Me
import ch.getu.api.models.Person
import ch.getu.api.models.Role
import ch.getu.api.models.Training
import ch.getu.app.logic.formatDate
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.OffsetDateTime
import java.time.ZoneId

/** The sections in three groups; `admin` ones show for Admin only (web `GROUPS`). */
private class Section(val group: String, val route: String, val label: String, val icon: ImageVector, val admin: Boolean, val feature: Feature? = null, val js: Boolean = false)

private val SECTIONS = listOf(
    Section("Training", "trainingsplan", "Trainingsplan", Icons.plan, false, Feature.trainingsplan),
    Section("Training", "kalender", "Kalender", Icons.today, false, Feature.trainingsplan),
    Section("Training", "gruppen", "Gruppen", Icons.board, false),
    Section("Personen", "turnerinnen", "Turner:innen", Icons.gymnast, false),
    Section("Personen", "personen", "Personen und Logins", Icons.person, true),
    Section("Verein", "js", "J+S", Icons.board, false, Feature.attendance, js = true),
    Section("Verein", "entschaedigung", "Entschädigung", Icons.att, true, Feature.attendance),
    Section("Verein", "verein", "Verein", Icons.gear, true),
    Section("Verein", "elemente", "Elemente-Verwaltung", Icons.att, true, Feature.elements),
)

private val ZURICH = ZoneId.of("Europe/Zurich")
private fun OffsetDateTime.zurich() = atZoneSameInstant(ZURICH)

class AdminViewModel : ViewModel() {
    data class State(
        val trainings: List<Training>? = null, val gymnasts: List<Gymnast>? = null, val people: List<Person>? = null,
        val imports: List<ElementImport>? = null, val courses: List<JsCourse>? = null,
    )

    val state = MutableStateFlow(State())

    /** Every status line loads on its own; one that fails just shows no line. */
    suspend fun load(admin: Boolean, elements: Boolean, js: Boolean) = coroutineScope {
        val api = GetuApp.api
        launch { state.update { it.copy(trainings = runCatching { api.call { api.rules.listTrainings() } }.getOrNull()) } }
        launch { state.update { it.copy(gymnasts = runCatching { api.call { api.gymnasts.listGymnasts() } }.getOrNull()) } }
        if (js) launch { state.update { it.copy(courses = runCatching { api.call { api.js.listJsCourses(false) } }.getOrNull()) } }
        if (admin) {
            launch { state.update { it.copy(people = runCatching { api.call { api.people.listPeople() } }.getOrNull()) } }
            // A switched-off feature answers 403 feature_off, which the shell would show as a full-page notice.
            if (elements) launch { state.update { it.copy(imports = runCatching { api.call { api.elements.listElementImports() } }.getOrNull()) } }
        }
    }
}

private fun plural(n: Int, one: String, many: String) = if (n == 1) "1 $one" else "$n $many"

private fun AdminViewModel.State.line(route: String): String {
    val active = trainings.orEmpty().filter { !it.archived }
    return when (route) {
        "trainingsplan" -> "Trainings, Zeiten, Hallen · Plan generieren"
        "kalender" -> "Ferien, Feiertage, Hallensperrungen"
        "turnerinnen" -> if (gymnasts == null || trainings == null) "" else "${gymnasts.size} aktiv · ${plural(active.sumOf { t -> t.groups.count { !it.archived } }, "Gruppe", "Gruppen")}"
        "gruppen" -> if (trainings == null) "" else "${plural(active.sumOf { t -> t.groups.count { !it.archived } }, "Gruppe", "Gruppen")} in ${plural(active.size, "Training", "Trainings")}"
        "personen" -> people?.let { p ->
            val invited = p.count { it.loginState == Person.LoginState.invited }
            val locked = p.count { it.loginState == Person.LoginState.locked }
            listOfNotNull(plural(p.size, "Person", "Personen"), if (invited > 0) "$invited eingeladen" else null, if (locked > 0) "$locked gesperrt" else null).joinToString(" · ")
        }.orEmpty()
        "js" -> courses?.let { c -> "${plural(c.size, "Kurs", "Kurse")} · ${c.sumOf { it.missingNumbers }} Nummern offen" }.orEmpty()
        "elemente" -> imports?.let { i -> i.maxOfOrNull { it.createdAt }?.let { "Katalog Stand ${formatDate(it.zurich().toLocalDate().toString())}" } ?: "Noch kein Katalog importiert" }.orEmpty()
        "entschaedigung" -> "Ansätze, Abrechnung nach Saison, CSV"
        "verein" -> "Zugriff, Verein, Protokoll"
        else -> ""
    }
}

/** Mehr › Admin: the sections as a list, each with a status line (board `Admin-Android`). */
@Composable
fun AdminScreen(me: Me, onOpen: (String) -> Unit, onBack: () -> Unit, vm: AdminViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    val admin = Role.club_admin in me.roles
    val manager = admin || Role.head_coach in me.roles
    val js = Role.js_coach in me.roles // a J+S-Coach without an admin role sees the J+S section only
    LaunchedEffect(Unit) { vm.load(admin, isOn(me.club?.features.orEmpty(), Feature.elements), js && isOn(me.club?.features.orEmpty(), Feature.attendance)) }
    Column(Modifier.fillMaxSize()) {
        AppBar("Admin", onBack)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tok.space4)) {
            Muted(if (admin) "Jeder Bereich öffnet sich als eigene Seite." else "Für die Hauptleitung, Admin und J+S-Coaches. Jeder Bereich öffnet sich als eigene Seite.", Modifier.padding(Tok.space4))
            HorizontalDivider(color = Tok.line)
            SECTIONS.filter { (if (it.js) js else manager && (admin || !it.admin)) && (it.feature == null || isOn(me.club?.features.orEmpty(), it.feature)) }.groupBy { it.group }.forEach { (group, sections) ->
              SectionTitle(group)
              sections.forEach { s ->
                ListRow(s.label, st.line(s.route), { onOpen(s.route) }, lead = { Icon(s.icon, null, Modifier.size(22.dp)) })
                HorizontalDivider(color = Tok.line)
              }
            }
            if (manager && !admin) Muted("Personen und Logins, Elemente und System sehen nur Admins.", Modifier.padding(Tok.space4))
        }
    }
}

/** Two-line list row of the boards: round lead, primary bold, secondary muted, chevron. */
@Composable
fun ListRow(primary: String, secondary: String, onClick: () -> Unit, lead: (@Composable () -> Unit)? = null, third: String = "", trail: (@Composable () -> Unit)? = null) =
    Row(
        Modifier.fillMaxWidth().background(Tok.surfaceRaised).heightIn(min = 72.dp).clickable(onClick = onClick).padding(start = Tok.space4, end = Tok.space2, top = Tok.space2, bottom = Tok.space2),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        if (lead != null) Box(Modifier.size(40.dp).background(Tok.surface, CircleShape), Alignment.Center) { lead() }
        Column(Modifier.weight(1f)) {
            Text(primary, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            if (secondary.isNotEmpty()) Muted(secondary)
            if (third.isNotEmpty()) Muted(third)
        }
        if (trail != null) trail() else Icon(Icons.chevron, null, Modifier.padding(end = Tok.space2).size(20.dp), tint = Tok.inkMuted)
    }

/** Full-screen dialog of the boards: X, title, text action in the top bar; the keyboard shrinks the content, not covers it. */
@Composable
fun FullDialog(title: String, action: String, actionEnabled: Boolean, onAction: () -> Unit, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize(), color = Tok.surface) {
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).background(Tok.surfaceRaised).padding(horizontal = Tok.space1), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClose) { Icon(Icons.close, "Schliessen") }
                    Text(title, Modifier.weight(1f), style = MaterialTheme.typography.headlineMedium, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                    GTextButton(action, onAction, enabled = actionEnabled)
                }
                HorizontalDivider(color = Tok.line)
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4), content = content)
            }
        }
    }
