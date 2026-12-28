package ch.getu.app

import androidx.compose.runtime.getValue
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import ch.getu.app.logic.Env
import ch.getu.app.logic.needsEmailStep
import ch.getu.app.logic.today

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // A recreated activity (rotation) or one reopened from the recents list still holds the tapped notification's extras: they were already followed.
        if (savedInstanceState == null && intent.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) DeepLink.from(intent.extras)
        setContent { GetuTheme { Root() } }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        DeepLink.from(intent.extras)
    }
}

private val ENV_NAME = mapOf(Env.dev to "Entwicklung", Env.test to "Testumgebung")

@Composable
private fun Root(app: AppViewModel = viewModel()) {
    val st by app.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) { app.resume(); onPauseOrDispose {} }
    val envName = ENV_NAME[st.env]
    val view = LocalView.current
    val me = st.me
    val acting = me != null && (me.actingBy != null || me.actingRole != null)
    // Page and bars are light, so the status-bar icons stay dark whatever the system theme; only the acting bar (ADR 0025) is dark.
    SideEffect { WindowCompat.getInsetsController((view.context as ComponentActivity).window, view).isAppearanceLightStatusBars = !acting }
    Column(Modifier.fillMaxSize().background(Tok.surface)) {
        Box(Modifier.fillMaxWidth().background(if (acting) Tok.petrol else Tok.surfaceRaised).statusBarsPadding())
        // A 20 dp ink bar under the status bar, only in builds outside production, so test builds are easy to tell apart.
        if (envName != null) Box(Modifier.fillMaxWidth().heightIn(min = 20.dp).background(Tok.ink), Alignment.Center) {
            Text(envName, color = Color.White, style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.04.em))
        }
        if (me != null && acting) ActingBar(me, !st.changingView, { app.openView(true) }, { askingFirst(app::endView) })
        if (me != null) st.ended?.let { EndedNotice(it, me.name, app::dismissEnded) }
        val outdated by GetuApp.api.outdated.collectAsStateWithLifecycle()
        if (outdated) UpdateNotice()
        KeyWarning(GetuApp.keys.warning.collectAsStateWithLifecycle().value)
        if (!st.ready) Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(color = Tok.petrol) }
        else if (st.offline && me == null) OfflineScreen(app::reconnect)
        else Box(Modifier.weight(1f)) { when {
            st.deleting && me != null && me.actingBy == null -> DeleteAccountScreen(app, me)
            st.changingPassword && me != null && me.actingBy == null -> ChangePasswordScreen(app, me)
            else -> Screens(app, st)
        } }
    }
    // The sheet stays until the switch is done; it only makes way for the question about unsaved attendance.
    if (me != null) KeyDialogs(app)
    if (me != null && st.losing != null) AlertDialog(
        { app.loseGrades(false) },
        confirmButton = { GTextButton("Verwerfen", { app.loseGrades(true) }, danger = true) },
        dismissButton = { GTextButton("Abbrechen", { app.loseGrades(false) }) },
        title = { Text("Eine Note ist nicht gespeichert") },
        text = { Text("Wenn du weitermachst, geht sie verloren.") },
        containerColor = Tok.surfaceRaised,
    )
    if (me != null && st.pickView) ViewSheet(me, st.changingView, { call -> if (AttendanceGuard.dirty) app.openView(false); askingFirst { app.switchView(call) } }, { app.openView(false) })
}

/** Start without a server answer: the session may well be good, so no login form. */
@Composable
private fun OfflineScreen(onRetry: () -> Unit) = Column(Modifier.fillMaxWidth().padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
    Title("Keine Verbindung")
    Muted("GeTu.club ist gerade nicht erreichbar. Prüfe deine Internetverbindung.")
    GButton("Nochmals versuchen", onRetry, primary = true)
}

/** The server refused this build (426 `client_outdated`): a banner above the screen that cannot be dismissed, so unsaved input stays visible; it links to the store listing. */
@Composable
private fun UpdateNotice() {
    val uri = LocalUriHandler.current
    Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
        Title("Bitte aktualisiere die App.")
        Muted("Diese Version von GeTu.club ist zu alt und wird nicht mehr unterstützt. Im Play Store findest du die neue Version.")
        GButton("Zum Play Store", { uri.openUri("https://play.google.com/store/apps/details?id=${BuildConfig.APPLICATION_ID.removeSuffix(".staging")}") }, primary = true)
    }
}

private fun home(st: AppState) = if (st.me != null && st.privacy) "privacy" else if (st.keysBlock) "keys" else if (st.needsClub) "club" else if (st.keyNotice) "keys" else if (st.me != null && st.me.actingBy == null && needsEmailStep(st.me.emailVerified, st.me.usernameLoginUntil?.toString(), GetuApp.readDismissal(), today())) "email" else "main"

@Composable
private fun Screens(app: AppViewModel, st: AppState) {
    val nav = rememberNavController()
    // No animations: tab switches and back are instant, the leaving screen vanishes at once (the default is a 700 ms crossfade, predictive back zooms out).
    NavHost(nav, if (st.me == null) "login" else home(st), enterTransition = { EnterTransition.None }, exitTransition = { exitNow }, popEnterTransition = { EnterTransition.None }, popExitTransition = { exitNow }, predictivePopEnterTransition = { EnterTransition.None }, predictivePopExitTransition = { ExitTransition.None }) {
        composable("login") { LoginScreen(app, onForgot = { nav.navigate("forgot") }) }
        composable("forgot") { ForgotScreen(app, onBack = { nav.popBackStack() }) }
        composable("keys") { KeyScreen(app) }
        composable("privacy") { PrivacyScreen(app) }
        composable("club") { ClubSelectScreen(app) }
        composable("email") { EmailStepScreen(app, onDone = { nav.navigate("main") { popUpTo("email") { inclusive = true }; launchSingleTop = true } }) }
        composable("main") { Layout(app, onSetEmail = { nav.navigate("email") }) }
    }
    // Login, logout and a 401 anywhere all just change `me`; the route follows.
    // The club selection follows `needsClub` the same way (after login, «Verein wechseln», 409 club_required).
    LaunchedEffect(st.me == null, st.privacy, st.needsClub, st.keysBlock, st.keyNotice) {
        val route = nav.currentDestination?.route
        if (st.me == null && route != "login" && route != "forgot") nav.navigate("login") { popUpTo(0) }
        else if (st.me != null && st.privacy) { if (route != "privacy") nav.navigate("privacy") { popUpTo(0) } }
        else if (st.me != null && st.keysBlock && route != "keys") nav.navigate("keys") { popUpTo(0) }
        else if (st.needsClub && !st.keysBlock && route != "club") nav.navigate("club") { popUpTo(0) }
        else if (st.keyNotice && !st.needsClub && !st.keysBlock && route != "keys") nav.navigate("keys") { popUpTo(0) }
        else if (st.me != null && !st.needsClub && !st.keysBlock && !st.keyNotice && (route == "login" || route == "forgot" || route == "club" || route == "keys" || route == "privacy")) nav.navigate(home(st)) { popUpTo(0) }
    }
}
