package ch.getu.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.AcceptPrivacyRequest
import ch.getu.api.models.DeleteAccountRequest
import ch.getu.api.models.Me
import ch.getu.app.crypto.DOWNGRADE_TEXT
import ch.getu.app.crypto.Downgrade
import ch.getu.app.crypto.PARAMS_REFUSED_TEXT
import ch.getu.app.crypto.ParamsRefused
import ch.getu.app.crypto.RecoveryNeeded
import ch.getu.app.crypto.WrongPassword
import ch.getu.app.logic.PASSWORD_MIN
import ch.getu.app.logic.lengthProblem
import ch.getu.app.logic.passwordProblem
import ch.getu.app.logic.passwordRule
import ch.getu.app.logic.weakText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import kotlinx.coroutines.withContext

/** Full text of the agreement, served with the help of the chosen server (ADR 0026 §7). */
const val PRIVACY_PATH = "/hilfe/rechtliches/datenschutzvereinbarung/"

@Composable
private fun Tick(label: String, checked: Boolean, onChange: (Boolean) -> Unit) =
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Checkbox, onValueChange = onChange), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
        Checkbox(checked, null, colors = CheckboxDefaults.colors(checkedColor = Tok.petrol, uncheckedColor = Tok.inkMuted))
        Text(label, Modifier.weight(1f))
    }

/** Bar and scrolling body of the two account screens. */
@Composable
private fun AccountPage(title: String, onBack: (() -> Unit)?, content: @Composable () -> Unit) =
    Column(Modifier.fillMaxSize().imePadding().navigationBarsPadding()) {
        AppBar(title, onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) { content() }
    }

// ---- Datenschutzvereinbarung ----

class PrivacyViewModel : ViewModel() {
    private val api = GetuApp.api
    /** `version` is null until `GET /me/privacy` answered: there is nothing to accept before that. */
    data class State(val version: String? = null, val busy: Boolean = false, val error: String = "")
    val state = MutableStateFlow(State())

    /** `error` stays on screen: after a 409 it says why the tick is gone. */
    fun load(error: String = "") {
        state.value = State(error = error)
        viewModelScope.launch {
            runCatching { api.call { api.privacy.getPrivacyAcceptance() } }
                .onSuccess { r -> state.update { it.copy(version = r.current) } }
                .onFailure { state.update { it.copy(error = GENERIC_ERROR) } }
        }
    }

    fun accept(done: () -> Unit) {
        val version = state.value.version ?: return
        if (state.value.busy) return
        state.update { it.copy(busy = true, error = "") }
        viewModelScope.launch {
            runCatching { api.call { api.privacy.acceptPrivacy(AcceptPrivacyRequest(version)) } }
                .onSuccess { done() }
                .onFailure { e ->
                    if (e is ApiError && e.code == "privacy_version_stale") load("Der Text wurde gerade geändert. Lies ihn nochmals und stimme neu zu.")
                    else state.update { it.copy(busy = false, error = GENERIC_ERROR) }
                }
        }
    }
}

@Composable
fun PrivacyScreen(app: AppViewModel, vm: PrivacyViewModel = viewModel()) {
    val me = app.state.collectAsStateWithLifecycle().value.me ?: return
    val s by vm.state.collectAsStateWithLifecycle()
    var agreed by rememberSaveable(s.version) { mutableStateOf(false) }
    val ctx = LocalContext.current
    LaunchedEffect(Unit) { vm.load() }
    AccountPage("Datenschutz", null) {
        Text("Bevor es weitergeht, brauchen wir deine Zustimmung zur aktuellen Datenschutzvereinbarung. Sie sagt, welche Daten GeTu.club speichert, wer sie sieht und welche Rechte du hast.")
        GTextButton("Ganze Vereinbarung lesen", { GetuApp.openUrl(ctx, GetuApp.api.baseUrl + PRIVACY_PATH) })
        // Only once the version is here: it keys `agreed`, so a tick set before would be cleared when it arrives.
        if (s.version != null) Tick("Ich stimme der Datenschutzvereinbarung zu.", agreed) { agreed = it }
        ErrorText(s.error)
        if (s.version == null && s.error.isNotEmpty()) GButton("Nochmals versuchen", { vm.load() })
        GButton("Einverstanden", { vm.accept(app::privacyAccepted) }, primary = true, enabled = agreed && s.version != null && !s.busy)
        GButton("Abmelden", app::logout)
        if (me.actingBy == null) GTextButton("Konto löschen", { app.openDelete(true) })
    }
}

