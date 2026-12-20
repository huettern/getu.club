package ch.getu.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.getu.api.models.GetLoginPage200Response
import ch.getu.api.models.Me
import kotlinx.coroutines.flow.MutableStateFlow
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
) {
    val needsClub get() = me != null && (me.club == null || switching)
}

/** Who is logged in, which environment, club texts. 401 anywhere clears `me`, which sends the UI to login. */
class AppViewModel : ViewModel() {
    private val api = GetuApp.api
    val state = MutableStateFlow(AppState())

    init {
        viewModelScope.launch { api.unauthorized.collect { state.update { it.copy(me = null, switching = false) } } }
        // 409 club_required or club_suspended anywhere (session lost its club): back to the club selection.
        viewModelScope.launch { api.clubRequired.collect { state.update { it.copy(me = it.me?.copy(club = null), switching = false) } } }
        viewModelScope.launch {
            val health = runCatching { api.call { api.system.getHealth() } }.getOrNull()
            val page = runCatching { api.call { api.system.getLoginPage() } }.getOrNull()
            // A network failure here shows the login screen; the stored cookie is kept for the next start.
            val me = runCatching { api.call { api.auth.getMe() } }.getOrNull()
            state.update { it.copy(ready = true, env = health?.env, version = health?.version, page = page, me = me) }
        }
    }

    fun setMe(me: Me?) {
        state.update { it.copy(me = me, switching = false, logoRev = if (me?.club?.id != it.me?.club?.id) it.logoRev + 1 else it.logoRev) }
        // The start-up health call may fail when the server is not up yet; retry once someone is logged in.
        if (me != null && state.value.env == null) {
            viewModelScope.launch {
                runCatching { api.call { api.system.getHealth() } }.onSuccess { h -> state.update { it.copy(env = h.env, version = h.version) } }
            }
        }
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
            GetuApp.writeDismissal(null)
            setMe(null)
        }
    }
}
