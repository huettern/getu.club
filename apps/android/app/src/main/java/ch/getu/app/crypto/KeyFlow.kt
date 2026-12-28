package ch.getu.app.crypto

import android.content.SharedPreferences
import ch.getu.api.models.AccountKey
import ch.getu.api.models.AccountKeyInput
import ch.getu.api.models.ChangePasswordRequest
import ch.getu.api.models.Me
import ch.getu.api.models.PasswordVerifier
import ch.getu.api.models.RequestPasswordResetRequest
import ch.getu.api.models.UnlockInput
import android.content.Context
import ch.getu.app.Api
import ch.getu.app.ApiError
import ch.getu.app.DeviceLock
import ch.getu.app.NoDeviceLock
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.util.UUID
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.DELETE
import retrofit2.http.Path
import retrofit2.http.Query

/** «Passwort ändern»: the old password does not open the account key, or there is no password row to open (reset by e-mail). */
class WrongPassword : Exception()
class RecoveryNeeded : Exception()

/** `POST /auth/prelogin` and the key login (`api/v2/crypto.yaml`). */
@Serializable data class PreloginRequest(val email: String)
@Serializable data class KdfParams(val salt: String, val opsLimit: Long, val memLimit: Long)
@Serializable data class KeyLoginRequest(val login: String, val authKey: String)
/** A grade save. No default on [expectedValueCt]: a null must go out, it means «no grade was there»; the generated model leaves it away. */
@Serializable data class ScoreSave(val id: String, val valueCt: String, val expectedValueCt: String?)

interface LaterApi {
    @POST("auth/prelogin") suspend fun prelogin(@Body r: PreloginRequest): Response<KdfParams>
    @POST("auth/session") suspend fun login(@Body r: KeyLoginRequest): Response<Me>
    @PUT("contests/{id}/entries/{personId}/scores/{discipline}") suspend fun putContestScore(@Path("id") id: UUID, @Path("personId") personId: UUID, @Path("discipline") discipline: String, @Body r: ScoreSave): Response<Unit>
    @DELETE("contests/{id}/entries/{personId}/scores/{discipline}") suspend fun clearContestScore(@Path("id") id: UUID, @Path("personId") personId: UUID, @Path("discipline") discipline: String, @Query("expectedValueCt") expected: String?): Response<Unit>
}

/** Where the account keys stand; the key screen shows for every phase that [blocks]. A failure of the key flow never blocks: it is a warning (see [KeyFlow.warning]). */
sealed interface KeyPhase {
    /** Old password flow (this device never saw `prelogin` answer), logged out, or the keys could not be opened this time. */
    data object Off : KeyPhase
    data object Checking : KeyPhase
    /** The account has no key yet and needs its password to set one up. */
    data object Setup : KeyPhase
    data object Unlock : KeyPhase
    /** Shown once after setup; [replaced] when the one before was never confirmed and no longer works. */
    data class Sheet(val text: String, val replaced: Boolean = false) : KeyPhase
    data object Ready : KeyPhase

    val blocks get() = this !is Off && this !is Ready
}

/**
 * Setup at login, unlock, recovery sheet and the club key check of crypto spec §4 and §6 (ADR 0020). No admin functions, they are web only.
 * Until this device has once seen `prelogin` answer, [login] returns null and the caller keeps the old password flow (ADR 0020 «Expand, migrate, contract»).
 * After a password unlock the person may let the phone hold `amk` behind [DeviceLock] (crypto spec §4.1, threat model T9).
 */
class KeyFlow(private val api: Api, private val prefs: SharedPreferences, private val device: DeviceLock = NoDeviceLock) {
    val phase = MutableStateFlow<KeyPhase>(KeyPhase.Off)

    /** Empty, or a German warning about the keys or the club roster; shown on every screen. */
    val warning = MutableStateFlow("")

    /** True while the app may ask whether to unlock with this phone from now on. */
    val offerDevice = MutableStateFlow(false)

