package ch.getu.app

import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import androidx.compose.runtime.getValue
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.ChooseClubRequest
import ch.getu.api.models.Club
import ch.getu.app.logic.ClubStatus
import ch.getu.api.models.Membership
import ch.getu.app.logic.clubInitials
import ch.getu.app.logic.roleLabels
import coil3.compose.SubcomposeAsyncImage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** Cache-busting counter of the logo URL (the URL is the same for every club and after an upload); provided by `Layout`. */
val LocalLogoRev = compositionLocalOf { 0 }

/** The current club's logo (from `/club/logo`, login cookie) or, without one, its name as text in ink. */
@Composable
fun ClubMark(club: Club, height: Dp = 32.dp, modifier: Modifier = Modifier) {
    val name = @Composable { Text(club.name, modifier, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    if (!club.hasLogo) return name()
    // Every club has the same path and the revision restarts with the process: the URL names the club, and nothing is kept on disk.
    val logo = ImageRequest.Builder(LocalContext.current).data("${GetuApp.api.clubLogoUrl}?club=${club.id}&r=${LocalLogoRev.current}").diskCachePolicy(CachePolicy.DISABLED).build()
    SubcomposeAsyncImage(logo, club.name, modifier.height(height), contentScale = ContentScale.Fit, alignment = Alignment.CenterStart, error = { name() })
}

class ClubSelectViewModel : ViewModel() {
    private val api = GetuApp.api
    data class State(val memberships: List<Membership>? = null, val loadError: Boolean = false, val busy: Boolean = false, val error: String = "")
    val state = MutableStateFlow(State())

    fun load() {
        viewModelScope.launch {
            runCatching { api.call { api.clubs.listMyClubs() } }
                .onSuccess { m -> state.update { it.copy(memberships = m, loadError = false) } }
                .onFailure { state.update { it.copy(loadError = true) } }
        }
    }

    fun choose(club: Club, app: AppViewModel) {
        if (state.value.busy) return
        state.update { it.copy(busy = true, error = "") }
        viewModelScope.launch {
            runCatching { api.call { api.clubs.chooseClub(ChooseClubRequest(club.id)) } }
                .onSuccess { state.update { s -> s.copy(busy = false) }; app.setMe(it) }
                .onFailure { e -> state.update { it.copy(busy = false, error = tooMany(e).ifEmpty { GENERIC_ERROR }) } }
        }
    }
}

/** After login when no club is chosen (club-select-android.png): lockup bar, greeting, one card per membership. */
@Composable
fun ClubSelectScreen(app: AppViewModel, vm: ClubSelectViewModel = viewModel()) {
    val st = app.state.collectAsStateWithLifecycle().value
    val me = st.me ?: return
    val s by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    Column(Modifier.fillMaxSize().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().height(64.dp).background(Tok.surfaceRaised).padding(start = Tok.space4, end = Tok.space1), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            Image(painterResource(R.drawable.brand_lockup), "GeTu.club", Modifier.height(32.dp))
            // The e-mail takes what is left, so «Abmelden» keeps its own width.
            Text(me.email.orEmpty(), Modifier.weight(1f), textAlign = TextAlign.End, color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            GTextButton("Abmelden", app::logout)
        }
        HorizontalDivider(color = Tok.line)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            // A platform admin without any membership has nothing to open here: the platform area is web only.
            val platformOnly = me.platformAdmin && s.memberships?.isEmpty() == true
            if (platformOnly) {
                Title("Die Plattform verwaltest du im Web auf getu.club.")
                GButton("Abmelden", app::logout)
            } else Title("${hoi(me.name)}, wähle deinen Verein")
            ErrorText(s.error)
            if (s.loadError) ErrorText("Die Vereine konnten nicht geladen werden. Versuche es nochmals.")
            else if (s.memberships == null) Box(Modifier.fillMaxWidth().padding(Tok.space6), Alignment.Center) { CircularProgressIndicator(color = Tok.petrol) }
            else Column(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                s.memberships!!.forEach { m ->
                    val c = m.club
                    val roles = roleLabels(m.roles)
                    val suspended = c.status == ClubStatus.suspended
                    val label = "${c.name}, $roles" + (if (suspended) ", gesperrt" else "") + if (m.lastOpened) ", zuletzt geöffnet" else ""
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 72.dp).background(if (m.lastOpened) Tok.petrolSoft else Tok.surfaceRaised, MaterialTheme.shapes.large)
                            .clickable(enabled = !s.busy && !suspended, role = Role.Button, onClickLabel = "Verein ${c.name} öffnen") { vm.choose(c, app) }
                            .semantics(mergeDescendants = true) { contentDescription = label }.padding(12.dp),
                        Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically,
                    ) {
                        // The logo endpoint only serves the club chosen for the session, so only that one shows its logo; the others get initials.
                        if (c.id == me.club?.id && c.hasLogo) Box(Modifier.size(56.dp).background(Tok.surfaceRaised, MaterialTheme.shapes.medium), Alignment.Center) { ClubMark(c, 48.dp) }
                        else Box(Modifier.size(56.dp).background(Tok.petrolSoft, MaterialTheme.shapes.medium), Alignment.Center) {
                            Text(clubInitials(c.name), color = Tok.ink, style = MaterialTheme.typography.titleMedium)
                        }
                        Column(Modifier.weight(1f), Arrangement.spacedBy(Tok.space1)) {
                            Text(c.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                            Muted(roles)
                            if (suspended) Pill("Gesperrt", Tok.absentSoft, Tok.absent) else if (m.lastOpened) Pill("Zuletzt geöffnet", Tok.surfaceRaised)
                        }
                        Icon(Icons.chevron, null, Modifier.size(20.dp), tint = Tok.inkMuted)
                    }
                }
            }
            if (!platformOnly) Muted("Ein Verein fehlt? Der Admin dieses Vereins lädt dich mit deiner E-Mail-Adresse ein.")
            if (me.actingBy == null) GTextButton("Konto löschen", { app.openDelete(true) }, danger = true)
        }
    }
}

/** «Hoi Lea», or «Hoi» alone while no name is resolved (core «Sealed fields»). */
fun hoi(name: String) = "Hoi ${name.substringBefore(' ')}".trim()
