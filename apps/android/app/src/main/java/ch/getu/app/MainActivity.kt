package ch.getu.app

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import ch.getu.api.models.GetHealth200Response.Env
import ch.getu.app.logic.needsEmailStep
import ch.getu.app.logic.today

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        DeepLink.from(intent.extras)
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
    val envName = ENV_NAME[st.env]
    val view = LocalView.current
    // Page and bars are light, so the status-bar icons stay dark whatever the system theme.
    SideEffect { WindowCompat.getInsetsController((view.context as ComponentActivity).window, view).isAppearanceLightStatusBars = true }
    Column(Modifier.fillMaxSize().background(Tok.surface)) {
        Box(Modifier.fillMaxWidth().background(Tok.surfaceRaised).statusBarsPadding())
        // 20 dp ink bar directly under the status bar, only outside production.
        if (envName != null) Box(Modifier.fillMaxWidth().heightIn(min = 20.dp).background(Tok.ink), Alignment.Center) {
            Text(envName, color = Color.White, style = MaterialTheme.typography.labelSmall.copy(letterSpacing = 0.04.em))
        }
        if (!st.ready) Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(color = Tok.petrol) }
        else Screens(app, st)
    }
}

private fun home(st: AppState) = if (st.needsClub) "club" else if (st.me != null && needsEmailStep(st.me.emailVerified, st.me.usernameLoginUntil?.toString(), GetuApp.readDismissal(), today())) "email" else "main"

@Composable
private fun Screens(app: AppViewModel, st: AppState) {
    val nav = rememberNavController()
    // no animations: tab switches and back are instant, the leaving screen vanishes at once (the default is a 700 ms crossfade, predictive back zooms out)
    NavHost(nav, if (st.me == null) "login" else home(st), enterTransition = { EnterTransition.None }, exitTransition = { exitNow }, popEnterTransition = { EnterTransition.None }, popExitTransition = { exitNow }, predictivePopEnterTransition = { EnterTransition.None }, predictivePopExitTransition = { ExitTransition.None }) {
        composable("login") { LoginScreen(app, onForgot = { nav.navigate("forgot") }) }
        composable("forgot") { ForgotScreen(app, onBack = { nav.popBackStack() }) }
        composable("club") { ClubSelectScreen(app) }
        composable("email") { EmailStepScreen(app, onDone = { nav.navigate("main") { popUpTo("email") { inclusive = true }; launchSingleTop = true } }) }
        composable("main") { Layout(app, onSetEmail = { nav.navigate("email") }) }
    }
    // Login, logout and a 401 anywhere all just change `me`; the route follows.
    // The club selection follows `needsClub` the same way (after login, «Verein wechseln», 409 club_required).
    LaunchedEffect(st.me == null, st.needsClub) {
        val route = nav.currentDestination?.route
        if (st.me == null && route != "login" && route != "forgot") nav.navigate("login") { popUpTo(0) }
        else if (st.needsClub && route != "club") nav.navigate("club") { popUpTo(0) }
        else if (st.me != null && !st.needsClub && (route == "login" || route == "forgot" || route == "club")) nav.navigate(home(st)) { popUpTo(0) }
    }
}
