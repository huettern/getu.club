package ch.getu.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.getu.api.models.GetLoginPage200Response
import ch.getu.api.models.Me
import ch.getu.app.crypto.KeyPhase
import ch.getu.app.crypto.UNREADABLE
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import retrofit2.Response
import java.util.UUID

data class AppState(
    val ready: Boolean = false,
    val env: String? = null,
    val page: GetLoginPage200Response? = null,
    val me: Me? = null,
    /** Server build from `GET /healthz`; null until it answered. */
    val version: String? = null,
    /** «Verein wechseln»: the selection shows although the session still has a club. */
    val switching: Boolean = false,
    /** «Ansicht wechseln» (ADR 0025) is open. */
    val pickView: Boolean = false,
    /** A switch or the end of a view is on its way to the server. */
    val changingView: Boolean = false,
    /** Acting as a person ended on the server: the notice to confirm. */
    val ended: Ended? = null,
    /** For the shell's snackbar, which a switch of the view has just rebuilt. */
    val toast: String? = null,
    /** Changes whenever the shown logo may differ (other club, upload, removal); see `LocalLogoRev`. */
    val logoRev: Int = 0,
    /** Account keys (ADR 0020); `Off` until this device has seen `prelogin` answer. */
    val keyPhase: KeyPhase = KeyPhase.Off,
    /** Whether this device holds a key of the chosen club; null while that is not known yet. */
    val clubKeyHeld: Boolean? = null,
    /** The server wants the current privacy agreement accepted before anything else. */
    val privacy: Boolean = false,
    /** The server did not answer at start, so nobody knows whether the session is still good. */
    val offline: Boolean = false,
    /** The server ended the session, which the login screen says. */
    val expired: Boolean = false,
    /** «Konto löschen» is open. */
    val deleting: Boolean = false,
    /** «Passwort ändern» is open. */
    val changingPassword: Boolean = false,
    /** The account was just deleted: the login screen says so. */
    val deleted: Boolean = false,
    /** What waits for the answer to «a grade is not saved»: a logout or a change of club. */
    val losing: (() -> Unit)? = null,
) {
    val needsClub get() = me != null && (me.club == null || switching)

    /** Setting up a key changes the account, which the server refuses while acting as a person. */
    /** An empty name means the server holds no names (core «Sealed fields»): without a club key, the key notice stands in for the club's pages. */
    val keyNotice get() = me?.club != null && me.name.isEmpty() && clubKeyHeld == false

    val keysBlock get() = keyPhase.blocks && !(me?.actingBy != null && keyPhase == KeyPhase.Setup)
}

/** `name` is null when the app started after the end and never saw the person; `lost` when a change was refused or dropped. */
data class Ended(val name: String?, val lost: Boolean)

private const val UNSAVED_GRADE = "Eine Note ist nicht gespeichert."

/** Who is logged in, which environment, club texts. 401 anywhere clears `me`, which sends the UI to login. */
class AppViewModel : ViewModel() {
    private val api = GetuApp.api
    val state = MutableStateFlow(AppState())

    val keys = GetuApp.keys
    private var viewJob: Job? = null
    private var lostChange = false

    init {
        keys.viewer = { state.value.me?.let(::identity) }
        keys.say = ::toast
        viewModelScope.launch { keys.phase.collect { p -> state.update { it.copy(keyPhase = p) } } }
        // Once the keys are open and a club is chosen: roster check, own-key check and the club keys.
        viewModelScope.launch {
            combine(keys.phase, state.map { it.me?.club?.id }.distinctUntilChanged()) { p, club -> p to club }
                .distinctUntilChanged().collect { (p, club) ->
                    state.update { it.copy(clubKeyHeld = if (p == KeyPhase.Off) false else null) }
                    if (p == KeyPhase.Ready && club != null) loadClubKeys()
                }
        }
        viewModelScope.launch {
            api.unauthorized.collect {
                // Unsaved attendance stays for whoever signs in again as the same identity.
                state.value.me?.let { me ->
                    AttendanceGuard.keep(identity(me))
                    if (me.club != null) gradesOwner = identity(me)
                    state.update { it.copy(expired = true) }
                }
                Push.drop()
                keys.lock()
                state.update { it.copy(me = null, switching = false, pickView = false, ended = null, toast = null, privacy = false, deleting = false, changingPassword = false) }
            }
        }
        viewModelScope.launch { api.privacyRequired.collect { state.update { it.copy(privacy = true) } } }
        // The start-up below handles its own `GET /me`.
        viewModelScope.launch { api.actingEnded.collect { if (state.value.ready) actingEnded(it) } }
        // 409 club_required or club_suspended anywhere (session lost its club): back to the club selection.
        viewModelScope.launch { api.clubRequired.collect { keys.chosenClub = null; state.update { it.copy(me = it.me?.copy(club = null), switching = false) } } }
        viewModelScope.launch { load() }
    }