    private val deviceSlot = "device.${api.baseUrl}"
    private val deviceDeclined = "deviceDeclined.${api.baseUrl}"

    /** Whether this phone holds a device unlock for this server. */
    val deviceOn = MutableStateFlow(prefs.contains(deviceSlot))

    /** A save that waits for the unlock: the dialog completes it with whether to go on. */
    val asking = MutableStateFlow<CompletableDeferred<Boolean>?>(null)

    /** Who is looking at which club, and where to say something that must outlive the asking screen; both set by the app. */
    var viewer: () -> Any? = { null }
    var say: (String) -> Unit = {}

    /** Club key by (scope, epoch) for the chosen club. */
    var clubKeys: Map<Pair<Int, Int>, ByteArray> = emptyMap()
        private set

    private var club = ByteArray(0)

    /** Current epoch per scope as `GET /club/keys` listed it at the last load; empty for a club without keys. */
    private var current: Map<Int, Int> = emptyMap()

    /** The club whose `GET /club/keys` answer (and, with keys, roster and wraps) was taken in; [seal] refuses for any other. */
    private var known: String? = null
    private var keyedAdmins = 0

    /** Counts [lock]: an answer that arrives after one belongs to the login that ended and is dropped. */
    private var generation = 0

    /** The account key could not be fetched; [retry] tries again. */
    private var unreached: Me? = null

    /** Scopes whose current epoch is below this device's epoch floor (ADR 0023): nothing of them is sealed or sent. */
    var readOnly: Set<Int> = emptySet()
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

