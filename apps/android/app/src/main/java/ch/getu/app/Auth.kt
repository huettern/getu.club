package ch.getu.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.remember
import androidx.core.net.toUri
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Alignment
import androidx.compose.ui.autofill.ContentType
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.Me
import ch.getu.api.models.RequestPasswordResetRequest
import ch.getu.app.crypto.DOWNGRADE_TEXT
import ch.getu.app.crypto.Downgrade
import ch.getu.app.crypto.PARAMS_REFUSED_TEXT
import ch.getu.app.crypto.ParamsRefused
import ch.getu.app.logic.lockMinutes
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The 429 texts of `tooMany` in `apps/web/src/auth.tsx`; empty when `e` is not a rate limit. */
fun tooMany(e: Throwable): String = when {
    e !is ApiError -> ""
    e.code == "login_locked" -> "Zu viele Fehlversuche. Versuche es in ${lockMinutes(e.retryAfter ?: 0)} Minuten wieder."
    e.code == "rate_limited" -> "Zu viele Anfragen. Versuche es in ${lockMinutes(e.retryAfter ?: 0)} Minuten wieder."
    else -> ""
}

const val GENERIC_ERROR = "Das hat nicht geklappt. Versuche es nochmals."

// ---- Login ----

data class FormState(val busy: Boolean = false, val error: String = "")

class LoginViewModel : ViewModel() {
    private val api = GetuApp.api
    val state = MutableStateFlow(FormState())

    fun submit(login: String, password: String, onMe: (Me) -> Unit) {
        if (state.value.busy) return
        state.value = FormState(busy = true)
        viewModelScope.launch {
            // The key login only (ADR 0020): null means the server has no `prelogin`, and the password is never sent.
            runCatching { GetuApp.keys.login(login.trim(), password) ?: error("prelogin missing") }
                .onSuccess { state.value = FormState(); onMe(it) }
                .onFailure { e ->
                    state.value = FormState(error = tooMany(e).ifEmpty {
                        if (e is ParamsRefused) PARAMS_REFUSED_TEXT
                        else if (e is Downgrade) DOWNGRADE_TEXT
                        else if (e is ApiError && e.code == "invalid_credentials")
                            "Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht." + if (GetuApp.keys.newFlow) " Falls dein Konto noch das alte Passwort hat, haben wir dir einen Link zum Setzen eines neuen Passworts per E-Mail geschickt." else ""
                        else "Anmelden hat nicht geklappt. Versuche es nochmals."
                    })
                }
        }
    }
}

@Composable
fun LoginScreen(app: AppViewModel, onForgot: () -> Unit, vm: LoginViewModel = viewModel()) {
    val st = app.state.collectAsStateWithLifecycle().value
    val page = st.page
    val s by vm.state.collectAsStateWithLifecycle()
    var login by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    val ctx = LocalContext.current
    AuthShell(page) {
        if (st.deleted) Column {
            Text("Dein Konto ist gelöscht")
            Muted("Wir haben dir zur Bestätigung eine E-Mail geschickt.")
        }
        Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
            Title("Anmelden")
            Muted("Mit deinem GeTu.club-Konto. Deinen Verein wählst du danach.")
        }
        if (st.expired) ErrorText("Deine Sitzung ist abgelaufen. Melde dich nochmals an.")
        GField(
            "E-Mail", login, { login = it }, email = true, floating = true, contentType = ContentType.Username + ContentType.EmailAddress,
        )
        GField("Passwort", password, { password = it }, password = true, floating = true)
        ErrorText(s.error)
        GButton("Anmelden", { vm.submit(login, password) { app.setMe(it) } }, primary = true, enabled = !s.busy && login.isNotBlank() && password.isNotEmpty(), pill = true)
        if (page?.passwordResetEnabled == true) GTextButton("Passwort vergessen?", onForgot, Modifier.fillMaxWidth())
        HelpLink()
        HorizontalDivider(color = Tok.line)
        Muted("Noch kein Login? Du erhältst eine Einladung per E-Mail und setzt dein Passwort selbst.")
        // Registration is web only (ADR 0026 §8).
        if (page?.registrationEnabled == true) GTextButton("Neuer Verein? Im Browser registrieren", { GetuApp.openUrl(ctx, GetuApp.api.baseUrl + "/registrieren") }, Modifier.fillMaxWidth())
        if (GetuApp.prodUrl.isNotEmpty()) {
            SwitchRow("Produktiv-Server (getu.club)", GetuApp.prodServer, { GetuApp.useProd(ctx, it) })
            Muted("Verbunden mit ${GetuApp.api.baseUrl.toUri().host.orEmpty()}")
        }
    }
}

/** The public help pages live under the server's base URL. */
@Composable
fun HelpLink() {
    val ctx = LocalContext.current
    GTextButton("Hilfe", { GetuApp.openUrl(ctx, GetuApp.api.baseUrl + "/hilfe/") }, Modifier.fillMaxWidth())
}

// ---- Passwort vergessen ----

data class ForgotState(val sentTo: String = "", val sentAt: Long = 0, val busy: Boolean = false, val error: String = "")

class ForgotViewModel : ViewModel() {
    private val api = GetuApp.api
    val state = MutableStateFlow(ForgotState())

    fun send(to: String) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, error = "") }
        viewModelScope.launch {
            runCatching { api.call { api.auth.requestPasswordReset(RequestPasswordResetRequest(to)) } }
                .onSuccess { state.value = ForgotState(sentTo = to, sentAt = System.currentTimeMillis()) }
                .onFailure { e -> state.update { it.copy(busy = false, error = tooMany(e).ifEmpty { GENERIC_ERROR }) } }
        }
    }
}

/** Ticking clock (1 s) for the resend countdown; restarts when `since` changes. */
@Composable
fun rememberLeft(since: Long): Int {
    var now by rememberSaveable { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(since) { while (true) { now = System.currentTimeMillis(); delay(1000) } }
    return ch.getu.app.logic.resendLeft(since, now)
}

@Composable
fun ForgotScreen(app: AppViewModel, onBack: () -> Unit, vm: ForgotViewModel = viewModel()) {
    val page = app.state.collectAsStateWithLifecycle().value.page
    val s by vm.state.collectAsStateWithLifecycle()
    var email by rememberSaveable { mutableStateOf("") }
    val left = rememberLeft(s.sentAt)
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(s.sentAt) { if (s.sentAt > 0) snack.showSnackbar("Link gesendet") }
    Box(Modifier.fillMaxSize()) {
    AuthShell(page, bar = "Passwort vergessen", onBack = onBack, footer = false) {
        if (s.sentAt > 0) {
            Title("Schau in dein Postfach")
            Text("Falls zu ${s.sentTo} ein Login besteht, ist ein Link unterwegs.")
            Muted("Nichts angekommen? Spam-Ordner prüfen und Schreibweise der Adresse kontrollieren. Ein neuer Link macht den vorherigen ungültig.")
            ErrorText(s.error)
            GButton(ch.getu.app.logic.resendLabel(left), { vm.send(s.sentTo) }, enabled = left == 0 && !s.busy)
            GButton("Zurück zur Anmeldung", onBack)
        } else {
            Muted("Gib die E-Mail-Adresse deines Logins ein. Du erhältst einen Link, mit dem du ein neues Passwort setzt. Er funktioniert nur einmal.")
            GField("E-Mail", email, { email = it }, email = true)
            ErrorText(s.error)
            GButton("Link senden", { vm.send(email.trim()) }, primary = true, enabled = !s.busy && email.isNotBlank())
        }
    }
    GSnackbarHost(snack, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().imePadding().padding(bottom = Tok.space2))
    }
}