    private suspend fun load() = coroutineScope {
        val health = async { runCatching { api.call { api.system.getHealth() } }.getOrNull() }
        val page = async { runCatching { api.call { api.system.getLoginPage() } }.getOrNull() }
        var ended: Ended? = null
        var offline = false
        val me = runCatching { api.call { api.auth.getMe() } }.getOrElse { e ->
            val error = e as? ApiError
            // The stored cookie is kept: without an answer nothing says it is no good.
            offline = error != null && (error.status == 0 || error.status >= 500)
            if (error?.code != "acting_ended") null
            else runCatching { api.call { api.auth.clearActingPerson() } }.getOrNull()?.also { ended = Ended(null, false) }
        }
        keys.chosenClub = me?.club?.id?.toString() // Before `me` shows: screens then wait for this club's keys.
        val h = health.await()
        val p = page.await()
        state.update { it.copy(ready = true, offline = offline, env = h?.env, version = h?.version, page = p, me = me, ended = ended) }
        if (me != null) keys.restore(me)
    }

    /** «Nochmals versuchen» after a start without a server answer. */
    fun reconnect() {
        state.update { it.copy(ready = false, offline = false) }
        viewModelScope.launch { load() }
    }

    /** The app is in front again, maybe with the network back. */
    fun resume() {
        if (!state.value.ready) return
        if (state.value.offline) return reconnect()
        // The unlock screen or the key notice would replace the page, so not over unsaved work. A screen with a `leaveGuard` is `dirty`; grades that did not save stay behind it.
        val unsaved = { AttendanceGuard.dirty || unsavedGrades() || typedDrafts.isNotEmpty() }
        viewModelScope.launch { keys.retry(unsaved); if (!unsaved() && state.value.me?.club != null && keys.phase.value == KeyPhase.Ready) loadClubKeys() }
    }

    private fun identity(me: Me) = "${me.id}|${me.actingBy?.id}|${me.actingRole}|${me.club?.id}"

    fun setMe(me: Me?) {
        keys.chosenClub = me?.club?.id?.toString()
        if (me == null) state.update { it.copy(pickView = false, ended = null, toast = null, privacy = false, deleting = false, changingPassword = false) }
        else state.update { it.copy(deleted = false, expired = false) }
        // Without a club nothing is decided yet: the choice of the club comes next.
        if (me?.club != null) {
            val who = identity(me)
            AttendanceGuard.dropUnless(who)
            // Grades left by another login must never be sent under this one.
            if (gradesOwner.let { it != null && it != who }) { dropGrades(); openGrades.clear() }
            gradesOwner = who
        }
        state.update { it.copy(me = me, switching = false, logoRev = if (me?.club?.id != it.me?.club?.id) it.logoRev + 1 else it.logoRev) }
        if (keys.clubKeys.isNotEmpty()) viewModelScope.launch { nameMe() } // A fresh `me` carries the server's copy of the name again.
        // The start-up health call may fail when the server is not up yet; retry once someone is logged in.
        if (me != null && state.value.env == null) {
            viewModelScope.launch {
                runCatching { api.call { api.system.getHealth() } }.onSuccess { h -> state.update { it.copy(env = h.env, version = h.version) } }
            }
        }
    }

    private suspend fun loadClubKeys() {
        keys.clubLoaded()
        state.update { it.copy(clubKeyHeld = keys.clubKeys.isNotEmpty()) }
        nameMe()
    }

    /** «Nochmals versuchen» on the key notice: an admin may have let this account in meanwhile. */
    fun retryKeys() {
        val me = state.value.me ?: return
        viewModelScope.launch {
            if (state.value.keyPhase == KeyPhase.Off) keys.restore(me)
            else {
                keys.chosenClub = null // Forgets that this club was loaded.
                keys.chosenClub = me.club?.id?.toString()
                loadClubKeys()
            }
        }
    }

    /** `Me.name` is a copy of the person's name: it opens from the people list, by the person id. */
    private suspend fun nameMe() {
        val me = state.value.me?.takeIf { it.club != null } ?: return
        // An unreadable own name keeps the server's; an answer for another person or club than the current one is dropped.
        val names = peopleNames(api, keys)
        fun named(id: UUID, served: String) = names[id]?.takeIf { it != UNREADABLE } ?: served
        state.update { s ->
            if (s.me?.id != me.id || s.me.club?.id != me.club?.id) s
            else s.copy(me = s.me.copy(name = named(me.id, s.me.name), actingBy = s.me.actingBy?.let { it.copy(name = named(it.id, it.name)) }))
        }
    }