// ---- Konto löschen ----

class DeleteAccountViewModel : ViewModel() {
    private val api = GetuApp.api
    /** `clubs`: those this account is the only admin of, once the server has named them (ADR 0027 §3). */
    data class State(val busy: Boolean = false, val error: String = "", val clubs: List<ClubRef> = emptyList())
    val state = MutableStateFlow(State())

    fun delete(login: String, password: String, clubs: Set<UUID>, done: () -> Unit) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, error = "") }
        viewModelScope.launch {
            runCatching {
                val key = GetuApp.keys.authKey(login, password)
                api.call { api.keys.deleteAccount(DeleteAccountRequest(key, clubs.toList().ifEmpty { null })) }
            }
                .onSuccess { state.value = State(); done() }
                .onFailure { e ->
                    state.update {
                        if (e is ApiError && e.code == "last_admin") State(clubs = e.clubs)
                        // A club got a second admin meanwhile and cannot be deleted any more: ask again (web `deletionLogic.ts`).
                        else if (e is ApiError && e.code == "validation") State(error = "Bei deinen Vereinen hat sich etwas geändert. Versuche es nochmals.")
                        else it.copy(busy = false, error = tooMany(e).ifEmpty { deleteError(e) })
                    }
                }
        }
    }

    private fun deleteError(e: Throwable) = when {
        e is ParamsRefused -> PARAMS_REFUSED_TEXT
        e is Downgrade -> DOWNGRADE_TEXT
        e !is ApiError -> GENERIC_ERROR
        e.code == "invalid_credentials" -> "Das Passwort stimmt nicht."
        e.code == "password_upgrade_required" -> "Dein Konto hat noch ein altes Passwort. Setz zuerst über «Passwort vergessen?» auf der Anmeldeseite ein neues."
        e.code == "last_platform_admin" -> "Du bist der einzige Plattform-Admin. Bestimme zuerst einen zweiten."
        else -> GENERIC_ERROR
    }
}

@Composable
fun DeleteAccountScreen(app: AppViewModel, me: Me, vm: DeleteAccountViewModel = viewModel(key = "delete-${me.accountId}")) {
    val s by vm.state.collectAsStateWithLifecycle()
    var password by remember { mutableStateOf("") }
    var chosen by rememberSaveable { mutableStateOf(listOf<String>()) }
    val ctx = LocalContext.current
    val close = { vm.state.value = DeleteAccountViewModel.State(); app.openDelete(false) }
    BackHandler { close() }
    AccountPage("Konto löschen", close) {
        Title("Das wird gelöscht")
        Text("Dein Login mit E-Mail-Adresse und Passwort, deine Schlüssel, deine Einstellungen und Benachrichtigungen. Du wirst auf allen Geräten abgemeldet. Deine künftigen Leitungen werden frei.")
        Title("Das bleibt beim Verein")
        Text("Dein Name (ohne Login), Anwesenheiten, vergangene Trainings, Hinweise, Listen, Wettkampfresultate, Abwesenheiten, Einträge im Protokoll und die signierte Mitgliederliste. Der Verein kann deinen Namen selbst entfernen. Der Nachweis deiner Zustimmung zum Datenschutz bleibt 3 Jahre.")
        Text("Das lässt sich nicht rückgängig machen.", style = MaterialTheme.typography.titleMedium)
        if (s.clubs.isNotEmpty()) {
            ErrorText("Du bist der einzige Admin. Wähle unten, was mit dem Verein passieren soll.")
            Text("Entweder du übergibst den Verein: Mach unter «Optionen › Personen und Logins» jemand anderen zum Admin und komm dann wieder. Oder du löschst ihn mit: Er ist sofort gesperrt und wird nach 60 Tagen mit allen Daten gelöscht.")
            if (s.clubs.any { it.id == me.club?.id }) GTextButton("Zu «Optionen › Personen und Logins»", { GetuApp.openUrl(ctx, GetuApp.api.baseUrl + "/admin/personen") })
            s.clubs.forEach { c ->
                val id = c.id.toString()
                Tick("«${c.name}» mitlöschen", id in chosen) { chosen = if (it) chosen + id else chosen - id }
            }
        }
        GField("Passwort", password, { password = it }, password = true)
        ErrorText(s.error)
        GButton(
            "Konto endgültig löschen",
            { vm.delete(me.email ?: me.username.orEmpty(), password, s.clubs.map { it.id }.filter { it.toString() in chosen }.toSet(), app::accountDeleted) },
            enabled = password.isNotEmpty() && !s.busy && s.clubs.all { it.id.toString() in chosen }, danger = true,
        )
    }
}

