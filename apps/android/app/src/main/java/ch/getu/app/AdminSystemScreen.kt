package ch.getu.app

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.foundation.background
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.apis.SystemApi
import ch.getu.api.models.AuditEntry
import ch.getu.api.models.Feedback
import ch.getu.api.models.MailStatus
import ch.getu.api.models.Person
import ch.getu.api.models.Settings
import ch.getu.api.models.SettingsPatch
import ch.getu.api.models.UpdateFeedbackRequest
import ch.getu.app.logic.KINDS
import ch.getu.app.logic.MAIL_CHIP
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.logoProblem
import ch.getu.app.logic.mailRows
import ch.getu.app.logic.newCount
import ch.getu.app.logic.safePath
import ch.getu.app.logic.shorten
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.UUID

private val AREAS = listOf(
    AuditEntry.Area.plan to "Trainingsplan", AuditEntry.Area.calendar to "Kalender", AuditEntry.Area.people to "Personen und Logins", AuditEntry.Area.system to "System",
    AuditEntry.Area.auth to "Anmeldungen", AuditEntry.Area.mail to "E-Mail", AuditEntry.Area.elements to "Elemente",
)
class AdminSystemViewModel : ViewModel() {
    data class Filter(val area: String = "", val person: String = "", val from: String = "", val to: String = "")
    data class State(
        val settings: Settings? = null,
        val people: List<Person> = emptyList(), val audit: List<AuditEntry>? = null, val cursor: String? = null, val filter: Filter = Filter(), val error: Boolean = false,
    )

    private val api = GetuApp.api
    val state = MutableStateFlow(State())

    /** Each part loads on its own; a failure of one shows no line for it. */
    private suspend fun <T> part(block: suspend () -> T, set: State.(T) -> State) {
        try { val v = block(); state.update { it.set(v).copy(error = false) } } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    suspend fun loadSettings() = part({ api.call { api.system.getSettings() } }) { copy(settings = it) }
    suspend fun loadPeople() { try { state.update { s -> s.copy(people = api.call { api.people.listPeople() }.filter { it.hasLogin }) } } catch (_: ApiError) {} }

    suspend fun patch(p: SettingsPatch) { val s = api.call { api.system.updateSettings(p) }; state.update { it.copy(settings = s) } }
    suspend fun uploadLogo(ctx: android.content.Context, uri: android.net.Uri) {
        val type = ctx.contentResolver.getType(uri)
        val bytes = withContext(Dispatchers.IO) { ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() } }
        if (logoProblem(type, bytes.size).isNotEmpty()) throw ApiError(0, "validation")
        api.call { api.raw.putLogo(bytes.toRequestBody(type!!.toMediaType())) }
    }
    suspend fun removeLogo() { api.call { api.clubs.deleteClubLogo() } }
    suspend fun logoutAll() = api.call { api.auth.logoutAll() }.removed

    suspend fun loadAudit(more: Boolean = false) {
        val f = state.value.filter
        val cursor = if (more) state.value.cursor else null
        part({ api.call { api.system.listAudit(SystemApi.AreaListAudit.entries.firstOrNull { it.value == f.area }, f.person.takeIf { it.isNotEmpty() }?.let(UUID::fromString), f.from.takeIf { it.isNotEmpty() }?.let(LocalDate::parse), f.to.takeIf { it.isNotEmpty() }?.let(LocalDate::parse), cursor) } }) {
            copy(audit = (if (more) audit.orEmpty() else emptyList()) + it.items, cursor = it.nextCursor)
        }
    }

    suspend fun filter(f: Filter) { state.update { it.copy(filter = f, audit = null) }; loadAudit() }
}

/** The settings pages: app bar with «Speichern», scrolling content. */
@Composable
private fun SettingsFrame(title: String, onBack: () -> Unit, canSave: Boolean, onSave: () -> Unit, error: Boolean = false, content: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxSize()) {
    AppBar(title, onBack) { GTextButton("Speichern", onSave, enabled = canSave) }
    if (error) ErrorText("Die Einstellungen konnten nicht geladen werden.")
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4), content = content)
}