    fun openView(open: Boolean) = state.update { it.copy(pickView = open) }
    fun dismissEnded() = state.update { it.copy(ended = null) }
    fun toastShown() = state.update { it.copy(toast = null) }
    fun toast(text: String) = state.update { it.copy(toast = text) }

    /** Switches the view. Typed grades go out first, under the identity that typed them; one that does not save stops the switch. */
    fun switchView(call: suspend () -> Response<Me>, done: String? = null) = changeView {
        if (!sendGrades()) return@changeView state.update { it.copy(pickView = false, toast = UNSAVED_GRADE) }
        gradesHeld = true
        runCatching { api.call(call) }
            .onSuccess { me ->
                val dropped = dropGrades() // Typed while the request was on its way.
                lostChange = false
                setMe(me)
                state.update { it.copy(pickView = false, toast = if (dropped) UNSAVED_GRADE else done) }
            }
            .onFailure { e -> state.update { it.copy(pickView = false, toast = errText(e)) } }
    }

    /** One change of the view at a time; the controls are disabled meanwhile. */
    private fun changeView(change: suspend () -> Unit) {
        if (viewJob?.isActive == true) return
        state.update { it.copy(changingView = true) }
        viewJob = viewModelScope.launch {
            try { change() } finally {
                gradesHeld = false
                state.update { it.copy(changingView = false) }
            }
        }
    }

    /** «Beenden»: back to oneself, from a role or a person. */
    fun endView() {
        val me = state.value.me ?: return
        switchView({ api.auth.clearActingPerson() }, (me.actingBy?.name ?: me.name).let { if (it.isEmpty()) "Du bist wieder du selbst." else "Du bist wieder $it." })
    }

    /** Runs once for calls that fail together; if ending fails (offline), the next refused call tries again. */
    private fun actingEnded(change: Boolean) {
        val me = state.value.me ?: return
        if (me.actingBy == null) return state.update { s -> s.copy(ended = s.ended?.let { it.copy(lost = it.lost || change) }) }
        lostChange = lostChange || change
        changeView {
            gradesHeld = true
            val back = runCatching { api.call { api.auth.clearActingPerson() } }.getOrNull() ?: return@changeView
            // Attendance edits and typed grades belong to the person: they are lost and must not go out as oneself.
            val unsaved = AttendanceGuard.dirty
            val dropped = dropGrades() || unsaved
            setMe(back)
            state.update { it.copy(ended = Ended(me.name, lostChange || dropped), pickView = false) }
            lostChange = false
        }
    }

    fun refreshMe() {
        viewModelScope.launch { runCatching { api.call { api.auth.getMe() } }.onSuccess(::setMe) }
    }

    /** «Verein wechseln»: show the selection again; the server only changes on the next choice. */
    fun leaveClub() = unlessGradesLost { state.update { it.copy(switching = true) } }

    /** Runs [then], which leaves this login or club; a grade that did not save is sent again first and asked about if it stays. */
    private fun unlessGradesLost(then: () -> Unit) {
        if (!unsavedGrades()) then() else viewModelScope.launch { if (sendGrades()) then() else state.update { it.copy(losing = then) } }
    }

    /** The answer to that question. */
    fun loseGrades(yes: Boolean) {
        val then = state.value.losing
        state.update { it.copy(losing = null) }
        if (yes) { dropGrades(); then?.invoke() }
    }

    fun logout() = unlessGradesLost {
        viewModelScope.launch {
            Push.unregister() // Must run while the session is still valid.
            runCatching { api.call { api.auth.logout() } }
            forget()
        }
    }

    /** Keys and local data of the login that ends here. */
    private fun forget() {
        api.forgetSession()
        Push.drop()
        AttendanceGuard.kept = null
        dropGrades()
        openGrades.clear()
        keys.disableDevice()
        // Earlier builds put the session cookie into the web view's store.
        runCatching { android.webkit.CookieManager.getInstance().run { removeAllCookies(null); flush() } }
        keys.lock()
        GetuApp.writeDismissal(null)
        setMe(null)
        state.update { it.copy(expired = false) } // The logout's own calls may have answered 401.
    }

    fun openPassword(open: Boolean) = state.update { it.copy(changingPassword = open) }

    fun openDelete(open: Boolean) = if (open) unlessGradesLost { state.update { it.copy(deleting = true) } } else state.update { it.copy(deleting = false) }

    /** After the 204: the server has already dropped the session and the push devices. */
    fun accountDeleted() {
        forget()
        state.update { it.copy(deleted = true) }
    }

    fun privacyAccepted() {
        state.update { it.copy(privacy = false) }
        // Also with the key unlocked: a club key load that met the 403 counts as done and would stay empty.
        retryKeys()
    }
}
