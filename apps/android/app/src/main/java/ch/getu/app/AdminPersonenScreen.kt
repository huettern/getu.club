package ch.getu.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.CoachFunction
import ch.getu.api.models.CreateInvite200Response
import ch.getu.api.models.Me
import ch.getu.api.models.CreateInviteRequest
import ch.getu.api.models.CreateGymnastRequest
import ch.getu.api.models.CreatePersonRequest
import ch.getu.api.models.MailStatus
import ch.getu.api.models.Person
import ch.getu.api.models.Role
import ch.getu.api.models.UpdateGymnastRequest
import ch.getu.api.models.UpdatePersonRequest
import ch.getu.app.logic.FUNCTION_LABEL
import ch.getu.app.logic.GroupRef
import ch.getu.app.logic.LOGIN_LABEL
import ch.getu.app.logic.UiRole
import ch.getu.app.logic.groupLabel
import ch.getu.app.logic.groupRefs
import ch.getu.app.logic.inviteLine
import ch.getu.app.logic.rolesFor
import ch.getu.app.logic.loginState
import ch.getu.app.logic.trainingTimes
import ch.getu.app.logic.uiRole
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.OffsetDateTime
import java.util.UUID

/** The link of a person in view and whom it was mailed to; only returned on creation, so only known in this session. */
class InviteView(val link: CreateInvite200Response, val sent: Pair<String, String>?)

class AdminPersonenViewModel : ViewModel() {
    data class State(val people: List<Person>? = null, val groups: List<GroupRef> = emptyList(), val canSend: Boolean = false, val invites: Map<UUID, InviteView> = emptyMap(), val error: Boolean = false, val missing: Set<UUID> = emptySet())

    private val api = GetuApp.api
    val state = MutableStateFlow(State())
    /** J+S-Coaches also see who is in an active course without a number. */
    var js = false

    suspend fun reload() {
        try {
            val p = api.call { api.people.listPeople() }
            val t = api.call { api.rules.listTrainings() }
            val m = if (js) runCatching { api.call { api.js.listJsMissingNumbers() }.personIds.toSet() }.getOrDefault(emptySet()) else emptySet()
            state.update { it.copy(people = p, groups = groupRefs(t, ::trainingTimes), error = false, missing = m) }
        } catch (e: ApiError) { state.update { it.copy(error = true) } }
    }

    /** Mail state is fetched once; «off» or a failed call just hides the send button. */
    suspend fun loadMail() {
        val m = runCatching { api.call { api.system.getMailStatus() } }.getOrNull()
        state.update { it.copy(canSend = m != null && m.state != MailStatus.State.off) }
    }

    /** send: true mails the link, false only creates it, null lets the server decide (reset). */
    suspend fun invite(p: Person, send: Boolean?): InviteView {
        val i = api.call { api.people.createInvite(p.id, CreateInviteRequest(send)) }
        val sent = if (send == true && i.mailQueued && p.email != null) p.email!! to OffsetDateTime.now().toString() else null
        return InviteView(i, sent).also { v -> state.update { it.copy(invites = it.invites + (p.id to v)) } }
    }

    suspend fun revoke(p: Person) { api.call { api.people.revokeInvite(p.id) }; state.update { it.copy(invites = it.invites - p.id) } }
    suspend fun patch(id: UUID, b: UpdatePersonRequest) = api.call { api.people.updatePerson(id, b) }
    suspend fun delete(id: UUID) { api.call { api.people.deletePerson(id) } }

