package ch.getu.app

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import ch.getu.api.models.Me
import ch.getu.app.logic.bannerText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.RequestEmailVerificationRequest
import ch.getu.app.logic.Dismissal
import ch.getu.app.logic.deadlineOpen
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.resendLabel
import ch.getu.app.logic.today
import ch.getu.app.logic.waitText
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Error text for `POST /me/email` (`mailError` in `apps/web/src/email.tsx`). */
fun mailError(e: Throwable): String = when {
    e !is ApiError -> GENERIC_ERROR
    e.code == "email_taken" -> "Diese E-Mail-Adresse gehört schon jemand anderem."
    e.status == 429 -> waitText(e.retryAfter)
    e.code == "validation" -> "Das sieht nicht wie eine E-Mail-Adresse aus."
    else -> GENERIC_ERROR
}

data class EmailState(val sentTo: String = "", val sentAt: Long = 0, val busy: Boolean = false, val error: String = "")

class EmailStepViewModel : ViewModel() {
    private val api = GetuApp.api
    val state = MutableStateFlow(EmailState())

    fun send(to: String, onSent: () -> Unit) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, error = "") }
        viewModelScope.launch {
            runCatching { api.call { api.auth.requestEmailVerification(RequestEmailVerificationRequest(to)) } }
                .onSuccess { state.value = EmailState(sentTo = to, sentAt = System.currentTimeMillis()); onSent() }
                .onFailure { e -> state.update { it.copy(busy = false, error = mailError(e)) } }
        }
    }

    fun changeAddress() = state.update { it.copy(sentAt = 0, error = "") }
}

/** "E-Mail hinterlegen": top-level page for a logged-in person without a verified address. */
@Composable
fun EmailStepScreen(app: AppViewModel, onDone: () -> Unit, vm: EmailStepViewModel = viewModel()) {
    val st by app.state.collectAsStateWithLifecycle()
    val me = st.me
    val s by vm.state.collectAsStateWithLifecycle()
    val left = rememberLeft(s.sentAt)
    var email by rememberSaveable(me?.email) { mutableStateOf(me?.email ?: "") }
    LaunchedEffect(me?.emailVerified) { if (me?.emailVerified == true) onDone() }
    if (me == null) return
    val until = me.usernameLoginUntil?.toString()
    val open = deadlineOpen(until, today())
    val go = { v: Dismissal -> GetuApp.writeDismissal(v); onDone() }
    val contact: @Composable () -> Unit = { Muted("Kein Zugriff auf die Adresse? Der Admin deines Vereins kann sie unter «Personen und Logins» korrigieren.") }
    AuthShell(st.page, bar = "E-Mail hinterlegen", footer = false) {
        if (s.sentAt > 0) {
            Title("Bestätige deine Adresse")
            Text("Wir haben einen Link an ${s.sentTo} geschickt. Sobald du ihn öffnest, meldest du dich mit dieser Adresse an.")
            Muted("Du kannst GeTu bis dahin normal benutzen.")
            ErrorText(s.error)
            GButton(resendLabel(left), { vm.send(s.sentTo) { app.refreshMe() } }, enabled = left == 0 && !s.busy)
            GButton("Adresse ändern", vm::changeAddress)
            GButton("Weiter zu GeTu", { go(Dismissal.sent) }, primary = true)
            contact()
        } else {
            Title("${hoi(me.name)}, neu meldest du dich mit E-Mail an")
            Text("Mit der E-Mail-Adresse kannst du dein Passwort künftig selbst zurücksetzen. Beim Bestätigen setzt du ein neues Passwort. Leg dein Wiederherstellungsblatt bereit, falls du schon eines hast.")
            GField("E-Mail", email, { email = it }, email = true, caption = if (!me.email.isNullOrEmpty()) "Vom Admin vorgeschlagen; du kannst sie ändern." else "")
            ErrorText(s.error)
            GButton("Bestätigungslink senden", { vm.send(email.trim()) { app.refreshMe() } }, primary = true, enabled = !s.busy && email.isNotBlank())
            if (open) GTextButton("Später, weiter zu GeTu", { go(Dismissal.later) }, Modifier.fillMaxWidth())
            if (open) Muted("«Später» gibt es nur bis ${formatDate(until!!)}. Danach erscheint diese Seite nach jeder Anmeldung, bis die Adresse bestätigt ist.")
            contact()
        }
    }
}

/** Shown on every logged-in screen while the address is unverified (`EmailBanner` in `apps/web/src/email.tsx`). */
@Composable
fun EmailBanner(me: Me, snack: SnackbarHostState, onSetEmail: () -> Unit, app: AppViewModel) {
    val scope = rememberCoroutineScope()
    val api = GetuApp.api
    Column(Modifier.fillMaxWidth().padding(Tok.space4).border(1.5.dp, Tok.ink, MaterialTheme.shapes.large).padding(Tok.space4), Arrangement.spacedBy(12.dp)) {
        Text(buildAnnotatedString { withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("E-Mail noch nicht bestätigt.") }; append(" " + bannerText(me.usernameLoginUntil?.toString(), today())) }, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
        val to = me.email
        GButton(if (to.isNullOrEmpty()) "E-Mail hinterlegen" else "Link erneut senden", {
            if (to.isNullOrEmpty()) onSetEmail()
            else scope.launch {
                runCatching { api.call { api.auth.requestEmailVerification(RequestEmailVerificationRequest(to)) } }
                    .onSuccess { snack.showSnackbar("Link an $to gesendet."); app.refreshMe() }
                    .onFailure { snack.showSnackbar(mailError(it)) }
            }
        })
    }
}
