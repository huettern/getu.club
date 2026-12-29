package ch.getu.app

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.setValue
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.ui.unit.Density
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.navArgument
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import ch.getu.app.logic.Feature
import ch.getu.app.logic.Role
import ch.getu.app.logic.isOn
import androidx.compose.runtime.rememberCoroutineScope
import androidx.navigation.NavBackStackEntry
import ch.getu.api.models.FeedbackPage
import ch.getu.api.models.Me
import ch.getu.api.models.Membership
import ch.getu.app.logic.FeedbackDraft
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.text.TextAutoSize
import android.os.Build
import ch.getu.app.logic.THANKS
import ch.getu.app.logic.capturePage
import kotlinx.coroutines.launch
import java.util.UUID

private class Tab(val route: String, val label: String, val icon: ImageVector, val feature: String? = null)

private val TABS = listOf(
    Tab("start", "Start", Icons.home),
    Tab("anwesend", "Anwesenheit", Icons.att, Feature.attendance),
    Tab("plan", "Plan", Icons.plan, Feature.trainingsplan),
    Tab("leitung", "Leitung", Icons.board, Feature.trainingsplan),
)
private val MORE_ROUTES = listOf("benachrichtigungen", "elemente", "elemente/{id}", "uebungen", "uebungen/{id}", "uebungen/{id}/drucken", "meine", "wettkaempfe", "wettkampf/{id}?tab={tab}", "turnerin/{id}", "optionen")

private val TITLES = mapOf(
    "start" to "Start", "plan" to "Trainingsplan", "anwesend" to "Anwesenheit", "leitung" to "Leiterplanung", "elemente" to "Elemente", "elemente/{id}" to "Element",
    "uebungen" to "Übungen und Listen", "uebungen/{id}" to "Übung", "uebungen/{id}/drucken" to "Drucken", "meine" to "Meine Einsätze", "benachrichtigungen" to "Benachrichtigungen",
    "wettkaempfe" to "Wettkämpfe", "wettkampf/{id}?tab={tab}" to "Wettkampf", "turnerin/{id}" to "Turner:in", "optionen" to "Optionen",
)

/** The screen under the sheet as an app path, e.g. `/uebungen/<uuid>`; the title comes from the route, not from the screen. */
@Suppress("DEPRECATION")
private fun capturePage(e: NavBackStackEntry?): FeedbackPage? {
    val route = e?.destination?.route ?: return null
    return capturePage("/" + route.replace(Regex("\\{(\\w+)\\}")) { e.arguments?.get(it.groupValues[1])?.toString().orEmpty() }, "", TITLES[route])
}

/** Everything below holds data of one identity: a switch of person or role (ADR 0025) rebuilds it all, on Start. */
@Composable
fun Layout(app: AppViewModel, onSetEmail: () -> Unit) {
    val me = app.state.collectAsStateWithLifecycle().value.me ?: return
    key(me.id, me.actingRole) { Shell(app, onSetEmail) }
}