    /** A login the server answered with `privacy_acceptance_required`: [restore] finishes it, without asking for the password again. */
    private var unaccepted: Keys.Derived? = null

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
        dropOthersDevice()
        pendingPassword = d.unlockKey
        enter(d)
        return me
    }

    private suspend fun enter(d: Keys.Derived) = guarded(interactive = false) {
        try { if (fetchKey() == null) setup(d) else unlock(d.unlockKey, "password") }
        catch (e: ApiError) { if (e.code == "privacy_acceptance_required") unaccepted = d; throw e }
    }

    /** The password proof for a request that asks for it again (account deletion). */
    suspend fun authKey(email: String, password: String): String {
        val p = prelogin(email) ?: throw Downgrade()
        return b64(derive(p, password).authKey)
    }

    /**
     * «Passwort ändern» (crypto spec §4.4): the account key is opened with the old password and goes to `PUT /account/password` wrapped under the new one, in the
     * request that carries the new verifier, so the server keeps the old pair or takes the new one. A wrong old password sends nothing.
     */
    suspend fun changePassword(login: String, accountId: String, oldPassword: String, newPassword: String) {
        val old = derive(prelogin(login) ?: throw Downgrade(), oldPassword)
        val id = uuidBytes(accountId)
        val row = api.call { api.keys.getAccountKey() }.unlocks.firstOrNull { it.method == "password" } ?: throw RecoveryNeeded()
        val opened = try { Keys.unwrapAmk(old.unlockKey, unb64(row.wrapped), id, "password") } catch (e: CryptoRefused) { throw WrongPassword() }
        val salt = Sodium.random(16)
        val d = withContext(Dispatchers.Default) { Keys.derive(newPassword, salt, MIN_OPS, MIN_MEM) }
        val verifier = PasswordVerifier(b64(salt), MIN_OPS.toInt(), MIN_MEM.toInt(), b64(d.authKey))
        api.call { api.keys.changePassword(ChangePasswordRequest(b64(old.authKey), verifier, b64(Keys.wrapAmk(d.unlockKey, opened, id, "password")))) }
        key = null // Its password row is the old one: the next unlock reads it again.
        disableDevice()
    }

    /** App start with a session: ask for the password or the sheet. */
    suspend fun restore(me: Me) {
        if (!newFlow) return
        accountId = me.accountId.toString()
        email = me.email.orEmpty()
        dropOthersDevice()
        unaccepted?.let { unaccepted = null; return enter(it) }
        phase.value = KeyPhase.Checking
        unreached = null
        val started = generation
        guarded(interactive = false) {
            try { val k = fetchKey(); if (started == generation) phase.value = if (k == null) KeyPhase.Setup else KeyPhase.Unlock }
            catch (e: ApiError) { if (started == generation && noAnswer(e)) unreached = me; throw e }
        }
    }

    /**
     * Fetches the account key again if [restore] got no answer. Quietly: [KeyPhase.Checking] would replace the page, and the unlock screen
     * comes only if nothing is [unsaved] by the time the answer is there.
     */
    suspend fun retry(unsaved: () -> Boolean) {
        if (unreached == null || unsaved()) return
        val started = generation
        val k = try { fetchKey() } catch (e: ApiError) { if (started == generation && !noAnswer(e)) unreached = null; return }
        if (started != generation || unsaved()) return
        unreached = null
        warning.value = ""
        phase.value = if (k == null) KeyPhase.Setup else KeyPhase.Unlock
    }

    private fun noAnswer(e: ApiError) = e.status == 0 || e.status >= 500

    /** Unlock screen and dialog: password (also sets the key up when the account has none). */
    suspend fun submitPassword(email: String, password: String) = guarded(interactive = true) {
        // Not over a page: a new recovery sheet would replace what was typed there.
        val renew = phase.value == KeyPhase.Unlock
        val d = derive(prelogin(email) ?: throw Downgrade(), password)
        if (phase.value == KeyPhase.Setup) setup(d) else unlock(d.unlockKey, "password", renew)
    }

    /** Unlock screen: the recovery sheet. */
    suspend fun submitSheet(text: String) = guarded(interactive = true) {
        unlock(Keys.recoveryWrapKey(Keys.sheetSecret(text)), "recovery")
    }

    fun sheetSaved() {
        prefs.edit().remove(SHEET_PENDING + accountId).commit()
        phase.value = KeyPhase.Ready
    }

    // ---- Device unlock ----

    /** The phone can hold `amk` now: it has a screen lock and the account key is open. */
    val canEnableDevice get() = device.available && amk != null

    /** The unlock screen offers the phone. */
    val deviceOffered get() = device.available && prefs.getString(deviceSlot, null)?.startsWith("$accountId:") == true

    /** Stores `amk` wrapped under a random key that only the phone's prompt releases; false when the person cancelled. */
    suspend fun enableDevice(context: Context): Boolean {
        val open = amk ?: return false
        val started = generation
        val wrapKey = Sodium.random(32)
        val sealed = device.seal(context, wrapKey) ?: return false
        if (started != generation) return false
        prefs.edit().putString(deviceSlot, "$accountId:${b64(Keys.wrapAmk(wrapKey, open, id16, "device"))}:${b64(sealed)}").apply()
        deviceOn.value = true
        offerDevice.value = false
        return true
    }

    fun declineDevice() {
        prefs.edit().putBoolean(deviceDeclined, true).apply()
        offerDevice.value = false
    }

    /** Switched off, logout, another account or a new password. */
    fun disableDevice() {
        device.clear()
        prefs.edit().remove(deviceSlot).remove(deviceDeclined).apply()
        deviceOn.value = false
        offerDevice.value = false
    }

    private fun dropOthersDevice() {
        val stored = prefs.getString(deviceSlot, null) ?: return
        if (!stored.startsWith("$accountId:")) disableDevice()
    }

    /** Unlock screen: the phone's prompt. A cancelled prompt leaves everything as it was. */
    suspend fun unlockDevice(context: Context) = guarded(interactive = true) {
        val (_, wrapped, sealed) = prefs.getString(deviceSlot, null)?.split(":") ?: return@guarded
        val started = generation
        try {
            val wrapKey = device.open(context, unb64(sealed)) ?: return@guarded
            val k = key ?: fetchKey() ?: throw CryptoRefused("no account key")
            if (started != generation) return@guarded
            open(k, Keys.unwrapAmk(wrapKey, unb64(wrapped), id16, "device"))
            finish(started, renew = true)
        } catch (e: CryptoRefused) { disableDevice(); throw e }
    }

    private fun offer() {
        if (device.available && !prefs.contains(deviceSlot) && !prefs.getBoolean(deviceDeclined, false)) offerDevice.value = true
    }

    fun lock() {
        generation++; offerDevice.value = false; asking.value?.complete(false); key = null; amk = null; secrets = null; pendingPassword = null; unaccepted = null; loadedClub = null; clubKeys = emptyMap(); current = emptyMap(); readOnly = emptySet(); known = null; unreached = null; warning.value = ""
        phase.value = KeyPhase.Off
    }

    private suspend fun fetchKey(): AccountKey? {
        val started = generation
        return try { api.call { api.keys.getAccountKey() }.also { if (started == generation) key = it } } catch (e: ApiError) { if (e.code == "key_missing") null else throw e }
    }

    private suspend fun setup(d: Keys.Derived) {
        val started = generation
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
        // Before the request: the app may be killed with the sheet on screen, and then the next unlock makes a new one.
        prefs.edit().putBoolean(SHEET_PENDING + accountId, true).commit()
        val put = api.call { api.keys.putAccountKey(input) }
        if (started != generation) return
        key = put
        amk = k.amk; secrets = k.secrets
        offer()
        phase.value = KeyPhase.Sheet(Keys.sheetText(rec))
    }

    private suspend fun unlock(wrapKey: ByteArray, method: String, renew: Boolean = true) {
        val started = generation
        val k = key ?: fetchKey() ?: run { if (started == generation) phase.value = KeyPhase.Setup; return }
        if (started != generation) return
        val row = k.unlocks.firstOrNull { it.method == method }
        // No such row (the password row is gone after a reset by e-mail): at login go on to the unlock screen, there say so.
        if (row == null) { if (phase.value == KeyPhase.Unlock) throw CryptoRefused("no $method row"); phase.value = KeyPhase.Unlock; return }
        // A wrong code or password fails the AEAD tag as a CryptoRefused: not a crash, the screen says «stimmt nicht».
        val opened = Keys.unwrapAmk(wrapKey, unb64(row.wrapped), id16, method, unb64(row.methodId))
        open(k, opened)
        // After a reset by e-mail the password row is gone; a password the server accepted at login wraps amk again (`PUT /account/unlocks`).
        if (method == "recovery" && k.unlocks.none { it.method == "password" }) pendingPassword?.let { runCatching { api.call { api.keys.putUnlock(UnlockInput("password", "", b64(Keys.wrapAmk(it, opened, id16, "password")))) } } }
        if (started != generation) return
        pendingPassword = null
        // Whoever typed the sheet has it.
        if (method == "recovery") prefs.edit().remove(SHEET_PENDING + accountId).commit()
        if (method == "password") offer()
        finish(started, renew)
    }

    private fun open(k: AccountKey, opened: ByteArray) {
        val mine = Keys.openAmkSeal(opened, unb64(k.sealAmk), k.suite, id16)
        // The published public keys must be the ones inside, signed by this account, as web and iOS check.
        if (!mine.xPk.contentEquals(unb64(k.xPk)) || !mine.sPk.contentEquals(unb64(k.sPk)) || !Sodium.verify(unb64(k.sig), Keys.selfSigMessage(id16, mine.xPk, mine.sPk), mine.sPk)) throw CryptoRefused("key mismatch")
        secrets = mine
        amk = opened
    }

    /** A recovery sheet that was shown but never confirmed is replaced by a new one, which is shown now; offline, the next unlock tries again. */
    private suspend fun finish(started: Int, renew: Boolean) {
        val open = amk
        if (renew && open != null && prefs.getBoolean(SHEET_PENDING + accountId, false)) {
            val rec = Keys.newRecoverySecret()
            val stored = runCatching { api.call { api.keys.putUnlock(UnlockInput("recovery", "", b64(Keys.wrapAmk(Keys.recoveryWrapKey(rec), open, id16, "recovery")))) } }.isSuccess
            if (started != generation) return
            if (stored) { phase.value = KeyPhase.Sheet(Keys.sheetText(rec), replaced = true); return }
        }
        phase.value = KeyPhase.Ready
    }

    /**
     * A failure of the key flow never loses the session. `interactive` (the unlock screen): the error goes back to the screen's own text.
     * Otherwise the app continues without keys and a banner says so, since nothing is encrypted yet.
     */
    private suspend fun guarded(interactive: Boolean, block: suspend () -> Unit) {
        val started = generation
        try { withContext(Dispatchers.Default) { Sodium.init() }; block() }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            if (started != generation) { if (interactive) throw e else return }
            if (e is ApiError && e.code == "password_upgrade_required") {
                // The account still has the old password hash: ask for the reset mail and never send the password (ADR 0020 decision 2).
                warning.value = if (runCatching { api.call { api.auth.requestPasswordReset(RequestPasswordResetRequest(email)) } }.isSuccess) UPGRADE_MAIL else UPGRADE_RETRY
            } else {
                if (interactive) throw e
                // Not a failure: the agreement screen comes first.
                if (!(e is ApiError && e.code == "privacy_acceptance_required")) warning.value = NOT_READY
            }
            if (started == generation) phase.value = KeyPhase.Off
        }
    }

    /** The chosen club, set together with `me`, before a screen of it loads. */
    var chosenClub: String? = null
        set(v) { if (field != v) { field = v; loadedClub = null } }
    private var loadedClub: String? = null
    private val loading = Mutex()

    /**
     * Returns once the chosen club's keys are loaded, loading them if nobody has yet: a screen that asks first after an unlock or a club change would
     * else show every sealed name as unreadable. Without an unlocked key it only asks whether the club has keys at all. A load without an answer is tried again.
     */
    suspend fun clubLoaded() = loading.withLock {
        val id = chosenClub
        val s = secrets
        if (id == null) return@withLock
        if (phase.value != KeyPhase.Ready || s == null) {
            val started = generation
            if (!newFlow || known == id) return@withLock
            val k = runCatching { api.call { api.keys.getClubKeys() } }.getOrNull() ?: return@withLock
            // Without keys in the club, or none wrapped to this account (nobody released it yet), unlocking changes nothing: [seal] answers without asking.
            if ((k.scopes.isEmpty() || k.wraps.none { it.accountId?.toString() == accountId }) && chosenClub == id && started == generation) {
                current = k.scopes.associate { it.scope to it.epoch }; keyedAdmins = k.keyedAdmins; known = id
            }
            return@withLock
        }
        if (id == loadedClub) return@withLock
        if (openClub(id, s) && secrets === s) loadedClub = id
    }

    /** Roster check, own-key check and the caller's wraps for a club (spec §6.2 and §6.3); problems go to [warning], never to a crash. A [lock] meanwhile leaves nothing behind. */
    private suspend fun openClub(clubId: String, s: AccountSecrets): Boolean {
        clubKeys = emptyMap(); current = emptyMap(); readOnly = emptySet(); known = null; warning.value = ""
        val started = generation
        try {
            withContext(Dispatchers.Default) { Sodium.init() }
            var keys = api.call { api.keys.getClubKeys() }
            if (started != generation) return false
            if (keys.scopes.isEmpty()) { known = clubId; return true } // The club has no keys yet; a club_admin sets them up in the web.
            val raw = api.call { api.keys.getRoster(0) }.propertyEntries.map { RawEntry(it.seq, unb64(it.entry), unb64(it.sig), it.signerAccountId.toString()) }
            if (secrets !== s) return false
            club = uuidBytes(clubId)
            val roster = RosterCheck.verify(club, raw)
            val stored = prefs.getString(HEAD + clubId, null)?.split(":")
            if (stored != null && !RosterCheck.extends(roster, stored[0].toInt(), stored[1].hexToByteArray())) { warning.value = ROSTER_FORK; return true }
            prefs.edit().putString(HEAD + clubId, "${roster.seq}:${roster.hashes.last().toHexString()}").apply()
            if (roster.ownKeyMismatch(accountId, s.xPk, s.sPk)) warning.value = OWN_KEY
            var opened = openWraps(keys, roster, s)
            if (secrets !== s) return false
            raiseFloor(clubId, keys, opened)
            // A rotation can land between the server's two queries: below the floor, read once more before the scope goes read-only (ADR 0023).
            if (below(clubId, keys).isNotEmpty()) { keys = api.call { api.keys.getClubKeys() }; opened = openWraps(keys, roster, s); if (secrets !== s) return false; raiseFloor(clubId, keys, opened) }
            current = keys.scopes.associate { it.scope to it.epoch }
            readOnly = below(clubId, keys)
            if (readOnly.isNotEmpty()) warning.value = FLOOR_BANNER
            clubKeys = opened
            keyedAdmins = keys.keyedAdmins
            known = clubId
        } catch (e: CancellationException) { throw e }
        catch (e: ApiError) {
            if (started != generation) return false
            // 403 (no club role) is final until the club changes; anything else is tried again by the next [clubLoaded].
            if (e.status == 403) return true
            warning.value = LOAD_FAILED
            return false
        }
        catch (e: Exception) { if (started == generation) warning.value = ROSTER_BAD }
        return true
    }

    private fun openWraps(keys: ch.getu.api.models.ClubKeys, roster: Roster, s: AccountSecrets): Map<Pair<Int, Int>, ByteArray> {
        val opened = HashMap<Pair<Int, Int>, ByteArray>()
        for (w in keys.wraps.filter { it.accountId?.toString() == accountId }) {
            val sc = keys.scopes.firstOrNull { it.scope == w.scope }
            runCatching { Wraps.open(roster, w.signerAccountId.toString(), club, w.scope, w.epoch, sc?.epoch ?: 0, id16, unb64(w.wrapped), unb64(w.sig), s.xPk, s.xSk) }
                .onSuccess { opened[w.scope to w.epoch] = it }
                .onFailure { if (warning.value.isEmpty() && !(it is Wraps.FormerAdmin && sc?.rotate == true)) warning.value = WRAP_BAD }
        }
        return opened
    }

    private fun floor(clubId: String, scope: Int) = prefs.getInt("$FLOOR$clubId.$scope", 0)

    /** Only a wrap of the first rule (scope 1 to 3, epoch at or above the current one: a current admin signed it) raises the floor; stored before any key is used. */
    private fun raiseFloor(clubId: String, keys: ch.getu.api.models.ClubKeys, opened: Map<Pair<Int, Int>, ByteArray>) {
        for (sc in keys.scopes.filter { it.scope in 1..3 }) {
            val top = opened.keys.filter { it.first == sc.scope && it.second >= sc.epoch }.maxOfOrNull { it.second } ?: continue
            if (top > floor(clubId, sc.scope)) prefs.edit().putInt("$FLOOR$clubId.${sc.scope}", top).commit()
        }
    }

    private fun below(clubId: String, keys: ch.getu.api.models.ClubKeys) = keys.scopes.filter { it.scope in 1..3 && it.epoch < floor(clubId, it.scope) }.map { it.scope }.toSet()

    /**
     * The envelope of [value] for a row of [f], opened again with the same key and `ad` before it is returned (spec §6.4); null while this device has no key for
     * the club has no key for the scope, and for `people` and `js` while the server still refuses them: the caller then sends the plaintext alone.
     * A read-only scope throws [ReadOnlyScope], a locked account key [KeysLocked], keys that did not load [KeysNotLoaded], a key not released to this
     * account [NotReleased]: nothing is sent.
     */
    fun seal(f: Field, rowId: UUID, value: String): String? {
        if (f.scope in readOnly) throw ReadOnlyScope()
        // Without `prelogin` there are no keys anywhere.
        if (newFlow && (known == null || known != chosenClub)) throw if (phase.value == KeyPhase.Ready) KeysNotLoaded() else KeysLocked()
        if (f.scope >= 2 && keyedAdmins < 2) return null
        val epoch = current[f.scope] ?: return null
        val key = clubKeys[f.scope to epoch] ?: throw NotReleased()
        val env = Fields.seal(f, key, epoch, club, uuidBytes(rowId.toString()), value)
        check(open(f, rowId, b64(env)) == value) { "sealed value does not open" }
        return b64(env)
    }

    /**
     * Runs [block], which seals. Where that needs the account key unlocked first, the person is asked over the page they are on, so that what they typed
     * stays, and the block runs again; giving up throws [KeysLocked]. [block] sends nothing before its last [seal].
     */
    suspend fun <T> unlocking(block: suspend () -> T): T {
        // A key that was rotated since the club was opened: the wraps are read once more before the save.
        if (clubKeys.keys.any { (scope, _) -> current[scope].let { it != null && (scope to it) !in clubKeys } }) loadedClub = null
        clubLoaded() // A load that got no answer is tried again.
        val before = viewer()
        return try { block() } catch (e: KeysLocked) {
            val answer = CompletableDeferred<Boolean>()
            asking.value?.complete(false)
            asking.value = answer
            // The screen that asked may be gone with its view, so the sentence does not depend on it.
            val go = try { answer.await() } finally {
                if (asking.value === answer) asking.value = null
                if (viewer().let { it != null && it != before }) say(ViewChanged().text)
            }
            if (viewer().let { it != null && it != before }) throw ViewChanged()
            if (!go) throw e
            clubLoaded()
            block()
        }
    }

    /** The value of an envelope read from the server, or [CryptoRefused]: the field then shows as an error, never the plaintext. */
    fun open(f: Field, rowId: UUID, ct: String): String =
        Fields.open(f, { sc, ep -> clubKeys[sc to ep] }, club, uuidBytes(rowId.toString()), unb64(ct))

    /** [open] where a readable value is wanted: the opened text, the plaintext where the server sent no envelope, [UNREADABLE] where it does not open. */
    fun shown(f: Field, rowId: UUID?, ct: String?, plain: String): String =
        if (ct == null || rowId == null) plain else try { open(f, rowId, ct) } catch (e: Exception) { UNREADABLE }

    private companion object {
        const val SEEN = "preloginSeen"
        const val SHEET_PENDING = "sheetPending."
        const val HEAD = "rosterHead."
        const val FLOOR = "epochFloor."
        const val FLOOR_BANNER = "Der Server bietet für deinen Verein einen älteren Schlüssel an, als dieses Gerät schon kannte. Du kannst lesen, aber nichts Verschlüsseltes speichern. Ein Admin kann das in der Web-App mit «Schlüssel erneuern» beheben."
        const val LOAD_FAILED = "Die Schlüssel deines Vereins konnten nicht geladen werden. Prüfe deine Verbindung."
        const val ROSTER_BAD = "Die Mitgliederliste deines Vereins ist ungültig. Melde das bitte deinem Admin und gib keine Daten ein."
        const val ROSTER_FORK = "Die Mitgliederliste deines Vereins passt nicht zu der, die du zuletzt gesehen hast. Melde das bitte deinem Admin."
        const val OWN_KEY = "In der Mitgliederliste steht ein Schlüssel für dich, der nicht von diesem Gerät stammt. Melde das bitte deinem Admin."
        const val WRAP_BAD = "Ein Vereinsschlüssel stammt nicht von einem Admin und wird nicht verwendet."
        const val UPGRADE_MAIL = "Dein Konto braucht ein neues Passwort. Wir haben dir einen Link per E-Mail geschickt."
        const val UPGRADE_RETRY = "Dein Konto braucht ein neues Passwort. Wir konnten dir den Link nicht schicken. Melde dich später nochmals an."
        const val NOT_READY = "Die Verschlüsselung deines Kontos ist nicht bereit. Melde dich später nochmals an."
    }
}