    suspend fun save(person: Person?, name: String, email: String, role: UiRole, group: UUID?, js: String? = null, jsCoach: Boolean = false, function: CoachFunction = CoachFunction.leiter) {
        // PATCH /people replaces the roles, so the flags next to the role (Turner:in, J+S-Coach) are sent along
        val roles = rolesFor(role, person != null && Role.gymnast in person.roles, jsCoach)
        val u = email.trim()
        val p = if (person != null) patch(person.id, UpdatePersonRequest(name = name.trim(), roles = roles, email = u.takeIf { it.isNotEmpty() && it != person.email }, jsNumber = js?.trim()?.takeIf { it.isNotEmpty() && it != person.jsNumber }, coachFunction = function.takeIf { it != person.coachFunction })) // shortcut: a number cannot be cleared here (the client leaves unset fields out), clear it on the web
        else api.call { api.people.createPerson(CreatePersonRequest(name.trim(), roles, u.takeIf { it.isNotEmpty() })) }
        val had = person?.gymnastGroupId
        if (group == had) return
        if (had != null) api.call { api.gymnasts.updateGymnast(p.id, UpdateGymnastRequest(groupId = group)) } // null removes the role
        else api.call { api.gymnasts.createGymnast(CreateGymnastRequest(group!!, null, p.id)) }
    }
}

private val RIGHTS = listOf(
    listOf("Trainingsplan ansehen", "Ja", "Ja", "Ja", "–"),
    listOf("Anwesenheit erfassen, Leitung und Fahrten eintragen", "Ja", "Ja", "Ja", "–"),
    listOf("Eigene Einsätze ansehen, ohne Beträge", "Ja", "Ja", "Ja", "–"),
    listOf("Einzelne Termine von Hand ändern", "–", "Ja", "Ja", "–"),
    listOf("Trainings, Hallen und Kalender bearbeiten, Plan generieren", "–", "Ja", "Ja", "–"),
    listOf("Personen und Logins verwalten, Funktion und J+S-Coach setzen", "–", "–", "Ja", "–"),
    listOf("Entschädigung: Ansätze, Beträge, CSV", "–", "–", "Ja", "–"),
    listOf("Saisonbeginn des Vereins ändern", "–", "–", "Ja", "Ja"),
    listOf("J+S-Nummern, NDS-Import und Export", "–", "–", "–", "Ja"),
    listOf("System: Sicherung, Protokoll, Anmeldeseite", "–", "–", "Ja", "–"),
)
private val EMAIL_LABEL = mapOf(Person.EmailState.verified to "bestätigt", Person.EmailState.suggested to "vorgeschlagen", Person.EmailState.missing to "fehlt")

@Composable
private fun LoginPill(p: Person) {
    val s = loginState(p)
    when (s) {
        Person.LoginState.locked -> Pill(LOGIN_LABEL.getValue(s), Tok.absentSoft, Tok.absent, Icons.lock)
        Person.LoginState.active -> Pill(LOGIN_LABEL.getValue(s), Tok.addSoft, Tok.present)
        Person.LoginState.invited -> Pill(LOGIN_LABEL.getValue(s), Tok.petrolSoft, Tok.ink)
        else -> Pill(LOGIN_LABEL.getValue(s))
    }
}