@Composable
private fun Kv(k: String, v: String) = Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) { Muted(k); Text(v, style = MaterialTheme.typography.bodyLarge) }

/** Admin › Verein: the club's own sub-screens (board `Admin-System-Android`). Platform work (status, backups, login rules) lives in the web's GeTu.club Plattform. */
@Composable
fun AdminSystemScreen(platform: Boolean, onBack: () -> Unit, onOpen: (String) -> Unit, vm: AdminSystemViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.loadSettings() }
    val c = st.settings
    Column(Modifier.fillMaxSize()) {
        AppBar("Verein", onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            if (platform) { Muted("Sicherungen und Anmelderegeln: GeTu.club Plattform › System (im Web)", Modifier.padding(Tok.space4)); HorizontalDivider(color = Tok.line) }
            ListRow("Zugriff und Sitzungen", "Sitzungen", { onOpen("zugriff") }); HorizontalDivider(color = Tok.line)
            ListRow("Verein", c?.clubName.orEmpty(), { onOpen("verein") }); HorizontalDivider(color = Tok.line)
            ListRow("Protokoll", "Wer hat was geändert", { onOpen("protokoll") }); HorizontalDivider(color = Tok.line)
        }
    }
}

@Composable
fun AdminZugriffScreen(snack: SnackbarHostState, onBack: () -> Unit, vm: AdminSystemViewModel = viewModel()) {
    val scope = rememberCoroutineScope()
    var confirm by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        AppBar("Zugriff und Sitzungen", onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            Muted("Die Plattform ist öffentlich erreichbar. Ohne Login ist nur die Anmeldeseite sichtbar.")
            GButton("Alle Sitzungen abmelden", { confirm = true })
        }
    }
    if (confirm) Confirm("Alle Sitzungen abmelden?", "Alle anderen Personen werden auf allen Geräten abgemeldet. Deine eigene Sitzung bleibt bestehen.", "Alle abmelden", {
        confirm = false
        scope.launch { act(snack, {}) { "${vm.logoutAll()} Sitzungen abgemeldet." } }
    }, { confirm = false })
}

/** Streams a response into Downloads and returns the snackbar text (the API's refusal becomes its German text via `act`). */
private suspend fun download(ctx: android.content.Context, name: String, mime: String, call: suspend () -> retrofit2.Response<okhttp3.ResponseBody>): String {
    val body = GetuApp.api.call(call)
    return try {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { saveDownload(ctx, name, mime, body) }
        "$name in «Downloads» gespeichert."
    } catch (e: java.io.IOException) { "Speichern hat nicht geklappt." }
}

/** Club name and logo (club_admin). */
@Composable
fun AdminVereinScreen(app: AppViewModel, snack: SnackbarHostState, onBack: () -> Unit, vm: AdminSystemViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.loadSettings() }
    val s = st.settings
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val hasLogo = app.state.collectAsStateWithLifecycle().value.me?.club?.hasLogo == true
    if (s == null) { SettingsFrame("Verein", onBack, false, {}, st.error) {}; return }
    var club by rememberSaveable { mutableStateOf(s.clubName) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch { act(snack, {}) { vm.uploadLogo(ctx, uri); app.logoChanged(); "Logo gespeichert." } }
    }
    SettingsFrame("Verein", onBack, club.isNotBlank(), {
        scope.launch { act(snack, vm::loadSettings) { vm.patch(SettingsPatch(usernameLoginUntil = s.usernameLoginUntil, clubName = club.trim())); app.refreshMe(); "Gespeichert." } }
    }) {
        GField("Vereinsname", club, { club = it.take(100) })
        Text("Vereinslogo", style = MaterialTheme.typography.titleMedium)
        Muted("PNG oder SVG, höchstens 1 MB. Es erscheint auf Start und unter «Mehr».")
        app.state.collectAsStateWithLifecycle().value.me?.club?.let { if (it.hasLogo) ClubMark(it, 64.dp) }
        GButton(if (hasLogo) "Logo ersetzen" else "Logo wählen", { picker.launch(arrayOf("image/png", "image/svg+xml")) })
        if (hasLogo) GTextButton("Logo entfernen", { scope.launch { act(snack, {}) { vm.removeLogo(); app.logoChanged(); "Logo entfernt." } } }, danger = true)
    }
}

