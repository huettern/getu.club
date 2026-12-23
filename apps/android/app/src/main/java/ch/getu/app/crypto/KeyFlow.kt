package ch.getu.app.crypto

import android.content.SharedPreferences
import ch.getu.api.models.AccountKey
import ch.getu.api.models.AccountKeyInput
import ch.getu.api.models.Me
import ch.getu.api.models.RequestPasswordResetRequest
import ch.getu.api.models.UnlockInput
import ch.getu.app.Api
import ch.getu.app.ApiError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST

/** `POST /auth/prelogin` and the key login: not in the joined contract yet (`api/v2/crypto-later.yaml`, ADR 0020: the server release that serves it). */
@Serializable data class PreloginRequest(val email: String)
@Serializable data class KdfParams(val salt: String, val opsLimit: Long, val memLimit: Long)
@Serializable data class KeyLoginRequest(val login: String, val authKey: String)

interface LaterApi {
    @POST("auth/prelogin") suspend fun prelogin(@Body r: PreloginRequest): Response<KdfParams>
    @POST("auth/session") suspend fun login(@Body r: KeyLoginRequest): Response<Me>
}

/** Where the account keys stand; the key screen shows for every phase that [blocks]. A failure of the key flow never blocks: it is a warning (see [KeyFlow.warning]). */
sealed interface KeyPhase {
    /** Old password flow (this device never saw `prelogin` answer), logged out, or the keys could not be opened this time. */
    data object Off : KeyPhase
    data object Checking : KeyPhase
    /** The account has no key yet and needs its password to set one up. */
    data object Setup : KeyPhase
    data object Unlock : KeyPhase
    /** Shown once after setup. */
    data class Sheet(val text: String) : KeyPhase
    data object Ready : KeyPhase

    val blocks get() = this !is Off && this !is Ready
}

/**
 * Setup at login, unlock, recovery sheet and the club key check of crypto spec §4 and §6 (ADR 0020). No admin functions, they are web only.
 * Until this device has once seen `prelogin` answer, [login] returns null and the caller keeps the old password flow (ADR 0020 «Expand, migrate, contract»).
 * There is no device unlock yet: it needs the biometric prompt (crypto spec §4.1, threat model T9), so every cold start asks for the password or the sheet.
 */
class KeyFlow(private val api: Api, private val prefs: SharedPreferences) {
    val phase = MutableStateFlow<KeyPhase>(KeyPhase.Off)

    /** Empty, or a German warning about the keys or the club roster; shown on every screen. */
    val warning = MutableStateFlow("")

    /** Club key by (scope, epoch) for the chosen club; nothing reads it until the sealed fields (ADR 0020 decision 4) come to Android. */
    var clubKeys: Map<Pair<Int, Int>, ByteArray> = emptyMap()
        private set

    val newFlow get() = prefs.getBoolean(SEEN, false)

    private var accountId = ""
    private var email = ""
    private var key: AccountKey? = null
    private var amk: ByteArray? = null
    private var secrets: AccountSecrets? = null
    private val id16 get() = uuidBytes(accountId)

    /** `unlock_key` of a password the server accepted at login, kept only to re-add a deleted password row after a recovery unlock. */
    private var pendingPassword: ByteArray? = null

    /** Null only while the server has no `prelogin` (404) and this device never saw it: the old flow. A refused parameter set throws [ParamsRefused], a 404 after one was seen [Downgrade]. */
    suspend fun prelogin(email: String): KdfParams? {
        val p = try { api.call { api.later.prelogin(PreloginRequest(email)) } } catch (e: ApiError) { if (e.status == 404) { if (newFlow) throw Downgrade() else return null } else throw e }
        prefs.edit().putBoolean(SEEN, true).apply()
        Keys.checkParams(unb64(p.salt), p.opsLimit, p.memLimit)
        return p
    }

    private suspend fun derive(p: KdfParams, password: String): Keys.Derived =
        withContext(Dispatchers.Default) { Sodium.init(); Keys.derive(password, unb64(p.salt), p.opsLimit, p.memLimit) }

