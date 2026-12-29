package ch.getu.app

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.app.crypto.CryptoRefused
import ch.getu.app.crypto.DOWNGRADE_TEXT
import ch.getu.app.crypto.Downgrade
import ch.getu.app.crypto.PARAMS_REFUSED_TEXT
import ch.getu.app.crypto.ParamsRefused
import ch.getu.app.crypto.KeyPhase
import ch.getu.app.logic.FeedbackDraft
import ch.getu.app.logic.THANKS
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

class KeyFormViewModel : ViewModel() {
    val state = MutableStateFlow(FormState())

    private fun run(refused: String, block: suspend () -> Unit) {
        if (state.value.busy) return
        state.value = FormState(busy = true)
        viewModelScope.launch {
            runCatching { block() }
                .onSuccess { state.value = FormState() }
                .onFailure { e ->
                    state.value = FormState(error = tooMany(e).ifEmpty {
                        when {
                            e is ParamsRefused -> PARAMS_REFUSED_TEXT
                            e is Downgrade -> DOWNGRADE_TEXT
                            e is CryptoRefused -> refused
                            e is ApiError && e.code == "invalid_credentials" -> "Das Passwort stimmt nicht. Falls du es neu gesetzt hast, nimm das Wiederherstellungsblatt."
                            else -> GENERIC_ERROR
                        }
                    })
                }
        }
    }

    fun password(email: String, password: String) = run("Das Passwort stimmt nicht. Falls du es neu gesetzt hast, nimm das Wiederherstellungsblatt.") { GetuApp.keys.submitPassword(email, password) }
    fun device(context: android.content.Context) = run("Entsperren mit diesem Gerät geht nicht mehr. Nimm dein Passwort.") { GetuApp.keys.unlockDevice(context) }
    fun sheet(text: String) = run("Das Wiederherstellungsblatt stimmt nicht. Prüfe die Zeichen, auch die letzten zwei.") { GetuApp.keys.submitSheet(text) }
}

/** The account key screens: set up with the password, unlock with the password or the recovery sheet, the sheet itself once after setup (crypto spec §4, §7). */
@Composable
fun KeyScreen(app: AppViewModel, vm: KeyFormViewModel = viewModel()) {
    val st by app.state.collectAsStateWithLifecycle()
    val s by vm.state.collectAsStateWithLifecycle()
    val me = st.me ?: return
    var password by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    when (val p = st.keyPhase) {
        is KeyPhase.Sheet -> AuthShell(st.page, bar = "Wiederherstellungsblatt", footer = false) {
            val ctx = LocalContext.current
            Title("Bewahre dieses Blatt sicher auf")
            if (p.replaced) Text("Dein letztes Blatt hast du nicht bestätigt. Darum gilt es nicht mehr, und du bekommst ein neues.")
            Text("Mit diesem Blatt öffnest du deine Daten, wenn du dein Passwort und alle deine Geräte verlierst. Wir haben keine Kopie. Du siehst es nur jetzt.")
            Box(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4)) {
                Text(p.text, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleMedium)
            }
            Muted("Schreib den Code ab, drucke ihn aus oder speichere ihn in einem Passwort-Manager. Teile ihn mit niemandem.")
            GButton("Teilen oder drucken", {
                ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, p.text), null))
            })
            GButton("Ich habe das Blatt gesichert", { GetuApp.keys.sheetSaved() }, primary = true)
        }
        KeyPhase.Setup, KeyPhase.Unlock -> AuthShell(st.page, bar = if (p == KeyPhase.Setup) "Schlüssel einrichten" else "Entsperren", footer = false) {
            if (p == KeyPhase.Setup) {
                Title("Schlüssel einrichten")
                Muted("Dein Konto bekommt einen eigenen Schlüssel für Vereinsdaten. Gib dazu dein Passwort nochmals ein.")
            } else {
                Title("Entsperren")
                Muted("Gib dein Passwort ein, um deine Schlüssel zu entsperren.")
            }
            GField("Passwort", password, { password = it }, password = true, floating = true)
            ErrorText(s.error)
            val ctx = LocalContext.current
            if (p == KeyPhase.Unlock && GetuApp.keys.deviceOffered) GButton("Mit diesem Gerät entsperren", { vm.device(ctx) }, enabled = !s.busy)
            GButton(if (p == KeyPhase.Setup) "Einrichten" else "Mit Passwort entsperren", { vm.password(me.email.orEmpty(), password) }, primary = true, enabled = !s.busy && password.isNotEmpty() && !me.email.isNullOrEmpty())
            if (p == KeyPhase.Unlock) {
                HorizontalDivider(color = Tok.line)
                Muted("Passwort vergessen? Entsperre mit deinem Wiederherstellungsblatt.")
                GField("Wiederherstellungsblatt", code, { code = it }, floating = true)
                GButton("Mit Wiederherstellungsblatt entsperren", { vm.sheet(code) }, enabled = !s.busy && code.isNotBlank())
            }
            HelpLink()
            GTextButton("Abmelden", app::logout, Modifier.fillMaxWidth())
        }
        else -> if (!st.keyNotice) Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(color = Tok.petrol) }
        else AuthShell(st.page, bar = "Schlüssel", footer = false) {
            var feedback by rememberSaveable { mutableStateOf(false) }
            var draft by rememberFeedbackDraft()
            var sent by rememberSaveable { mutableStateOf(false) }
            KeepDraft(draft.text.isNotBlank())
            Title("Kein Schlüssel für deinen Verein")
            Muted("Auf diesem Gerät fehlt der Schlüssel für die Vereinsdaten. Warte, bis ein Admin dich freigeschaltet hat, oder melde dich ab und wieder an.")
            GButton("Nochmals versuchen", app::retryKeys, primary = true)
            GButton("Verein wechseln", app::leaveClub)
            GTextButton("Feedback senden", { sent = false; feedback = true }, Modifier.fillMaxWidth())
            if (sent) Muted(THANKS)
            GTextButton("Abmelden", app::logout, Modifier.fillMaxWidth())
            if (feedback) FeedbackSheet(me, null, null, draft, { draft = it }, { feedback = false; draft = FeedbackDraft(); sent = true }) { feedback = false }
        }
    }
}

