package ch.getu.app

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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
import ch.getu.api.models.Feature
import ch.getu.api.models.Role
import ch.getu.app.logic.isOn
import androidx.compose.runtime.rememberCoroutineScope
import androidx.navigation.NavBackStackEntry
import ch.getu.api.models.FeedbackPage
import ch.getu.app.logic.FeedbackDraft
import ch.getu.app.logic.THANKS
import ch.getu.app.logic.capturePage
import kotlinx.coroutines.launch
import java.util.UUID

private class Tab(val route: String, val label: String, val icon: ImageVector, val feature: Feature? = null)

private val TABS = listOf(
    Tab("start", "Start", Icons.home),
    Tab("anwesend", "Anwesenheit", Icons.att, Feature.attendance),
    Tab("plan", "Plan", Icons.plan, Feature.trainingsplan),
    Tab("leitung", "Leitung", Icons.board, Feature.trainingsplan),
)
private val MORE_ROUTES = listOf("benachrichtigungen", "elemente", "elemente/{id}", "uebungen", "uebungen/{id}", "uebungen/{id}/drucken", "meine", "admin")
private val ADMIN = listOf("trainingsplan" to "Trainingsplan", "kalender" to "Kalender", "turnerinnen" to "Turner:innen", "gruppen" to "Gruppen", "personen" to "Personen und Logins", "js" to "J+S", "entschaedigung" to "Entschädigung", "elemente" to "Elemente", "verein" to "Verein")

private val TITLES = mapOf(
    "start" to "Start", "plan" to "Trainingsplan", "anwesend" to "Anwesenheit", "leitung" to "Leiterplanung", "elemente" to "Elemente", "elemente/{id}" to "Element",
    "uebungen" to "Übungen und Listen", "uebungen/{id}" to "Übung", "uebungen/{id}/drucken" to "Drucken", "meine" to "Meine Einsätze", "admin" to "Admin", "benachrichtigungen" to "Benachrichtigungen",
) + ADMIN.associate { "admin/${it.first}" to it.second } + mapOf(
    "admin/turnerinnen/{group}" to "Turner:innen", "admin/js/{id}" to "J+S-Kurs", "admin/js/{id}/export" to "NDS-Export", "admin/vorschau/{mode}" to "Vorschau", "admin/elemente/import" to "Katalog aktualisieren", "admin/elemente/kuerzel" to "Abkürzungen", "admin/elemente/importe" to "Frühere Importe",
    "admin/verein/zugriff" to "Zugriff und Sitzungen", "admin/verein/verein" to "Verein", "admin/verein/protokoll" to "Protokoll",
)

/** The screen under the sheet as an app path, e.g. `/uebungen/<uuid>`; the title comes from the route, not from the screen. */
@Suppress("DEPRECATION")
private fun capturePage(e: NavBackStackEntry?): FeedbackPage? {
    val route = e?.destination?.route ?: return null
    return capturePage("/" + route.replace(Regex("\\{(\\w+)\\}")) { e.arguments?.get(it.groupValues[1])?.toString().orEmpty() }, "", TITLES[route])
}