    /** The key login (the e-mail and `authKey`, never the password) and then setup or unlock; null: use the old flow. */
    suspend fun login(email: String, password: String): Me? {
        val p = prelogin(email) ?: return null
        val d = derive(p, password)
        val me = api.call { api.later.login(KeyLoginRequest(email, b64(d.authKey))) }
        accountId = me.accountId.toString()
        this.email = email
        pendingPassword = d.unlockKey
        guarded(interactive = false) { if (fetchKey() == null) setup(d) else unlock(d.unlockKey, "password") }
        return me
    }

    /** App start with a session: ask for the password or the sheet. */
    suspend fun restore(me: Me) {
        if (!newFlow) return
        accountId = me.accountId.toString()
        email = me.email.orEmpty()
        phase.value = KeyPhase.Checking
        guarded(interactive = false) { phase.value = if (fetchKey() == null) KeyPhase.Setup else KeyPhase.Unlock }
    }

    /** Unlock screen: password (also sets the key up when the account has none). */
    suspend fun submitPassword(email: String, password: String) = guarded(interactive = true) {
        val d = derive(prelogin(email) ?: throw Downgrade(), password)
        if (phase.value == KeyPhase.Setup) setup(d) else unlock(d.unlockKey, "password")
    }

    /** Unlock screen: the recovery sheet. */
    suspend fun submitSheet(text: String) = guarded(interactive = true) {
        unlock(Keys.recoveryWrapKey(Keys.sheetSecret(text)), "recovery")
    }

    fun sheetSaved() { phase.value = KeyPhase.Ready }

    fun lock() {
        key = null; amk = null; secrets = null; pendingPassword = null; clubKeys = emptyMap(); warning.value = ""
        phase.value = KeyPhase.Off
    }

    private suspend fun fetchKey(): AccountKey? =
        try { api.call { api.keys.getAccountKey() }.also { key = it } } catch (e: ApiError) { if (e.code == "key_missing") null else throw e }

    private suspend fun setup(d: Keys.Derived) {
        val k = withContext(Dispatchers.Default) { Keys.newAccountKey(id16) }
        val rec = Keys.newRecoverySecret()
        val input = AccountKeyInput(
            1, b64(k.secrets.xPk), b64(k.secrets.sPk), b64(k.sig), b64(k.sealAmk),
            listOf(
                UnlockInput("password", "", b64(Keys.wrapAmk(d.unlockKey, k.amk, id16, "password"))),
                UnlockInput("recovery", "", b64(Keys.wrapAmk(Keys.recoveryWrapKey(rec), k.amk, id16, "recovery"))),
            ),
            b64(d.authKey),
        )
        key = api.call { api.keys.putAccountKey(input) }
        amk = k.amk; secrets = k.secrets
        phase.value = KeyPhase.Sheet(Keys.sheetText(rec))
    }

    private suspend fun unlock(wrapKey: ByteArray, method: String) {
        val k = key ?: fetchKey() ?: run { phase.value = KeyPhase.Setup; return }
        val row = k.unlocks.firstOrNull { it.method == method }
        // No such row (the password row is gone after a reset by e-mail): at login go on to the unlock screen, there say so.
        if (row == null) { if (phase.value == KeyPhase.Unlock) throw CryptoRefused("no $method row"); phase.value = KeyPhase.Unlock; return }
        // A wrong code or password fails the AEAD tag as a CryptoRefused: not a crash, the screen says «stimmt nicht».
        val opened = Keys.unwrapAmk(wrapKey, unb64(row.wrapped), id16, method, unb64(row.methodId))
        secrets = Keys.openAmkSeal(opened, unb64(k.sealAmk), k.suite, id16)
        amk = opened
        // After a reset by e-mail the password row is gone; a password the server accepted at login wraps amk again (`PUT /account/unlocks`).
        if (method == "recovery" && k.unlocks.none { it.method == "password" }) pendingPassword?.let { runCatching { api.call { api.keys.putUnlock(UnlockInput("password", "", b64(Keys.wrapAmk(it, opened, id16, "password")))) } } }
        pendingPassword = null
        phase.value = KeyPhase.Ready
    }