/** Over the current screen: the question whether to unlock with this phone, and the unlock a save waits for. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KeyDialogs(app: AppViewModel, vm: KeyFormViewModel = viewModel(key = "unlock-dialog")) {
    val st by app.state.collectAsStateWithLifecycle()
    val keys = GetuApp.keys
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val offer by keys.offerDevice.collectAsStateWithLifecycle()
    if (offer && st.keyPhase == KeyPhase.Ready && st.me?.actingBy == null) AlertDialog(
        keys::declineDevice,
        confirmButton = { GTextButton("Einschalten", { scope.launch { keys.enableDevice(ctx) } }) },
        dismissButton = { GTextButton("Nicht jetzt", keys::declineDevice) },
        title = { Text("Mit diesem Gerät entsperren?") },
        text = { Text("Statt dem Passwort genügt dann dein Fingerabdruck, dein Gesicht oder die Geräte-PIN. Du kannst das unter «Mehr» in den «Optionen» wieder ausschalten.") },
        containerColor = Tok.surfaceRaised,
    )
    val asking = keys.asking.collectAsStateWithLifecycle().value ?: return
    val s by vm.state.collectAsStateWithLifecycle()
    var bySheet by rememberSaveable { mutableStateOf(false) }
    var typed by remember(asking) { mutableStateOf("") }
    LaunchedEffect(asking) { vm.state.value = FormState() }
    LaunchedEffect(asking, st.keyPhase) { if (st.keyPhase == KeyPhase.Ready) asking.complete(true) }
    val email = st.me?.email.orEmpty()
    // A sheet like the other forms: a text field in an `AlertDialog` never comes to rest in the JVM tests.
    ModalBottomSheet({ asking.complete(false) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Title("Schlüssel entsperren")
            Text("Entsperre deinen Schlüssel, dann wird gespeichert. Deine Eingaben bleiben erhalten.")
            if (bySheet) GField("Wiederherstellungsblatt", typed, { typed = it }) else GField("Passwort", typed, { typed = it }, password = true)
            ErrorText(s.error)
            GButton("Entsperren", { if (bySheet) vm.sheet(typed) else vm.password(email, typed) }, primary = true, enabled = !s.busy && typed.isNotBlank())
            GButton("Abbrechen", { asking.complete(false) })
            GTextButton(if (bySheet) "Mit dem Passwort entsperren" else "Mit dem Blatt entsperren", { bySheet = !bySheet; typed = "" })
        }
    }
}

/** Roster or key problem found by the checks of crypto spec §6.3, shown above every screen until the club changes or the app restarts. */
@Composable
fun KeyWarning(text: String) {
    if (text.isEmpty()) return
    Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4), Arrangement.spacedBy(Tok.space1)) {
        Title("Sicherheitshinweis")
        Muted(text)
    }
}