/** Logged-in shell: bottom bar Start, Anwesenheit, Trainingsplan, Leiterplanung, Mehr (bottom sheet). Mirrors the bottom bar of `apps/web/src/phone.tsx`. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Shell(app: AppViewModel, onSetEmail: () -> Unit) {
    val st = app.state.collectAsStateWithLifecycle().value
    val me = st.me ?: return
    var clubs by remember { mutableStateOf(emptyList<Membership>()) }
    LaunchedEffect(me.club?.id) { runCatching { GetuApp.api.call { GetuApp.api.clubs.listMyClubs() } }.onSuccess { clubs = it } }
    val nav = rememberNavController()
    val route = nav.currentBackStackEntryAsState().value?.destination?.route
    var more by rememberSaveable { mutableStateOf(false) }
    val on = { f: String -> isOn(me.club?.features.orEmpty(), f) }
    // 403 feature_off from a stale screen: say so instead of the screen's own error, until the next navigation.
    var off by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { GetuApp.api.featureOff.collect { off = true; app.refreshMe() } }
    LaunchedEffect(route) { off = false }
    val manager = me.roles.any { it == Role.head_coach || it == Role.club_admin }
    // A link with arguments (task, notification) must not restore the tab's old state, or it would ignore them.
    val goNow = { to: String -> more = false; nav.navigate(to) { launchSingleTop = true; popUpTo(nav.graph.findStartDestination().id) { saveState = true }; restoreState = '?' !in to } }
    // Unsaved attendance edits: the attendance screen asks first, then runs the navigation.
    val go = { to: String -> askingFirst { goNow(to) } }
    val ctx = androidx.compose.ui.platform.LocalContext.current.applicationContext
    val link by DeepLink.pending.collectAsStateWithLifecycle()
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(link, on(Feature.attendance)) {
        val to = link ?: return@LaunchedEffect
        val other = DeepLink.clubId?.takeIf { it != me.club?.id?.toString() }
        if (other == null) { if (on(Feature.attendance) || to == "leitung") go(to) }
        else {
            val name = runCatching { GetuApp.api.call { GetuApp.api.clubs.listMyClubs() } }.getOrNull()?.firstOrNull { it.club.id.toString() == other }?.club?.name
            app.toast("Diese Benachrichtigung ist von ${name?.let { "«$it»" } ?: "einem anderen Verein"}. Wechsle unter «Mehr» den Verein.")
        }
        DeepLink.pending.value = null // Last: this restarts the effect.
    }
    // While acting as a person the phone stays subscribed to one's own notifications; «Beenden» rebuilds this and registers again.
    val scope = rememberCoroutineScope()
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) scope.launch { Push.register(ctx) } }
    LaunchedEffect(Unit) {
        if (me.actingBy != null || !on(Feature.trainingsplan)) return@LaunchedEffect
        Push.register(ctx)
        // A setting can be on without anyone having switched it (the default), so the permission is asked for once here too.
        if (Build.VERSION.SDK_INT >= 33 && Push.available(ctx) && !Push.granted(ctx) && !GetuApp.prefs.getBoolean(Push.ASKED, false)) {
            val p = runCatching { GetuApp.api.call { GetuApp.api.attendance.getMyPreferences() } }.getOrNull() ?: return@LaunchedEffect
            if (Push.wanted(p, manager)) { GetuApp.prefs.edit().putBoolean(Push.ASKED, true).apply(); ask.launch(android.Manifest.permission.POST_NOTIFICATIONS) }
        }
    }
    LaunchedEffect(st.toast) { st.toast?.let { snack.showSnackbar(it); app.toastShown() } }
    var feedback by rememberSaveable { mutableStateOf(false) }
    var fbPage by remember { mutableStateOf<FeedbackPage?>(null) }
    var fbDraft by rememberFeedbackDraft()
    KeepDraft(fbDraft.text.isNotBlank())
    var fbShot by remember { mutableStateOf<android.graphics.Bitmap?>(null) }
    val view = androidx.compose.ui.platform.LocalView.current
    // Design wireframes (`docs/wireframes`): petrol icon on a petrol-soft pill, ink label.
    val colors = NavigationBarItemDefaults.colors(unselectedIconColor = Tok.inkMuted, unselectedTextColor = Tok.inkMuted, selectedIconColor = Tok.petrol, selectedTextColor = Tok.ink, indicatorColor = Tok.petrolSoft)

    CompositionLocalProvider(LocalLogoRev provides st.logoRev) {
    Scaffold(
        contentWindowInsets = WindowInsets(0),
        snackbarHost = { GSnackbarHost(snack) },
        bottomBar = {
            HorizontalDivider(color = Tok.line)
            // Five labels share 320 dp (density-independent pixels) and up: they follow the text size up to 1.3 and shrink where they would be cut.
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, minOf(d.fontScale, 1.3f))) {
            NavigationBar(containerColor = Tok.surfaceRaised) {
                TABS.filter { it.feature == null || on(it.feature) }.forEach { t ->
                    NavigationBarItem(route?.substringBefore('?') == t.route, { go(t.route) }, { Icon(t.icon, null) }, label = { BarLabel(t.label) }, alwaysShowLabel = true, colors = colors)
                }
                NavigationBarItem(more || route in MORE_ROUTES, { more = true }, { Icon(Icons.more, null) }, label = { BarLabel("Mehr") }, alwaysShowLabel = true, colors = colors)
            }
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad)) {
        if (!me.emailVerified && me.actingBy == null) EmailBanner(me, snack, onSetEmail, app)
        // No animations: tab switches and back are instant, the leaving screen vanishes at once (the default is a 700 ms crossfade, predictive back zooms out).
        if (off) FeatureOff { off = false; go("start") }
        else NavHost(nav, "start", Modifier.weight(1f), enterTransition = { EnterTransition.None }, exitTransition = { exitNow }, popEnterTransition = { EnterTransition.None }, popExitTransition = { exitNow }, predictivePopEnterTransition = { EnterTransition.None }, predictivePopExitTransition = { ExitTransition.None }) {
            composable("start") { StartScreen(me, snack, { more = true }, go) }
            composable("plan") { PlanScreen(me, snack) }
            composable("anwesend?date={date}&group={group}", listOf(navArgument("date") { type = NavType.StringType; nullable = true; defaultValue = null }, navArgument("group") { type = NavType.StringType; nullable = true; defaultValue = null })) {
                AnwesendScreen(me, snack, it.arguments?.getString("date"), it.arguments?.getString("group")?.let(UUID::fromString))
            }
            composable("benachrichtigungen") { NotificationsScreen(snack, manager, onBack = { nav.popBackStack() }, actingAs = me.name.takeIf { me.actingBy != null }) }
            composable("optionen") {
                // «Ansicht wechseln» goes by the roles one holds here, not by those of the current view.
                val maySwitch = clubs.firstOrNull { it.club.id == me.club?.id }?.roles.orEmpty().any { it == Role.club_admin || it == Role.head_coach }
                OptionenScreen(app, me, on(Feature.trainingsplan), maySwitch, manager || Role.js_coach in me.roles, onNotifications = { askingFirst { nav.navigate("benachrichtigungen") } }, onBack = { nav.popBackStack() })
            }
            composable("leitung") { LeitungScreen(snack, onMine = { nav.navigate("meine") }) }
            composable("elemente") { ElementeScreen(snack, on(Feature.lists), onBack = { nav.popBackStack() }, onOpen = { nav.navigate("elemente/$it") }, onLists = { nav.navigate("uebungen") { popUpTo("elemente") { inclusive = true } } }) }
            composable("elemente/{id}", listOf(navArgument("id") { type = NavType.IntType })) { ElementScreen(it.arguments!!.getInt("id"), me, snack, onBack = { nav.popBackStack() }, onOpenList = { l -> nav.navigate("uebungen/$l") }) }
            composable("uebungen") { UebungenScreen(snack, onBack = { nav.popBackStack() }, onCatalogue = { nav.navigate("elemente") { popUpTo("uebungen") { inclusive = true } } }, onOpen = { nav.navigate("uebungen/$it") }) }
            composable("uebungen/{id}") {
                val id = UUID.fromString(it.arguments!!.getString("id"))
                UebungScreen(id, snack, onBack = { nav.popBackStack() }, onDeleted = { if (!nav.popBackStack("uebungen", false)) nav.navigate("uebungen") { popUpTo("uebungen/{id}") { inclusive = true } } }, onOpenElement = { e -> nav.navigate("elemente/$e") }, onOpenList = { l -> nav.navigate("uebungen/$l") { popUpTo("uebungen/{id}") { inclusive = true } } }, onPrint = { nav.navigate("uebungen/$id/drucken") })
            }
            composable("uebungen/{id}/drucken") { PrintScreen(it.arguments!!.getString("id")!!, me, onBack = { nav.popBackStack() }) }
            composable("meine") { MeineScreen(me, snack, onBack = { nav.popBackStack() }) }
            composable("wettkaempfe") { ContestsScreen(me, onBack = { nav.popBackStack() }, onOpen = { nav.navigate(it) }, onGymnast = { nav.navigate("turnerin/$it") }) }
            composable("wettkampf/{id}?tab={tab}", listOf(navArgument("id") { type = NavType.StringType }, navArgument("tab") { type = NavType.StringType; nullable = true; defaultValue = null })) {
                ContestScreen(me, UUID.fromString(it.arguments!!.getString("id")), it.arguments?.getString("tab"), onBack = { nav.popBackStack() }, onGymnast = { p -> nav.navigate("turnerin/$p") })
            }
            composable("turnerin/{id}") { GymnastScreen(UUID.fromString(it.arguments!!.getString("id")), onBack = { nav.popBackStack() }) }
        }
        }
    }

    if (feedback) FeedbackSheet(me, fbPage, fbShot, fbDraft, { fbDraft = it }, { feedback = false; fbDraft = FeedbackDraft(); scope.launch { snack.showSnackbar(THANKS) } }) { feedback = false }

    if (more) ModalBottomSheet({ more = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        val role = if (Role.club_admin in me.roles) "Admin" else if (Role.head_coach in me.roles) "Hauptleitung" else "Leitung"
        me.club?.let { ClubMark(it, 40.dp, Modifier.padding(horizontal = 24.dp)) }
        val email = me.email?.ifEmpty { null }.takeIf { me.actingBy == null }
        Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = Tok.space2, bottom = Tok.space4), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).background(Tok.petrolSoft, CircleShape), Alignment.Center) { if (me.name.isEmpty()) Icon(Icons.person, null) else Text(me.name.take(1), style = MaterialTheme.typography.headlineMedium) }
            Column {
                Text(me.name.ifEmpty { email ?: "Ohne Namen" }, style = MaterialTheme.typography.titleMedium)
                Text(listOfNotNull(email.takeIf { me.name.isNotEmpty() }, role).joinToString(" · "), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
            }
        }
        HorizontalDivider(color = Tok.line)
        // Scrolls: on a small phone or with large text the rows do not all fit.
        Column(Modifier.verticalScroll(rememberScrollState()).padding(top = Tok.space2, bottom = Tok.space6)) {
            MoreGroup("Navigation")
            if (on(Feature.contests)) MoreRow(Icons.trophy, "Wettkämpfe", "Rangliste, Noten, Jahresrangliste") { go("wettkaempfe") }
            if (on(Feature.elements)) MoreRow(Icons.gymnast, "Elemente") { go("elemente") }
            if (on(Feature.trainingsplan)) MoreRow(Icons.person, "Meine Einsätze", "Deine Tage als Leitung und deine Fahrten") { go("meine") }
            MoreRow(Icons.admin, "Optionen") { go("optionen") }
            MoreRow(Icons.chat, "Feedback senden") { fbShot = captureScreen(view); more = false; fbPage = capturePage(nav.currentBackStackEntry); feedback = true }
            MoreGroup("Konto")
            MoreRow(Icons.help, "Hilfe", "Im Browser öffnen") { more = false; GetuApp.openUrl(ctx, GetuApp.api.baseUrl + "/hilfe/") }
            if (clubs.size > 1) MoreRow(Icons.board, "Verein wechseln", me.club?.name) { askingFirst { more = false; app.leaveClub() } }
            MoreRow(Icons.logout, "Abmelden", chevron = false) { askingFirst { more = false; app.logout() } }
        }
    }
    }
}

/** «Optionen» under «Mehr»: one's own account tasks, the way to the web admin, and at the very end deleting the account. */
@Composable
private fun OptionenScreen(app: AppViewModel, me: Me, plan: Boolean, maySwitch: Boolean, admin: Boolean, onNotifications: () -> Unit, onBack: () -> Unit) = Column(Modifier.fillMaxSize()) {
    val version = app.state.collectAsStateWithLifecycle().value.version
    val deviceOn by GetuApp.keys.deviceOn.collectAsStateWithLifecycle()
    val activity = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val own = me.actingBy == null
    AppBar("Optionen", onBack)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(top = Tok.space2, bottom = Tok.space6)) {
        // While acting as a person there may be nothing of one's own to change.
        if (plan || own || maySwitch) MoreGroup("Mein Konto")
        if (plan) MoreRow(Icons.chat, "Benachrichtigungen", "Leitung gesucht und Anwesenheit", onClick = onNotifications)
        if (own) MoreRow(Icons.eye, "Passwort ändern") { askingFirst { app.openPassword(true) } }
        if (own && (deviceOn || GetuApp.keys.canEnableDevice)) MoreRow(Icons.person, "Mit diesem Gerät entsperren", if (deviceOn) "Eingeschaltet" else "Ausgeschaltet", chevron = false) {
            if (deviceOn) GetuApp.keys.disableDevice() else scope.launch { GetuApp.keys.enableDevice(activity) }
        }
        if (maySwitch) MoreRow(Icons.eye, "Ansicht wechseln") { app.openView(true) }
        if (admin) {
            MoreGroup("Admin")
            MoreRow(Icons.admin, "Vereinsverwaltung", "Im Browser öffnen") { GetuApp.openUrl(activity.applicationContext, GetuApp.api.baseUrl + "/admin") }
        }
        HorizontalDivider(Modifier.padding(horizontal = Tok.space4).padding(top = Tok.space6), color = Tok.line)
        if (own) Text("Konto löschen", Modifier.fillMaxWidth().clickable(role = androidx.compose.ui.semantics.Role.Button) { askingFirst { app.openDelete(true) } }.heightIn(min = 48.dp).wrapContentHeight().padding(horizontal = Tok.space4), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
        Text("App ${BuildConfig.VERSION_NAME} · Server ${version ?: "–"} · API v2", Modifier.fillMaxWidth().padding(start = Tok.space4, end = Tok.space4, top = Tok.space4), color = Tok.inkMuted, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun BarLabel(text: String) = Text(text, maxLines = 1, softWrap = false, autoSize = TextAutoSize.StepBased(7.sp, 11.sp, 0.5.sp))

@Composable
private fun MoreGroup(title: String) = Text(title.uppercase(), Modifier.padding(start = Tok.space4, top = Tok.space2, bottom = Tok.space1), color = Tok.inkMuted, style = MaterialTheme.typography.labelMedium)

/** One 56 dp row of the «Mehr» sheet and of «Optionen»: round icon, label (+ optional muted line), chevron. */
@Composable
private fun MoreRow(icon: ImageVector, label: String, sub: String? = null, chevron: Boolean = true, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = androidx.compose.ui.semantics.Role.Button, onClick = onClick).padding(start = Tok.space4, end = Tok.space2, top = Tok.space2, bottom = Tok.space2), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).background(Tok.surface, CircleShape), Alignment.Center) { Icon(icon, null, Modifier.size(22.dp)) }
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            if (sub != null) Text(sub, color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
        }
        if (chevron) Icon(Icons.chevron, null, Modifier.padding(end = Tok.space2).size(20.dp), tint = Tok.inkMuted)
    }

/** What a screen of a switched-off feature shows when the API answers 403 `feature_off` (a stale tab or link). */
@Composable
private fun FeatureOff(onStart: () -> Unit) = Column(Modifier.fillMaxWidth().padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
    Title("Diese Funktion ist für deinen Verein ausgeschaltet.")
    GButton("Zur Startseite", onStart, primary = true)
}