/** Admin › Personen und Logins (board `Admin-Personen-Android`): login state as a word, «Einladen» in the row. */
@Composable
fun AdminPersonenScreen(me: Me, snack: SnackbarHostState, onBack: () -> Unit, vm: AdminPersonenViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    vm.js = Role.js_coach in me.roles
    LaunchedEffect(Unit) { vm.reload(); vm.loadMail() }
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf<String?>(null) } // person id or "new"
    var rights by rememberSaveable { mutableStateOf(false) }
    val list = st.people.orEmpty().filter { Role.coach in it.roles }
    val byGroup = st.groups.associateBy { it.id }
    val sel = list.find { it.id.toString() == open }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            AppBar("Personen und Logins", onBack)
            if (st.error) ErrorText("Die Personen konnten nicht geladen werden.")
            LazyColumn(Modifier.weight(1f), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 88.dp)) {
                item { Muted("Nur Leiterinnen und Leiter erhalten ein Login. Eine Person ohne Login kann trotzdem als Stammleitung eingeteilt werden. Angemeldet wird mit der E-Mail-Adresse, sie muss eindeutig sein.", Modifier.padding(Tok.space4)); HorizontalDivider(color = Tok.line) }
                items(list, key = { it.id }) { p ->
                    val g = byGroup[p.gymnastGroupId]
                    val state = loginState(p)
                    ListRow(
                        p.name, listOfNotNull(uiRole(p.roles).label, "J+S-Coach".takeIf { Role.js_coach in p.roles }, FUNCTION_LABEL.getValue(p.coachFunction), if (state == Person.LoginState.none) null else p.email, g?.let { "auch Turner:in ${groupLabel(it.name, it.level)}" }, if (state == Person.LoginState.none) "Kein Login" else null, "J+S-Nr. fehlt".takeIf { p.id in st.missing }).joinToString(" · "),
                        { open = p.id.toString() }, lead = { Text(p.name.take(1), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)) },
                        trail = {
                            Row(Modifier.padding(end = Tok.space2), Arrangement.spacedBy(Tok.space1), Alignment.CenterVertically) {
                                if (state == Person.LoginState.none) GTextButton("Einladen", { scope.launch { invite(vm, snack, p) { open = p.id.toString() } } }) else LoginPill(p)
                            }
                        },
                    )
                    HorizontalDivider(color = Tok.line)
                }
                item { Muted("Mindestens ein Admin muss aktiv bleiben; das eigene Login lässt sich nicht sperren.", Modifier.padding(Tok.space4)) }
                item {
                    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { rights = !rights }.padding(horizontal = Tok.space4), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
                        Text("Was darf welche Rolle?", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        Icon(if (rights) Icons.collapse else Icons.expand, null, tint = Tok.inkMuted)
                    }
                }
                if (rights) {
                    item {
                        Column(Modifier.padding(horizontal = Tok.space4)) {
                            Row(Modifier.fillMaxWidth()) { Box(Modifier.weight(2.2f)); listOf("Leitung", "Haupt-leitung", "Admin", "+ J+S").forEach { Text(it, Modifier.weight(1f), style = MaterialTheme.typography.labelSmall, color = Tok.inkMuted) } }
                            RIGHTS.forEach { r ->
                                HorizontalDivider(color = Tok.line)
                                Row(Modifier.fillMaxWidth().padding(vertical = Tok.space2), verticalAlignment = Alignment.CenterVertically) {
                                    Text(r[0], Modifier.weight(2.2f).padding(end = Tok.space2), style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
                                    r.drop(1).forEach { Text(it, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge) }
                                }
                            }
                        }
                    }
                }
            }
        }
        ExtendedFloatingActionButton({ open = "new" }, Modifier.align(Alignment.BottomEnd).padding(Tok.space4).semantics { contentDescription = "Person hinzufügen" }, containerColor = Tok.petrol, contentColor = Color.White) { Icon(Icons.add, null); Text("  Person") }
    }

    val done = { t: String -> scope.launch { act(snack, vm::reload) { t } }; Unit } // the dialog's own scope ends with the dialog
    if (open == "new") PersonDialog(null, st.groups, st.canSend, null, Role.js_coach in me.roles, vm, done) { open = null }
    if (sel != null) androidx.compose.runtime.key(sel.id) { PersonDialog(sel, st.groups, st.canSend, st.invites[sel.id], Role.js_coach in me.roles, vm, done) { open = null } }
}

/** «Einladen» in a row: creates the link (mailed when the mail is on) and opens the detail. */
private suspend fun invite(vm: AdminPersonenViewModel, snack: SnackbarHostState, p: Person, open: () -> Unit) {
    if (p.email.isNullOrEmpty()) { open(); return } // the detail says an e-mail is needed first
    act(snack, vm::reload) {
        val canSend = vm.state.value.canSend
        val v = vm.invite(p, canSend)
        open()
        if (canSend && v.link.mailQueued) "Einladung an ${p.email} gesendet" else "Link erstellt. Teile ihn selbst."
    }
}