/** Logged-in shell: bottom bar Start, Anwesenheit, Trainingsplan, Leiterplanung, Mehr (bottom sheet). Mirrors the web phone bar. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Layout(app: AppViewModel, onSetEmail: () -> Unit) {
    val st = app.state.collectAsStateWithLifecycle().value
    val me = st.me ?: return
    var clubs by remember { mutableStateOf(0) }
    LaunchedEffect(me.club?.id) { runCatching { GetuApp.api.call { GetuApp.api.clubs.listMyClubs() } }.onSuccess { clubs = it.size } }
    val nav = rememberNavController()
    val route = nav.currentBackStackEntryAsState().value?.destination?.route
    var more by rememberSaveable { mutableStateOf(false) }
    val on = { f: Feature -> isOn(me.club?.features.orEmpty(), f) }
    // 403 feature_off from a stale screen: say so instead of the screen's own error, until the next navigation.
    var off by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { GetuApp.api.featureOff.collect { off = true; app.refreshMe() } }
    LaunchedEffect(route) { off = false }
    val manager = me.roles.any { it == Role.head_coach || it == Role.club_admin }
    val jsCoach = Role.js_coach in me.roles
    // a link with arguments (task, notification) must not restore the tab's old state, or it would ignore them
    val goNow = { to: String -> more = false; nav.navigate(to) { launchSingleTop = true; popUpTo(nav.graph.findStartDestination().id) { saveState = true }; restoreState = '?' !in to } }
    // unsaved attendance edits: the attendance screen asks first and then runs the navigation
    val go = { to: String -> if (AttendanceGuard.dirty) AttendanceGuard.blocked = { goNow(to) } else goNow(to) }
    val ctx = androidx.compose.ui.platform.LocalContext.current.applicationContext
    val link by DeepLink.pending.collectAsStateWithLifecycle()
    LaunchedEffect(link, on(Feature.attendance)) { link?.let { if (on(Feature.attendance) || it == "leitung") go(it); DeepLink.pending.value = null } }
    LaunchedEffect(me.id) { if (on(Feature.trainingsplan)) Push.register(ctx) }
    val snack = remember { SnackbarHostState() }
    var feedback by rememberSaveable { mutableStateOf(false) }
    var fbPage by remember { mutableStateOf<FeedbackPage?>(null) }
    var fbDraft by rememberFeedbackDraft()
    var fbShot by remember { mutableStateOf<android.graphics.Bitmap?>(null) }
    val view = androidx.compose.ui.platform.LocalView.current
    val scope = rememberCoroutineScope()
    // Boards: petrol icon on a petrol-soft pill, ink label.
    val colors = NavigationBarItemDefaults.colors(unselectedIconColor = Tok.inkMuted, unselectedTextColor = Tok.inkMuted, selectedIconColor = Tok.petrol, selectedTextColor = Tok.ink, indicatorColor = Tok.petrolSoft)

    CompositionLocalProvider(LocalLogoRev provides st.logoRev) {
    Scaffold(
        contentWindowInsets = WindowInsets(0),
        snackbarHost = { GSnackbarHost(snack) },
        bottomBar = {
            HorizontalDivider(color = Tok.line)
            // five labels share 360 dp: at large text size «Leiterplanung» would break mid-word, so the bar keeps the normal size
            val d = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(d.density, 1f)) {
            NavigationBar(containerColor = Tok.surfaceRaised) {
                TABS.filter { it.feature == null || on(it.feature) }.forEach { t ->
                    NavigationBarItem(route?.substringBefore('?') == t.route, { go(t.route) }, { Icon(t.icon, null) }, label = { Text(t.label, fontSize = 11.sp, maxLines = 1, softWrap = false) }, alwaysShowLabel = true, colors = colors)
                }
                NavigationBarItem(more || route in MORE_ROUTES || route?.startsWith("admin/") == true, { more = true }, { Icon(Icons.more, null) }, label = { Text("Mehr") }, alwaysShowLabel = true, colors = colors)
            }
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad)) {
        if (!me.emailVerified) EmailBanner(me, snack, onSetEmail, app)
        // no animations: tab switches and back are instant, the leaving screen vanishes at once (the default is a 700 ms crossfade, predictive back zooms out)
        if (off) FeatureOff { off = false; go("start") }
        else NavHost(nav, "start", Modifier.weight(1f), enterTransition = { EnterTransition.None }, exitTransition = { exitNow }, popEnterTransition = { EnterTransition.None }, popExitTransition = { exitNow }, predictivePopEnterTransition = { EnterTransition.None }, predictivePopExitTransition = { ExitTransition.None }) {
            // Placeholders until their slice lands.
            composable("start") { StartScreen(me, snack, { more = true }, go) }
            composable("plan") { PlanScreen(me, snack) }
            composable("anwesend?date={date}&group={group}", listOf(navArgument("date") { type = NavType.StringType; nullable = true; defaultValue = null }, navArgument("group") { type = NavType.StringType; nullable = true; defaultValue = null })) {
                AnwesendScreen(me, snack, it.arguments?.getString("date"), it.arguments?.getString("group")?.let(UUID::fromString))
            }
            composable("benachrichtigungen") { NotificationsScreen(snack, manager, onBack = { nav.popBackStack() }) }
            composable("leitung") { LeitungScreen(snack, onMine = { nav.navigate("meine") }) }
            composable("elemente") { ElementeScreen(snack, on(Feature.lists), onBack = { nav.popBackStack() }, onOpen = { nav.navigate("elemente/$it") }, onLists = { nav.navigate("uebungen") { popUpTo("elemente") { inclusive = true } } }) }
            composable("elemente/{id}", listOf(navArgument("id") { type = NavType.IntType })) { ElementScreen(it.arguments!!.getInt("id"), me, snack, onBack = { nav.popBackStack() }, onOpenList = { l -> nav.navigate("uebungen/$l") }) }
            composable("uebungen") { UebungenScreen(snack, onBack = { nav.popBackStack() }, onCatalogue = { nav.navigate("elemente") { popUpTo("uebungen") { inclusive = true } } }, onOpen = { nav.navigate("uebungen/$it") }) }
            composable("uebungen/{id}") {
                val id = UUID.fromString(it.arguments!!.getString("id"))
                UebungScreen(id, snack, onBack = { nav.popBackStack() }, onDeleted = { if (!nav.popBackStack("uebungen", false)) nav.navigate("uebungen") { popUpTo("uebungen/{id}") { inclusive = true } } }, onOpenElement = { e -> nav.navigate("elemente/$e") }, onOpenList = { l -> nav.navigate("uebungen/$l") { popUpTo("uebungen/{id}") { inclusive = true } } }, onPrint = { nav.navigate("uebungen/$id/drucken") })
            }
            composable("uebungen/{id}/drucken") { PrintScreen(it.arguments!!.getString("id")!!, "Übung", onBack = { nav.popBackStack() }) }
            composable("meine") { MeineScreen(me, snack, onBack = { nav.popBackStack() }) }
            if (manager || jsCoach) composable("admin") { AdminScreen(me, { nav.navigate("admin/$it") }, { nav.popBackStack() }) }
            if (jsCoach && on(Feature.attendance)) {
                composable("admin/js") { AdminJsScreen(snack, { nav.popBackStack() }, { nav.navigate("admin/js/$it") }) }
                composable("admin/js/{id}") { val id = UUID.fromString(it.arguments!!.getString("id")); AdminJsCourseScreen(id, snack, { nav.popBackStack() }, { nav.navigate("admin/js/$id/export") }) }
                composable("admin/js/{id}/export") { AdminJsExportScreen(UUID.fromString(it.arguments!!.getString("id")), { nav.popBackStack() }, { d -> nav.navigate("anwesend?date=$d") }) }
            }
            if (manager) {
                val admin = Role.club_admin in me.roles
                composable("admin/kalender") { AdminKalenderScreen(snack, { nav.popBackStack() }, { nav.navigate("admin/vorschau/rebuild") }) }
                composable("admin/trainingsplan") { AdminPlanScreen(null, snack, { nav.popBackStack() }, { nav.navigate("admin/vorschau/fill") }) }
                composable("admin/vorschau/{mode}") { AdminVorschauScreen(it.arguments!!.getString("mode")!!, snack, { nav.popBackStack() }) }
                composable("admin/gruppen") { AdminGruppenScreen(snack, { nav.popBackStack() }, { nav.navigate("admin/turnerinnen/$it") }) }
                composable("admin/turnerinnen") { AdminTurnerScreen(me, null, snack, { nav.popBackStack() }, { nav.navigate("admin/personen") }) }
                composable("admin/turnerinnen/{group}") { AdminTurnerScreen(me, it.arguments!!.getString("group"), snack, { nav.popBackStack() }, { nav.navigate("admin/personen") }) }
                if (admin) {
                    composable("admin/personen") { AdminPersonenScreen(me, snack, { nav.popBackStack() }) }
                    if (isOn(me.club?.features.orEmpty(), Feature.attendance)) composable("admin/entschaedigung") { AdminPayScreen(snack, { nav.popBackStack() }) }
                    composable("admin/elemente") { AdminElementeScreen({ nav.popBackStack() }, { nav.navigate("admin/elemente/$it") }) }
                    composable("admin/elemente/import") { AdminImportScreen(snack, { nav.popBackStack() }) }
                    composable("admin/elemente/kuerzel") { AdminKuerzelScreen(snack, { nav.popBackStack() }) }
                    composable("admin/elemente/importe") { AdminImporteScreen({ nav.popBackStack() }) }
                    composable("admin/verein") { AdminSystemScreen(me.platformAdmin, { nav.popBackStack() }, { nav.navigate("admin/verein/$it") }) }
                    composable("admin/verein/zugriff") { AdminZugriffScreen(snack, { nav.popBackStack() }) }
                    composable("admin/verein/verein") { AdminVereinScreen(app, snack, { nav.popBackStack() }) }
                    composable("admin/verein/protokoll") { AdminProtokollScreen(snack, { nav.popBackStack() }) }
                }
            }
        }
        }
    }

    if (feedback) FeedbackSheet(me, fbPage, fbShot, fbDraft, { fbDraft = it }, { feedback = false; fbDraft = FeedbackDraft(); scope.launch { snack.showSnackbar(THANKS) } }) { feedback = false }

    if (more) ModalBottomSheet({ more = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        val role = if (Role.club_admin in me.roles) "Admin" else if (Role.head_coach in me.roles) "Hauptleitung" else "Leitung"
        me.club?.let { ClubMark(it, 40.dp, Modifier.padding(horizontal = 24.dp)) }
        Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = Tok.space2, bottom = Tok.space4), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).background(Tok.petrolSoft, CircleShape), Alignment.Center) { Text(me.name.take(1), style = MaterialTheme.typography.headlineMedium) }
            Column {
                Text(me.name, style = MaterialTheme.typography.titleMedium)
                Text(listOfNotNull(me.email?.ifEmpty { null }, role).joinToString(" · "), color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
            }
        }
        HorizontalDivider(color = Tok.line)
        Column(Modifier.padding(top = Tok.space2, bottom = Tok.space6)) {
            MoreGroup("Navigation")
            if (on(Feature.elements)) MoreRow(Icons.gymnast, "Elemente") { go("elemente") }
            if (on(Feature.trainingsplan)) MoreRow(Icons.person, "Meine Einsätze", "Deine Tage als Leitung und deine Fahrten") { go("meine") }
            if (on(Feature.trainingsplan)) MoreRow(Icons.chat, "Benachrichtigungen", "Leitung gesucht und Anwesenheit") { go("benachrichtigungen") }
            if (manager || jsCoach) MoreRow(Icons.gear, "Admin", "Für die Hauptleitung, Admin und J+S-Coaches") { go("admin") }
            MoreGroup("Konto")
            if (clubs > 1) MoreRow(Icons.board, "Verein wechseln", me.club?.name) { more = false; app.leaveClub() }
            MoreRow(Icons.chat, "Feedback senden") { fbShot = captureScreen(view); more = false; fbPage = capturePage(nav.currentBackStackEntry); feedback = true }
            HorizontalDivider(Modifier.padding(horizontal = Tok.space4, vertical = Tok.space2), color = Tok.line)
            MoreRow(Icons.logout, "Abmelden", chevron = false) { more = false; app.logout() }
        }
    }
    }
}

@Composable
private fun MoreGroup(title: String) = Text(title.uppercase(), Modifier.padding(start = Tok.space4, top = Tok.space2, bottom = Tok.space1), color = Tok.inkMuted, style = MaterialTheme.typography.labelMedium)

/** One 56 dp row of the «Mehr» sheet: round icon, label (+ optional muted line), chevron. */
@Composable
private fun MoreRow(icon: ImageVector, label: String, sub: String? = null, chevron: Boolean = true, onClick: () -> Unit) =
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(onClick = onClick).padding(start = Tok.space4, end = Tok.space2, top = Tok.space2, bottom = Tok.space2), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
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
