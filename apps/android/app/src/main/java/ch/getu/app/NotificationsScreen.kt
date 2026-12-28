package ch.getu.app

import android.content.Intent
import android.provider.Settings
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import ch.getu.api.models.Preferences
import kotlinx.coroutines.launch

private val EVERY = listOf(1 to "Täglich", 2 to "Alle 2 Tage", 7 to "Wöchentlich")

/** The Benachrichtigungen (notifications) screen of `apps/web/src/Benachrichtigungen.tsx` under Mehr (more), plus the permission prompt and the token registration (only this app receives the push). */
@Composable
fun NotificationsScreen(snack: SnackbarHostState, manager: Boolean, onBack: () -> Unit, actingAs: String? = null) {
    val api = GetuApp.api
    val ctx = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var p by remember { mutableStateOf<Preferences?>(null) }
    var failed by rememberSaveable { mutableStateOf(false) }
    var error by rememberSaveable { mutableStateOf("") }
    var pickHour by rememberSaveable { mutableStateOf(false) }
    var pickOpenHour by rememberSaveable { mutableStateOf(false) }
    // The settings belong to the other person's account: nothing to load or change while acting as them (ADR 0025).
    if (actingAs != null) return Column(Modifier.fillMaxSize()) {
        AppBar("Benachrichtigungen", onBack)
        Column(Modifier.fillMaxWidth().padding(Tok.space4).background(Tok.surfaceRaised, MaterialTheme.shapes.large).padding(Tok.space4), Arrangement.spacedBy(Tok.space1)) {
            Text("Nur ${actingAs.substringBefore(' ')} kann das ändern", style = MaterialTheme.typography.titleMedium)
            Text("Benachrichtigungen, Passwort, E-Mail und Schlüssel gehören zum Konto von ${actingAs.substringBefore(' ')}.", style = MaterialTheme.typography.bodyLarge)
        }
    }
    var granted by remember { mutableStateOf(Push.granted(ctx)) }
    // The person may come back from the system settings with the permission given.
    LifecycleResumeEffect(Unit) {
        val now = Push.granted(ctx)
        if (now && !granted) scope.launch { Push.register(ctx) }
        granted = now
        onPauseOrDispose {}
    }
    var attempt by remember { mutableStateOf(0) }
    LaunchedEffect(attempt) {
        failed = false
        try { api.call { api.attendance.getMyPreferences() }.also { p = it } } catch (e: ApiError) { failed = true }
    }
    // Android 13 and later asks when the setting is turned on; a «no» leaves the setting saved and says what is missing.
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        granted = ok
        if (!ok) scope.launch { snack.showSnackbar("Ohne Erlaubnis zeigt dein Telefon keine Benachrichtigungen an.") }
        else scope.launch { Push.register(ctx) }
    }

    // Every change saves at once, like the other admin screens (see `AdminKit.kt`); a failed save puts the old value back and says why.
    fun commit(next: Preferences) {
        val before = p
        p = next; error = ""
        scope.launch {
            var saved = false
            try {
                api.call { api.attendance.setMyPreferences(next) }
                saved = true
                if (next.notifyAttendance || next.notifyOpenSlots == true) Push.register(ctx)
                snack.showSnackbar("Gespeichert.")
            } catch (e: ApiError) { error = errText(e); if (!saved && p == next) p = before }
        }
    }

    Column(Modifier.fillMaxSize()) {
        AppBar("Benachrichtigungen", onBack)
        val cur = p
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            if (failed) { ErrorText("Die Einstellungen konnten nicht geladen werden."); GButton("Nochmals versuchen", { attempt++ }) }
            else if (cur == null) Muted("Lädt …")
            else {
                if (!granted && Push.wanted(cur, manager)) {
                    ErrorText("Benachrichtigungen sind am Telefon ausgeschaltet.")
                    GButton("Einstellungen öffnen", { ctx.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) })
                }
                SwitchRow("Wenn eine Gruppe keine Leitung hat", cur.notifyOpenSlots == true, {
                    commit(cur.copy(notifyOpenSlots = it))
                    if (it && Build.VERSION.SDK_INT >= 33 && !Push.granted(ctx)) ask.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                })
                if (cur.notifyOpenSlots == true) PickerField("Uhrzeit am Tag des Trainings", "%02d:00".format(cur.notifyOpenHour ?: 0)) { pickOpenHour = true }
                if (manager) {
                    SwitchRow("Erinnerung an offene Anwesenheiten", cur.notifyAttendance, {
                        commit(cur.copy(notifyAttendance = it))
                        if (it && Build.VERSION.SDK_INT >= 33 && !Push.granted(ctx)) ask.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                    })
                    if (cur.notifyAttendance) {
                        PickerField("Uhrzeit", "%02d:00".format(cur.notifyHour)) { pickHour = true }
                        Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                            Muted("Häufigkeit")
                            GSegmented(EVERY.map { it.second }, EVERY.indexOfFirst { it.first == cur.notifyEvery }.coerceAtLeast(0), { commit(cur.copy(notifyEvery = EVERY[it].first)) })
                        }
                    }
                }
                Muted("Die Benachrichtigungen kommen in dieser App. Die Einstellung gilt auch für die Webseite.")
                ErrorText(error)
                if (pickOpenHour) PickerSheet("Uhrzeit", (0..23).map { Opt(it.toString(), "%02d:00".format(it)) }, (cur.notifyOpenHour ?: 0).toString(), { commit(cur.copy(notifyOpenHour = it.toInt())); pickOpenHour = false }, { pickOpenHour = false }, search = false)
                if (pickHour) PickerSheet("Uhrzeit", (0..23).map { Opt(it.toString(), "%02d:00".format(it)) }, cur.notifyHour.toString(), { commit(cur.copy(notifyHour = it.toInt())); pickHour = false }, { pickHour = false }, search = false)
            }
        }
    }
}