@Composable
private fun PersonDialog(p: Person?, groups: List<GroupRef>, canSend: Boolean, view: InviteView?, myJs: Boolean, vm: AdminPersonenViewModel, onDone: (String) -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var name by rememberSaveable { mutableStateOf(p?.name.orEmpty()) }
    var email by rememberSaveable { mutableStateOf(p?.email.orEmpty()) }
    var role by rememberSaveable { mutableStateOf((p?.let { uiRole(it.roles) } ?: UiRole.coach).name) }
    var group by rememberSaveable { mutableStateOf(p?.gymnastGroupId?.toString().orEmpty()) }
    var js by rememberSaveable { mutableStateOf(p?.jsNumber.orEmpty()) }
    var fn by rememberSaveable { mutableStateOf((p?.coachFunction ?: CoachFunction.leiter).name) }
    var jsCoach by rememberSaveable { mutableStateOf(p != null && Role.js_coach in p.roles) }
    var pickGroup by rememberSaveable { mutableStateOf(false) }
    var confirm by rememberSaveable { mutableStateOf("") } // lock, delete, reset
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val state = if (p != null) loginState(p) else Person.LoginState.none
    val roles = UiRole.entries
    val expiry = view?.link?.expiresAt ?: p?.inviteExpiresAt
    val fmt = { s: String -> stamp(OffsetDateTime.parse(s)) }
    val line = inviteLine(view?.sent, expiry?.toString(), fmt)

    fun run(text: String, close: Boolean = false, block: suspend () -> Unit) = scope.save({ busy = it }, { error = it }, { busy = false; if (close) onClose(); onDone(text) }, block)

    FullDialog(p?.name ?: "Person hinzufügen", if (p == null) "Hinzufügen" else "Speichern", !busy && name.isNotBlank(), {
        run(if (p == null) "Person hinzugefügt." else "Gespeichert.", true) { vm.save(p, name, email, roles.first { it.name == role }, group.takeIf { it.isNotEmpty() }?.let(UUID::fromString), js.takeIf { myJs }, jsCoach, CoachFunction.valueOf(fn)) }
    }, onClose) {
        ErrorText(error)
        GField("Name", name, { name = it })
        GField("E-Mail (Login)", email, { email = it }, email = true, caption = "Muss eindeutig sein.")
        Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
            Muted("Rolle (Zugriff)")
            GSegmented(roles.map { it.label }, roles.indexOfFirst { it.name == role }, { role = roles[it].name })
        }
        if (p != null) {
            val fns = CoachFunction.entries
            Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                Muted("Funktion (J+S, Lohn)")
                GSegmented(fns.map { FUNCTION_LABEL.getValue(it) }, fns.indexOfFirst { it.name == fn }, { fn = fns[it].name })
                Muted("Zählt für die NDS und die Entschädigung, ab dem nächsten erfassten Tag.")
            }
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).toggleable(jsCoach, role = androidx.compose.ui.semantics.Role.Switch) { jsCoach = it }, Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text("J+S-Coach", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)); Muted("Zusätzliche Rolle: J+S-Nummern, NDS-Import und Export") }
                Switch(jsCoach, null, colors = SwitchDefaults.colors(checkedTrackColor = Tok.petrol, checkedThumbColor = Color.White))
            }
            if (myJs) GField("J+S-Nummer", js, { js = it.filter(Char::isDigit).take(10) }, number = true, caption = "4 bis 10 Ziffern, für den NDS-Export.")
        }
        val gl = groups.find { it.id.toString() == group }
        PickerField("Turner:in in Gruppe", gl?.let { groupLabel(it.name, it.level) } ?: "– keine –") { pickGroup = true }
        if (p != null && state != Person.LoginState.active && state != Person.LoginState.locked) GCard {
            Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                Text("Einladung", style = MaterialTheme.typography.titleMedium)
                Muted("Die Einladung geht per E-Mail an die Adresse oben. Beim ersten Öffnen setzt die Person ihr Passwort; danach ist der Link verbraucht. Kommt die E-Mail nicht an, teile den Link selbst, zum Beispiel im Leiter-Chat.")
                if (p.email.isNullOrEmpty()) Muted("Trag zuerst eine E-Mail-Adresse ein und speichere sie.")
                if (line.isNotEmpty()) Text(line)
                if (expiry == null && !p.email.isNullOrEmpty()) Muted("Kein Link offen.")
                if (expiry != null && view == null) Muted("«Link teilen» erzeugt einen neuen Link; der bereits gesendete wird ungültig.")
                if (canSend) GButton("Einladung ${if (expiry != null) "erneut " else ""}senden", { run("Einladung an ${p.email} gesendet") { vm.invite(p, true) } }, enabled = !busy && !p.email.isNullOrEmpty())
                GButton("Link teilen", { shareLink(ctx, vm, p, view, scope) { error = it } }, enabled = !busy && !p.email.isNullOrEmpty())
                if (expiry != null) GTextButton("Link widerrufen", { run("Link widerrufen.") { vm.revoke(p) } }, Modifier.fillMaxWidth())
            }
        }
        if (p != null) {
            Text("Login", style = MaterialTheme.typography.titleMedium)
            if (view != null && (state == Person.LoginState.active || state == Person.LoginState.locked)) GCard {
                Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                    Muted("Einmal-Link, gültig bis ${stamp(view.link.expiresAt)}.")
                    GButton("Link teilen", { share(ctx, view.link.url, "Link teilen") })
                }
            }
            if (state != Person.LoginState.none && state != Person.LoginState.invited) GTextButton("Passwort zurücksetzen", { confirm = "reset" }, Modifier.fillMaxWidth())
            GTextButton(if (state == Person.LoginState.locked) "Login entsperren" else "Login sperren", { if (state == Person.LoginState.locked) run("Login von ${p.name} entsperrt.") { vm.patch(p.id, UpdatePersonRequest(loginLocked = false)) } else confirm = "lock" }, Modifier.fillMaxWidth())
            GTextButton("Person entfernen", { confirm = "delete" }, Modifier.fillMaxWidth(), danger = true)
            Muted("«Passwort zurücksetzen» schickt der Person einen Einmal-Link per E-Mail und meldet sie überall ab. «Login sperren» behält die Person und ihre Einteilungen. Auf der Anmeldeseite kann jede Person mit «Passwort vergessen?» selbst einen Link anfordern.")
        }
    }
    if (pickGroup) PickerSheet("Turner:in in Gruppe", listOf(Opt("", "– keine –")) + groups.map { Opt(it.id.toString(), groupLabel(it.name, it.level)) }, group, { group = it; pickGroup = false }, { pickGroup = false })
    if (p != null) when (confirm) {
        "lock" -> Confirm("Login von ${p.name} sperren?", "${p.name} wird auf allen Geräten abgemeldet und kann sich nicht mehr anmelden. Einteilungen und Anwesenheiten bleiben.", "Sperren", { confirm = ""; run("Login von ${p.name} gesperrt.") { vm.patch(p.id, UpdatePersonRequest(loginLocked = true)) } }, { confirm = "" })
        "delete" -> Confirm("${p.name} entfernen?", "Die Person verschwindet aus der Liste. Ist sie im Plan eingeteilt, sperre stattdessen das Login.", "Entfernen", { confirm = ""; run("${p.name} entfernt.", true) { vm.delete(p.id) } }, { confirm = "" })
        "reset" -> Confirm("Passwort von ${p.name} zurücksetzen?", "Die Person wird überall abgemeldet und erhält einen Einmal-Link.", "Zurücksetzen", { confirm = ""; run("Link zum Zurücksetzen erstellt.") { vm.invite(p, null) } }, { confirm = "" }, danger = false)
    }
}

/** The link is only returned on creation: reuse the one in view, else make a new one without mailing it. */
private fun shareLink(ctx: android.content.Context, vm: AdminPersonenViewModel, p: Person, view: InviteView?, scope: kotlinx.coroutines.CoroutineScope, onError: (String) -> Unit) {
    if (view != null) { share(ctx, view.link.url, "Link teilen"); return }
    scope.launch { try { share(ctx, vm.invite(p, false).link.url, "Link teilen") } catch (e: ApiError) { onError(errText(e)) } }
}