// ---- Passwort ändern ----

private const val WRONG_OLD = "Das alte Passwort stimmt nicht."

class ChangePasswordViewModel : ViewModel() {
    data class State(val busy: Boolean = false, val error: String = "", val done: Boolean = false)
    val state = MutableStateFlow(State())

    fun change(me: Me, min: Int, old: String, password: String, again: String) {
        if (state.value.busy) return
        val short = if (old.isEmpty()) "Gib dein altes Passwort ein."
            else lengthProblem(password, min).ifEmpty { if (password != again) "Die beiden neuen Passwörter sind nicht gleich." else "" }
        if (short.isNotEmpty()) return state.update { State(error = short) }
        state.value = State(busy = true) // Both passwords are stretched on this device, which takes a moment.
        viewModelScope.launch {
            runCatching {
                // The server never sees the password, so the weak-password rule runs here (ADR 0016 decision 2).
                val weak = withContext(Dispatchers.Default) { passwordProblem(password, listOf(me.email?.substringBefore('@').orEmpty(), me.name), min) }
                if (weak == null) GetuApp.keys.changePassword(me.email ?: me.username.orEmpty(), me.accountId.toString(), old, password)
                weak
            }
                .onSuccess { weak -> state.value = if (weak == null) State(done = true) else State(error = weakText(weak)) }
                .onFailure { e -> state.value = State(error = tooMany(e).ifEmpty { changeError(e) }) }
        }
    }

    /** The texts of `failure` in `apps/web/src/changePassword.tsx`. */
    private fun changeError(e: Throwable) = when {
        e is ParamsRefused -> "Abgebrochen: Der Server verlangt zu schwache Einstellungen für dein Passwort. Gib es hier nicht ein und melde dich bei uns."
        e is Downgrade -> DOWNGRADE_TEXT
        e is WrongPassword -> WRONG_OLD
        e is RecoveryNeeded -> "Dein Schlüssel ist noch gesperrt. Öffne ihn zuerst mit deinem Wiederherstellungsblatt und ändere dann das Passwort."
        e !is ApiError -> GENERIC_ERROR
        e.code == "invalid_credentials" -> WRONG_OLD
        // The answer can get lost after the server has saved.
        e.code == "network" -> "Die Verbindung ist abgebrochen, vielleicht gilt das neue Passwort schon."
        else -> GENERIC_ERROR
    }
}

@Composable
fun ChangePasswordScreen(app: AppViewModel, me: Me, vm: ChangePasswordViewModel = viewModel()) {
    val s by vm.state.collectAsStateWithLifecycle()
    var old by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    val min = app.state.collectAsStateWithLifecycle().value.page?.passwordMinLength ?: PASSWORD_MIN
    // The ViewModel outlives the screen: a new visit starts empty, a rotation keeps the result.
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { if (!opened) { opened = true; if (!vm.state.value.busy) vm.state.value = ChangePasswordViewModel.State() } }
    val close = { if (!vm.state.value.busy) app.openPassword(false) }
    BackHandler { close() }
    AccountPage("Passwort ändern", close) {
        if (s.done) {
            Title("Passwort geändert")
            Text("Ab jetzt meldest du dich mit dem neuen Passwort an. Auf deinen anderen Geräten wurdest du abgemeldet. Dein Wiederherstellungsblatt bleibt gültig.")
            GButton("Weiter", close, primary = true)
        } else {
            GField("Altes Passwort", old, { old = it }, password = true)
            GField("Neues Passwort", password, { password = it }, password = true, contentType = ContentType.NewPassword, caption = passwordRule(min))
            GField("Neues Passwort wiederholen", again, { again = it }, password = true, contentType = ContentType.NewPassword)
            ErrorText(s.error)
            GButton(if (s.busy) "Einen Moment …" else "Passwort ändern", { vm.change(me, min, old, password, again) }, primary = true, enabled = !s.busy)
            GButton("Abbrechen", close, enabled = !s.busy)
        }
    }
}

