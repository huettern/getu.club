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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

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
        if (me.actingBy == null) GTextButton("Konto löschen", { app.openDelete(true) }, danger = true)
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
            Text("Entweder du übergibst den Verein: Mach unter «Admin › Personen» jemand anderen zum Admin und komm dann wieder. Oder du löschst ihn mit: Er ist sofort gesperrt und wird nach 60 Tagen mit allen Daten gelöscht.")
            if (s.clubs.any { it.id == me.club?.id }) GTextButton("Zu Admin › Personen", { GetuApp.openUrl(ctx, GetuApp.api.baseUrl + "/admin/personen") })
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