    /**
     * A failure of the key flow never loses the session. `interactive` (the unlock screen): the error goes back to the screen's own text.
     * Otherwise the app continues without keys and a banner says so, since nothing is encrypted yet.
     */
    private suspend fun guarded(interactive: Boolean, block: suspend () -> Unit) {
        try { withContext(Dispatchers.Default) { Sodium.init() }; block() }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            if (e is ApiError && e.code == "password_upgrade_required") {
                // The account still has the old password hash: ask for the reset mail and never send the password (ADR 0020 decision 2).
                warning.value = if (runCatching { api.call { api.auth.requestPasswordReset(RequestPasswordResetRequest(email)) } }.isSuccess) UPGRADE_MAIL else UPGRADE_RETRY
            } else {
                if (interactive) throw e
                warning.value = NOT_READY
            }
            phase.value = KeyPhase.Off
        }
    }

    /** Roster check, own-key check and the caller's wraps for the chosen club (spec §6.2 and §6.3); problems go to [warning], never to a crash. */
    suspend fun loadClub(clubId: String) {
        clubKeys = emptyMap(); warning.value = ""
        val s = secrets ?: return
        try {
            withContext(Dispatchers.Default) { Sodium.init() }
            val keys = api.call { api.keys.getClubKeys() }
            if (keys.scopes.isEmpty()) return // The club has no keys yet; a club_admin sets them up in the web.
            val raw = api.call { api.keys.getRoster(0) }.propertyEntries.map { RawEntry(it.seq, unb64(it.entry), unb64(it.sig), it.signerAccountId.toString()) }
            val club = uuidBytes(clubId)
            val roster = RosterCheck.verify(club, raw)
            val stored = prefs.getString(HEAD + clubId, null)?.split(":")
            if (stored != null && !RosterCheck.extends(roster, stored[0].toInt(), stored[1].hexToByteArray())) { warning.value = ROSTER_FORK; return }
            prefs.edit().putString(HEAD + clubId, "${roster.seq}:${roster.hashes.last().toHexString()}").apply()
            if (roster.ownKeyMismatch(accountId, s.xPk, s.sPk)) warning.value = OWN_KEY
            val opened = HashMap<Pair<Int, Int>, ByteArray>()
            for (w in keys.wraps.filter { it.accountId?.toString() == accountId }) {
                val sc = keys.scopes.firstOrNull { it.scope == w.scope }
                runCatching { Wraps.open(roster, w.signerAccountId.toString(), club, w.scope, w.epoch, sc?.epoch ?: 0, id16, unb64(w.wrapped), unb64(w.sig), s.xPk, s.xSk) }
                    .onSuccess { opened[w.scope to w.epoch] = it }
                    .onFailure { if (warning.value.isEmpty() && !(it is Wraps.FormerAdmin && sc?.rotate == true)) warning.value = WRAP_BAD }
            }
            clubKeys = opened
        } catch (e: CancellationException) { throw e }
        catch (e: ApiError) {
            // 403 (no club role) and network errors: nothing to check now; the next club change tries again.
        }
        catch (e: Exception) { warning.value = ROSTER_BAD }
    }

    private companion object {
        const val SEEN = "preloginSeen"
        const val HEAD = "rosterHead."
        const val ROSTER_BAD = "Die Mitgliederliste deines Vereins ist ungültig. Melde das bitte deinem Admin und gib keine Daten ein."
        const val ROSTER_FORK = "Die Mitgliederliste deines Vereins passt nicht zu der, die du zuletzt gesehen hast. Melde das bitte deinem Admin."
        const val OWN_KEY = "In der Mitgliederliste steht ein Schlüssel für dich, der nicht von diesem Gerät stammt. Melde das bitte deinem Admin."
        const val WRAP_BAD = "Ein Vereinsschlüssel stammt nicht von einem Admin und wird nicht verwendet."
        const val UPGRADE_MAIL = "Dein Konto braucht ein neues Passwort. Wir haben dir einen Link per E-Mail geschickt."
        const val UPGRADE_RETRY = "Dein Konto braucht ein neues Passwort. Wir konnten dir den Link nicht schicken. Melde dich später nochmals an."
        const val NOT_READY = "Die Verschlüsselung deines Kontos ist nicht bereit. Melde dich später nochmals an."
    }
}
