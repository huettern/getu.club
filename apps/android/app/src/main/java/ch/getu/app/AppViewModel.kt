package ch.getu.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.getu.api.models.GetLoginPage200Response
import ch.getu.api.models.Me
import ch.getu.app.crypto.KeyPhase
import ch.getu.app.crypto.UNREADABLE
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AppState(
    val ready: Boolean = false,
    val env: String? = null,
    val page: GetLoginPage200Response? = null,
    val me: Me? = null,
    /** Server build from `GET /healthz`; null until it answered. */
    val version: String? = null,
    /** «Verein wechseln»: the selection shows although the session still has a club. */
    val switching: Boolean = false,
    /** Changes whenever the shown logo may differ (other club, upload, removal); see `LocalLogoRev`. */
    val logoRev: Int = 0,
    /** Account keys (ADR 0020); `Off` until this device has seen `prelogin` answer. */
    val keyPhase: KeyPhase = KeyPhase.Off,
) {
    val needsClub get() = me != null && (me.club == null || switching)
}

/** Who is logged in, which environment, club texts. 401 anywhere clears `me`, which sends the UI to login. */
class AppViewModel : ViewModel() {
    private val api = GetuApp.api
    val state = MutableStateFlow(AppState())

    val keys = GetuApp.keys

    init {
        viewModelScope.launch { keys.phase.collect { p -> state.update { it.copy(keyPhase = p) } } }
        // Once the keys are open and a club is chosen: roster check, own-key check and the club keys.
        viewModelScope.launch {
            combine(keys.phase, state.map { it.me?.club?.id }.distinctUntilChanged()) { p, club -> if (p == KeyPhase.Ready) club else null }
                .distinctUntilChanged().collect { club -> if (club != null) { keys.clubLoaded(); nameMe() } }
        }
        viewModelScope.launch { api.unauthorized.collect { keys.lock(); state.update { it.copy(me = null, switching = false) } } }
        // 409 club_required or club_suspended anywhere (session lost its club): back to the club selection.
        viewModelScope.launch { api.clubRequired.collect { keys.chosenClub = null; state.update { it.copy(me = it.me?.copy(club = null), switching = false) } } }
        viewModelScope.launch {
            val health = runCatching { api.call { api.system.getHealth() } }.getOrNull()
            val page = runCatching { api.call { api.system.getLoginPage() } }.getOrNull()
            // A network failure here shows the login screen; the stored cookie is kept for the next start.
            val me = runCatching { api.call { api.auth.getMe() } }.getOrNull()
            keys.chosenClub = me?.club?.id?.toString() // Before `me` shows: screens then wait for this club's keys.
            state.update { it.copy(ready = true, env = health?.env, version = health?.version, page = page, me = me) }
            if (me != null) keys.restore(me)
        }
    }

    fun setMe(me: Me?) {
        keys.chosenClub = me?.club?.id?.toString()
        state.update { it.copy(me = me, switching = false, logoRev = if (me?.club?.id != it.me?.club?.id) it.logoRev + 1 else it.logoRev) }
        if (keys.clubKeys.isNotEmpty()) viewModelScope.launch { nameMe() } // A fresh `me` carries the server's copy of the name again.
        // The start-up health call may fail when the server is not up yet; retry once someone is logged in.
        if (me != null && state.value.env == null) {
            viewModelScope.launch {
                runCatching { api.call { api.system.getHealth() } }.onSuccess { h -> state.update { it.copy(env = h.env, version = h.version) } }
            }
        }
    }

    /** `Me.name` is a copy of the person's name: it opens from the people list, by the person id. */
    private suspend fun nameMe() {
        val me = state.value.me?.takeIf { it.club != null } ?: return
        // An unreadable own name keeps the server's; an answer for another person or club than the current one is dropped.
        val name = peopleNames(api, keys)[me.id]?.takeIf { it != UNREADABLE } ?: return
        state.update { s -> if (s.me?.id == me.id && s.me.club?.id == me.club?.id) s.copy(me = s.me.copy(name = name)) else s }
    }

    fun refreshMe() {
        viewModelScope.launch { runCatching { api.call { api.auth.getMe() } }.onSuccess(::setMe) }
    }

    /** «Verein wechseln»: show the selection again; the server only changes on the next choice. */
    fun leaveClub() = state.update { it.copy(switching = true) }

    fun logout() {
        viewModelScope.launch {
            Push.unregister() // Must run while the session is still valid.
            runCatching { api.call { api.auth.logout() } }
            api.forgetSession()
            keys.lock()
            GetuApp.writeDismissal(null)
            setMe(null)
        }
    }
}