@Composable
fun AdminProtokollScreen(snack: SnackbarHostState, onBack: () -> Unit, vm: AdminSystemViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.loadPeople(); vm.loadAudit() }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var pick by rememberSaveable { mutableStateOf("") } // area, person, from, to
    val f = st.filter
    Column(Modifier.fillMaxSize()) {
        AppBar("Protokoll", onBack)
        if (st.error) ErrorText("Das Protokoll konnte nicht geladen werden.")
        LazyColumn(Modifier.weight(1f)) {
            item {
                Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                    Muted("Wer hat was geändert. Einträge lassen sich nicht bearbeiten oder löschen.")
                    PickerField("Bereich", AREAS.find { it.first.value == f.area }?.second ?: "Alle Bereiche") { pick = "area" }
                    PickerField("Person", st.people.find { it.id.toString() == f.person }?.name ?: "Alle Personen") { pick = "person" }
                    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                        Box(Modifier.weight(1f)) { PickerField("Von", f.from.ifEmpty { "–" }.let { if (it == "–") it else formatDate(it) }) { pick = "from" } }
                        Box(Modifier.weight(1f)) { PickerField("Bis", f.to.ifEmpty { "–" }.let { if (it == "–") it else formatDate(it) }) { pick = "to" } }
                    }
                    if (f != AdminSystemViewModel.Filter()) GTextButton("Filter zurücksetzen", { scope.launch { vm.filter(AdminSystemViewModel.Filter()) } })
                }
                HorizontalDivider(color = Tok.line)
            }
            if (st.audit?.isEmpty() == true) item { Muted("Keine Einträge.", Modifier.padding(Tok.space4)) }
            items(st.audit.orEmpty(), key = { it.id }) { r ->
                Column(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2)) {
                    Muted("${stamp(r.at)} · ${r.actor} · ${AREAS.find { it.first == r.area }?.second}")
                    Text(r.text)
                }
                HorizontalDivider(color = Tok.line)
            }
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = Tok.space2), Arrangement.SpaceBetween) {
                    if (st.cursor != null) GTextButton("Ältere Einträge laden", { scope.launch { vm.loadAudit(true) } }) else Box {}
                    GTextButton("Als CSV herunterladen", {
                        scope.launch { act(snack, {}) { download(ctx, "protokoll.csv", "text/csv") { GetuApp.api.raw.auditCsv(f.area.ifEmpty { null }, f.person.ifEmpty { null }, f.from.ifEmpty { null }, f.to.ifEmpty { null }) } } }
                    })
                }
            }
        }
    }
    when (pick) {
        "area" -> PickerSheet("Bereich", listOf(Opt("", "Alle Bereiche")) + AREAS.map { Opt(it.first.value, it.second) }, f.area, { pick = ""; scope.launch { vm.filter(f.copy(area = it)) } }, { pick = "" })
        "person" -> PickerSheet("Person", listOf(Opt("", "Alle Personen")) + st.people.map { Opt(it.id.toString(), it.name) }, f.person, { pick = ""; scope.launch { vm.filter(f.copy(person = it)) } }, { pick = "" }, search = true)
        "from" -> GDatePicker(f.from.ifEmpty { today() }, { scope.launch { vm.filter(f.copy(from = it)) } }, { pick = "" })
        "to" -> GDatePicker(f.to.ifEmpty { today() }, { scope.launch { vm.filter(f.copy(to = it)) } }, { pick = "" })
    }
}

private fun today() = ch.getu.app.logic.today()
