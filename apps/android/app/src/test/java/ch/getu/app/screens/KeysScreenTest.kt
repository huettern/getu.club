package ch.getu.app.screens

import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import ch.getu.app.GetuApp
import ch.getu.app.crypto.AccountSecrets
import ch.getu.app.crypto.Keys
import ch.getu.app.crypto.MIN_MEM
import ch.getu.app.crypto.Sodium
import ch.getu.app.crypto.b64
import ch.getu.app.crypto.bytesUuid
import ch.getu.app.crypto.uuidBytes
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** ADR 0020: keys at login, unlock and the roster check, against the fake server (the key routes and `prelogin` are in `api/v2/crypto.yaml`). */
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
class KeysScreenTest : ScreenTest() {
    private val me = Json.parseToJsonElement(GET_ME).jsonObject
    private val accountId = me.getValue("accountId").jsonPrimitive.content
    private val salt = ByteArray(16) { it.toByte() }
    private val amk = ByteArray(32) { (it + 1).toByte() }
    private val secrets by lazy { AccountSecrets(Sodium.boxKeypair(ByteArray(32) { 7 }).second, ByteArray(32) { 9 }) }
    private val recovery = ByteArray(32) { (it + 40).toByte() }
    private var clubId = ""
    private var clubKeys = ""
    private var lockedKey = ""

    // The test itself builds keys (accountKeyJson) before the app starts, so it needs libsodium first; the app inits its own in the flow.
    init { runBlocking { Sodium.init() } }

    /** The phone's prompt: [cancel] stands for a person who closes it. */
    private val phone = object : ch.getu.app.DeviceLock {
        override var available = true
        var cancel = false
        override suspend fun seal(context: android.content.Context, plain: ByteArray) = if (cancel) null else plain.reversedArray()
        override suspend fun open(context: android.content.Context, sealed: ByteArray) = if (cancel) null else sealed.reversedArray()
        override fun clear() {}
    }

    override fun stubs() {
        GetuApp.keys = ch.getu.app.crypto.KeyFlow(GetuApp.api, GetuApp.prefs, phone.also { it.available = testName.startsWith("device") })
        if (testName == "deviceRowOfAnotherAccountIsDropped") GetuApp.prefs.edit().putString("device.${GetuApp.api.baseUrl}", "someone-else:AA:AA").apply()
        if (testName.startsWith("anUnconfirmedSheet")) GetuApp.prefs.edit().putBoolean("sheetPending.$accountId", true).apply()
        GetuApp.prefs.edit().putBoolean("preloginSeen", testName != "withoutPreloginNothingIsSentAndThePasswordNeverLeaves").apply()
        if (testName == "withoutPreloginNothingIsSentAndThePasswordNeverLeaves") return server.problem("GET", "/me", 401, "unauthenticated")
        restoreStubs()
        if (testName.startsWith("login") || testName.startsWith("prelogin") || testName == "aKeyErrorAfterLoginDoesNotBlockTheApp") server.problem("GET", "/me", 401, "unauthenticated")
        prelogin(3)
        if (testName.startsWith("login") || testName == "aKeyErrorAfterLoginDoesNotBlockTheApp") server.on("POST", "/auth/session", GET_ME)
    }


    // The app reads these at start-up, so they exist before the activity does (see `ScreenTest.stubs`).
    private fun restoreStubs() = when (testName) {
        "unlockWithThePassword", "coldStartUnlocksWithThePassword", "acceptingReloadsTheClubKeys", "deviceUnlockIsOfferedOnceAndThenOpensTheApp", "deviceRowOfAnotherAccountIsDropped",
        "deviceOfferCanBeRefused", "anUnconfirmedSheetIsReplacedAtTheNextUnlock", "anUnconfirmedSheetStaysPendingWithoutAnAnswer" -> server.on("GET", "/account/key", accountKeyJson())
        "aPublishedKeyThatIsNotTheSealedOneIsRefused" -> server.on("GET", "/account/key", accountKeyJson().replace(b64(secrets.xPk), b64(Sodium.boxKeypair(ByteArray(32) { 5 }).second.let { AccountSecrets(it, ByteArray(32) { 6 }).xPk })))
        "aRetryNeverReplacesUnsavedWork", "aLockedSaveAsksForTheUnlockAndGoesOn" -> server.problem("GET", "/account/key", 500, "internal")
        "aLockWhileTheAccountKeyLoadsLeavesNothingBehind" -> server.on("GET", "/account/key", "{}", 500, delayMs = 1_000)
        "unlockWithTheRecoverySheet" -> server.on("GET", "/account/key", accountKeyJson(withPassword = false))
        "accountWithoutKeyIsAskedForThePasswordOnce" -> {
            server.problem("GET", "/account/key", 404, "key_missing")
            server.on("PUT", "/account/key", accountKeyJson())
        }
        "rosterWarnsAboutAKeyThatIsNotOurs", "rosterWithAMalformedEntryWarns", "emptyRosterWarns", "theFloorRisesFromAFirstRuleWrapOnly", "aCurrentEpochBelowTheFloorIsReadOnlyAfterOneReload", "aLockDuringTheClubLoadKeepsNoKey",
        "peopleFieldsStayPlainUntilTwoAdminsHoldKeys", "keysThatDidNotLoadSealNothingUntilALaterLoadWorks",
        "aKeyNotReleasedSealsNothing", "aLockedAttendanceSaveReadsTheDayAgainAndSeals", "aLockedPersonNobodyReleasedIsNotAsked" -> {
            // The member of the vectors: roster entry 5 lists another key than the one this device holds, but the wrap to the rotated key is ours.
            val v = Json.parseToJsonElement(javaClass.classLoader!!.getResource("keys.json")!!.readText()).jsonObject
            val ros = v.getValue("club_roster").jsonObject
            val entries = ros.getValue("entries").jsonArray.map { it.jsonObject }
            val ids = entries.associate { it.getValue("entry").jsonObject.let { e -> e["s_pk"]?.jsonPrimitive?.content to e.getValue("account_id").jsonPrimitive.content } }
            val member = entries[3].getValue("entry").jsonObject.getValue("account_id").jsonPrimitive.content
            val club = bytesUuid(ros.getValue("club_id").jsonPrimitive.content.hexToByteArray())
            clubId = club
            if (testName == "aCurrentEpochBelowTheFloorIsReadOnlyAfterOneReload") GetuApp.prefs.edit().putInt("epochFloor.$club.2", 2).commit()
            val wrap = v.getValue("club_key_wrap").jsonArray.map { it.jsonObject }.first { it.getValue("name").jsonPrimitive.content == "wrap_member" }
            val rotated = Sodium.boxKeypair(wrap.getValue("recipient_x_seed").jsonPrimitive.content.hexToByteArray()).second
            val mine = AccountSecrets(rotated, ByteArray(32) { 9 })
            val myMe = GET_ME.replace(accountId, member).replace("00000000-0000-4000-8000-0000000000c1", club)
            server.on("GET", "/me", myMe)
            server.on("GET", "/account/key", accountKeyJson(id = member, sec = mine))
            if (testName.startsWith("aLocked")) { server.problem("GET", "/account/key", 500, "internal"); lockedKey = accountKeyJson(id = member, sec = mine) }
            clubKeys = buildJsonObject {
                put("keyedAdmins", if (testName.startsWith("peopleFields")) 1 else 2)
                put("scopes", buildJsonArray { add(buildJsonObject { put("scope", 2); put("epoch", 1); put("rotate", false) }) })
                put("wraps", buildJsonArray { add(buildJsonObject {
                    put("scope", 2); put("epoch", 1); put("accountId", if (testName == "aKeyNotReleasedSealsNothing" || testName == "aLockedPersonNobodyReleasedIsNotAsked") accountId else member); put("wrapped", b64(wrap.getValue("wrapped").jsonPrimitive.content.hexToByteArray()))
                    put("signerAccountId", ids.getValue(wrap.getValue("signer_pk").jsonPrimitive.content)); put("sig", b64(wrap.getValue("sig").jsonPrimitive.content.hexToByteArray()))
                }) })
            }.toString()
            if (testName.startsWith("keysThatDidNotLoad")) server.problem("GET", "/club/keys", 500, "internal") else server.on("GET", "/club/keys", clubKeys)
            server.on("GET", "/club/roster", buildJsonObject {
                put("todo", buildJsonArray { })
                put("entries", buildJsonArray { entries.take(if (testName == "emptyRosterWarns") 0 else 5).forEachIndexed { i, c -> add(buildJsonObject {
                    val entry = c.getValue("canonical").jsonPrimitive.content.hexToByteArray()
                    put("seq", i + 1); put("entry", b64(if (testName == "rosterWithAMalformedEntryWarns" && i == 1) """{"seq":1e0,"kind":["x"]}""".toByteArray() else entry)); put("sig", b64(c.getValue("sig").jsonPrimitive.content.hexToByteArray()))
                    put("signerAccountId", ids.getValue(c.getValue("signer_pk").jsonPrimitive.content)); put("createdAt", "2026-01-01T10:00:00Z")
                }) } })
            }.toString(), delayMs = if (testName == "aLockDuringTheClubLoadKeepsNoKey") 1_000 else 0)
        }
        else -> Unit
    }

    private fun prelogin(ops: Long) = server.on("POST", "/auth/prelogin", """{"salt":"${b64(salt)}","opsLimit":$ops,"memLimit":$MIN_MEM}""")

    private fun accountKeyJson(withPassword: Boolean = true, id: String = accountId, sec: AccountSecrets = secrets) = buildJsonObject {
        val idBytes = uuidBytes(id)
        put("suite", 1)
        put("xPk", b64(sec.xPk)); put("sPk", b64(sec.sPk)); put("sig", b64(Sodium.sign(Keys.selfSigMessage(idBytes, sec.xPk, sec.sPk), sec.sSk)))
        put("sealAmk", b64(Keys.sealAmk(amk, sec, idBytes)))
        put("createdAt", "2026-01-01T00:00:00Z")
        put("unlocks", buildJsonArray {
            val d = Keys.derive("geheim", salt, 3, MIN_MEM)
            if (withPassword) add(unlock("password", Keys.wrapAmk(d.unlockKey, amk, idBytes, "password")))
            add(unlock("recovery", Keys.wrapAmk(Keys.recoveryWrapKey(recovery), amk, idBytes, "recovery")))
        })
    }.toString()

    private fun unlock(method: String, wrapped: ByteArray) = buildJsonObject {
        put("id", "00000000-0000-4000-8000-0000000000a1"); put("method", method); put("methodId", ""); put("wrapped", b64(wrapped)); put("createdAt", "2026-01-01T00:00:00Z")
    }

    private fun login() { text("E-Mail").performTextInput("lea@example.org"); text("Passwort").performTextInput("geheim"); tap("Anmelden") }

    @Test fun withoutPreloginNothingIsSentAndThePasswordNeverLeaves() {
        waitFor("Anmelden")
        login()
        waitFor("Anmelden hat nicht geklappt. Versuche es nochmals.")
        assertEquals(1, server.sent("POST", "/auth/prelogin").size)
        assertTrue(server.sent("POST", "/auth/session").isEmpty())
        assertFalse(GetuApp.keys.newFlow)
    }

    @Test fun loginSetsTheKeyUpAndShowsTheSheetOnce() {
        server.problem("GET", "/account/key", 404, "key_missing")
        server.on("PUT", "/account/key", accountKeyJson())
        waitFor("Anmelden")
        login()
        waitFor("Bewahre dieses Blatt sicher auf")
        assertEquals(1, server.sent("POST", "/auth/prelogin").size)
        val login = bodyOf(server.sent("POST", "/auth/session")[0])
        assertEquals(setOf("login", "authKey"), login.keys)
        val put = bodyOf(server.sent("PUT", "/account/key")[0])
        assertEquals(listOf("password", "recovery"), put.getValue("unlocks").jsonArray.map { it.jsonObject.getValue("method").jsonPrimitive.content })
        assertEquals(login.getValue("authKey").jsonPrimitive.content, put.getValue("currentAuthKey").jsonPrimitive.content)
        tap("Ich habe das Blatt gesichert")
        waitFor("Hoi Lea")
    }

    @Test fun loginUnlocksWithThePasswordRow() {
        server.on("GET", "/account/key", accountKeyJson())
        waitFor("Anmelden")
        login()
        waitFor("Hoi Lea")
        assertTrue(server.sent("PUT", "/account/key").isEmpty())
        assertEquals(1, server.sent("POST", "/auth/prelogin").size)
    }

    @Test fun preloginBelowTheFloorIsRefusedAndNothingIsSent() {
        prelogin(2)
        waitFor("Anmelden")
        login()
        waitFor("Der Server verlangt schwächere Schutzeinstellungen", substring = true)
        assertTrue(server.sent("POST", "/auth/session").isEmpty())
    }

    @Test fun preloginAboveTheCapIsRefused() {
        prelogin(13)
        waitFor("Anmelden")
        login()
        waitFor("Der Server verlangt schwächere Schutzeinstellungen", substring = true)
        assertTrue(server.sent("POST", "/auth/session").isEmpty())
    }

    @Test fun coldStartUnlocksWithThePassword() {
        waitFor("Entsperren")
        type("Passwort", "geheim")
        tap("Mit Passwort entsperren")
        waitFor("Hoi Lea")
        assertEquals(1, server.sent("POST", "/auth/prelogin").size)
    }

    /** The agreement can change between the unlock and the load of the club keys. */
    @Test fun acceptingReloadsTheClubKeys() {
        server.problem("GET", "/club/keys", 403, "privacy_acceptance_required")
        server.on("GET", "/me/privacy", """{"current":"2.0","accepted":"1.0"}""")
        server.on("PUT", "/me/privacy", "", 204)
        waitFor("Entsperren")
        type("Passwort", "geheim")
        tap("Mit Passwort entsperren")
        tap("Ich stimme der Datenschutzvereinbarung zu.")
        val before = server.sent("GET", "/club/keys").size
        server.problem("GET", "/club/keys", 404, "not_found")
        tap("Einverstanden")
        waitFor("Hoi Lea")
        // The reload goes out on its own: the start page does not wait for it.
        compose.waitUntil(10_000) { server.sent("GET", "/club/keys").size > before }
    }

    @Test fun unlockWithThePassword() {
        waitFor("Entsperren")
        type("Passwort", "falsch")
        tap("Mit Passwort entsperren")
        waitFor("Das Passwort stimmt nicht.", substring = true)
    }

    @Test fun unlockWithTheRecoverySheet() {
        waitFor("Entsperren")
        // A password that no server checked must not become the password row (the account has none after a reset).
        type("Passwort", "falsch")
        tap("Mit Passwort entsperren")
        type("Wiederherstellungsblatt", "KEINCODE")
        // The password attempt above is still deriving while the button is disabled.
        compose.waitUntilAtLeastOneExists(androidx.compose.ui.test.hasText("Mit Wiederherstellungsblatt entsperren") and androidx.compose.ui.test.isEnabled(), 20_000)
        tap("Mit Wiederherstellungsblatt entsperren")
        waitFor("Das Wiederherstellungsblatt stimmt nicht.", substring = true)
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Wiederherstellungsblatt")).performTextClearance()
        type("Wiederherstellungsblatt", Keys.sheetText(recovery).lowercase())
        tap("Mit Wiederherstellungsblatt entsperren")
        waitFor("Hoi Lea")
        assertTrue(server.sent("PUT", "/account/unlocks").isEmpty())
    }

    @Test fun preloginGoneAfterSeenSendsNoPassword() {
        server.problem("POST", "/auth/prelogin", 404, "not_found")
        waitFor("Anmelden")
        login()
        waitFor("Der Server bietet die sichere Anmeldung nicht mehr an.", substring = true)
        assertTrue(server.sent("POST", "/auth/session").isEmpty())
    }

    @Test fun loginWithAnOldPasswordAccountAsksForTheResetMail() {
        server.problem("GET", "/account/key", 404, "key_missing")
        server.problem("PUT", "/account/key", 409, "password_upgrade_required")
        server.on("POST", "/auth/password-reset", "{}", 204)
        waitFor("Anmelden")
        login()
        waitFor("Dein Konto braucht ein neues Passwort.", substring = true)
        waitFor("Hoi Lea")
        assertEquals(1, server.sent("POST", "/auth/password-reset").size)
    }

    @Test fun aKeyErrorAfterLoginDoesNotBlockTheApp() {
        server.problem("GET", "/account/key", 500, "internal")
        waitFor("Anmelden")
        login()
        waitFor("Hoi Lea")
        waitFor("Die Verschlüsselung deines Kontos ist nicht bereit.", substring = true)
    }

    @Test fun accountWithoutKeyIsAskedForThePasswordOnce() {
        waitFor("Schlüssel einrichten")
        type("Passwort", "geheim")
        tap("Einrichten")
        waitFor("Bewahre dieses Blatt sicher auf")
        assertEquals(1, server.sent("PUT", "/account/key").size)
    }

    @Test fun loginWithoutPasswordRowThenSheetPutsThePasswordRowOnce() {
        server.on("GET", "/account/key", accountKeyJson(withPassword = false))
        server.on("PUT", "/account/unlocks", unlock("password", ByteArray(1)).toString())
        waitFor("Anmelden")
        login()
        waitFor("Entsperren")
        type("Wiederherstellungsblatt", Keys.sheetText(recovery))
        tap("Mit Wiederherstellungsblatt entsperren")
        waitFor("Hoi Lea")
        assertEquals(1, server.sent("PUT", "/account/unlocks").size)
    }

    private fun unlockAtStart() { waitFor("Entsperren"); type("Passwort", "geheim"); tap("Mit Passwort entsperren") }

    @Test fun rosterWarnsAboutAKeyThatIsNotOurs() {
        unlockAtStart()
        waitFor("In der Mitgliederliste steht ein Schlüssel für dich", substring = true)
        val ck = Json.parseToJsonElement(javaClass.classLoader!!.getResource("keys.json")!!.readText()).jsonObject.getValue("club_key_wrap").jsonArray.map { it.jsonObject }
            .first { it.getValue("name").jsonPrimitive.content == "wrap_member" }.getValue("ck").jsonPrimitive.content
        assertArrayEquals(ck.hexToByteArray(), GetuApp.keys.clubKeys[2 to 1])
    }

    @Test fun rosterWithAMalformedEntryWarns() {
        unlockAtStart()
        waitFor("Die Mitgliederliste deines Vereins ist ungültig.", substring = true)
    }

    @Test fun emptyRosterWarns() {
        unlockAtStart()
        waitFor("Die Mitgliederliste deines Vereins ist ungültig.", substring = true)
    }

    private val bannerStart = "Der Server bietet für deinen Verein einen älteren Schlüssel an"

    // ADR 0023: the floor comes from a wrap of the first rule (a current admin's, at the current epoch) and seals work above it.
    @Test fun theFloorRisesFromAFirstRuleWrapOnly() {
        unlockAtStart()
        waitFor("In der Mitgliederliste steht ein Schlüssel für dich", substring = true)
        assertEquals(1, GetuApp.prefs.getInt("epochFloor.$clubId.2", 0))
        assertEquals(0, GetuApp.prefs.getInt("epochFloor.$clubId.1", 0))
        assertTrue(GetuApp.keys.readOnly.isEmpty())
        val row = java.util.UUID.randomUUID()
        val ct = GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, row, "[]")!!
        assertEquals("[]", GetuApp.keys.open(ch.getu.app.crypto.Fields.PRESENT, row, ct))
        assertTrue(GetuApp.keys.seal(ch.getu.app.crypto.Fields.LIST_NAME, row, "x") == null) // no key for the club scope
    }

    @Test fun aCurrentEpochBelowTheFloorIsReadOnlyAfterOneReload() {
        unlockAtStart()
        waitFor(bannerStart, substring = true)
        assertEquals(setOf(2), GetuApp.keys.readOnly)
        assertEquals(2, server.sent("GET", "/club/keys").size)
        assertEquals(2, GetuApp.prefs.getInt("epochFloor.$clubId.2", 0)) // never lowered
        org.junit.Assert.assertThrows(ch.getu.app.crypto.ReadOnlyScope::class.java) { GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, java.util.UUID.randomUUID(), "[]") }
    }

    @Test fun peopleFieldsStayPlainUntilTwoAdminsHoldKeys() {
        unlockAtStart()
        waitFor("In der Mitgliederliste steht ein Schlüssel für dich", substring = true)
        assertTrue(GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, java.util.UUID.randomUUID(), "[]") == null)
    }

    @Test fun keysThatDidNotLoadSealNothingUntilALaterLoadWorks() {
        unlockAtStart()
        waitFor("Die Schlüssel deines Vereins konnten nicht geladen werden", substring = true)
        val row = java.util.UUID.randomUUID()
        org.junit.Assert.assertThrows(ch.getu.app.crypto.KeysNotLoaded::class.java) { GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, row, "[]") }
        server.on("GET", "/club/keys", clubKeys)
        runBlocking { GetuApp.keys.clubLoaded() }
        assertTrue(GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, row, "[]") != null)
    }

    @Test fun aPublishedKeyThatIsNotTheSealedOneIsRefused() {
        unlockAtStart()
        waitFor("Das Passwort stimmt nicht.", substring = true)
    }

    @Test fun aRetryNeverReplacesUnsavedWork() {
        waitFor("Hoi Lea")
        val app = androidx.lifecycle.ViewModelProvider(compose.activity)[ch.getu.app.AppViewModel::class.java]
        server.on("GET", "/account/key", accountKeyJson(), delayMs = 1_000)
        val asked = server.sent("GET", "/account/key").size
        // A grade typed while the retry is on its way.
        compose.runOnUiThread { app.resume() }
        compose.waitUntil(10_000) { compose.waitForIdle(); server.sent("GET", "/account/key").size > asked }
        compose.runOnUiThread { ch.getu.app.openGrades += ch.getu.app.ContestViewModel().apply { edit("a|b", "9") } }
        settle()
        assertEquals(ch.getu.app.crypto.KeyPhase.Off, GetuApp.keys.phase.value)
        compose.runOnUiThread { ch.getu.app.openGrades.clear(); app.resume() }
        waitFor("Entsperren")
    }

    @Test fun aLockWhileTheAccountKeyLoadsLeavesNothingBehind() {
        compose.waitUntil(10_000) { compose.waitForIdle(); server.sent("GET", "/account/key").isNotEmpty() }
        GetuApp.keys.lock()
        settle()
        assertEquals("", GetuApp.keys.warning.value)
        runBlocking { GetuApp.keys.retry { false } }
        assertEquals(1, server.sent("GET", "/account/key").size)
    }

    /** Lets a delayed answer arrive and be handled. */
    private fun settle() = repeat(20) { Thread.sleep(100); compose.waitForIdle() }

    @Test fun aLockDuringTheClubLoadKeepsNoKey() {
        unlockAtStart()
        // The roster answers late, so the load is still running. `waitForIdle` lets the flow go on between the requests.
        compose.waitUntil(10_000) { compose.waitForIdle(); server.sent("GET", "/club/roster").isNotEmpty() }
        GetuApp.keys.lock()
        repeat(30) { Thread.sleep(100); compose.waitForIdle() }
        assertTrue(GetuApp.keys.clubKeys.isEmpty())
        assertEquals(0, GetuApp.prefs.getInt("epochFloor.$clubId.2", 0))
    }

    private val deviceSlot get() = "device.${GetuApp.api.baseUrl}"
    private val context get() = compose.activity

    @Test fun deviceUnlockIsOfferedOnceAndThenOpensTheApp() {
        unlockAtStart()
        tap("Einschalten")
        compose.waitUntil(10_000) { GetuApp.prefs.contains(deviceSlot) }
        // A cold start: nothing of the keys is left in memory.
        GetuApp.keys.lock()
        runBlocking { GetuApp.keys.restore(meModel()) }
        waitFor("Mit diesem Gerät entsperren")
        phone.cancel = true
        tap("Mit diesem Gerät entsperren")
        settle()
        assertEquals(ch.getu.app.crypto.KeyPhase.Unlock, GetuApp.keys.phase.value)
        assertTrue(GetuApp.prefs.contains(deviceSlot))
        phone.cancel = false
        tap("Mit diesem Gerät entsperren")
        waitFor("Hoi Lea")
        // Switched off (also what logout and a password change do).
        GetuApp.keys.disableDevice()
        assertFalse(GetuApp.prefs.contains(deviceSlot))
    }

    private fun meModel() = runBlocking { GetuApp.api.call { GetuApp.api.auth.getMe() } }

    @Test fun deviceOfferCanBeRefused() {
        unlockAtStart()
        tap("Nicht jetzt")
        waitFor("Hoi Lea")
        assertFalse(GetuApp.prefs.contains(deviceSlot))
        assertFalse(GetuApp.keys.offerDevice.value)
    }

    @Test fun deviceRowOfAnotherAccountIsDropped() {
        waitFor("Entsperren")
        assertFalse(GetuApp.prefs.contains(deviceSlot))
    }

    @Test fun deviceWithoutAScreenLockIsNotOffered() {
        phone.available = false
        assertFalse(GetuApp.keys.canEnableDevice)
        assertFalse(GetuApp.keys.deviceOffered)
    }

    @Test fun anUnconfirmedSheetIsReplacedAtTheNextUnlock() {
        server.on("PUT", "/account/unlocks", unlock("recovery", ByteArray(1)).toString())
        unlockAtStart()
        waitFor("Bewahre dieses Blatt sicher auf")
        assertEquals("recovery", bodyOf(server.sent("PUT", "/account/unlocks")[0]).getValue("method").jsonPrimitive.content)
        assertTrue(GetuApp.prefs.getBoolean("sheetPending.$accountId", false))
        text("Dein letztes Blatt hast du nicht bestätigt. Darum gilt es nicht mehr, und du bekommst ein neues.").assertExists()
        tap("Ich habe das Blatt gesichert")
        waitFor("Hoi Lea")
        assertFalse(GetuApp.prefs.contains("sheetPending.$accountId"))
    }

    @Test fun anUnconfirmedSheetStaysPendingWithoutAnAnswer() {
        server.problem("PUT", "/account/unlocks", 500, "internal")
        unlockAtStart()
        waitFor("Hoi Lea")
        assertTrue(GetuApp.prefs.getBoolean("sheetPending.$accountId", false))
    }

    @Test fun aLockedSaveAsksForTheUnlockAndGoesOn() {
        waitFor("Hoi Lea") // The account key got no answer: the app runs locked.
        server.on("GET", "/account/key", accountKeyJson())
        server.on("GET", "/club/keys", """{"keyedAdmins":2,"scopes":[],"wraps":[]}""")
        var tries = 0
        var out = ""
        val job = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch {
            out = GetuApp.keys.unlocking { if (tries++ == 0) throw ch.getu.app.crypto.KeysLocked(); "gespeichert" }
        }
        waitFor("Schlüssel entsperren")
        type("Passwort", "geheim")
        tap("Entsperren")
        compose.waitUntil(20_000) { compose.waitForIdle(); job.isCompleted }
        assertEquals("gespeichert", out)
        assertEquals(2, tries)
    }

    @Test fun aViewChangedWhileAskingSavesNothing() {
        waitFor("Hoi Lea")
        server.on("GET", "/account/key", accountKeyJson())
        server.on("GET", "/club/keys", """{"keyedAdmins":2,"scopes":[],"wraps":[]}""")
        var tries = 0
        var failed: Throwable? = null
        val job = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch {
            failed = runCatching { GetuApp.keys.unlocking { tries++; throw ch.getu.app.crypto.KeysLocked() } }.exceptionOrNull()
        }
        waitFor("Schlüssel entsperren")
        compose.runOnUiThread { GetuApp.keys.viewer = { "another view" } }
        type("Passwort", "geheim")
        tap("Entsperren")
        compose.waitUntil(20_000) { compose.waitForIdle(); job.isCompleted }
        assertTrue(failed is ch.getu.app.crypto.ViewChanged)
        assertEquals(1, tries)
        waitFor("Der Verein oder die Ansicht hat inzwischen gewechselt. Es wurde nichts gespeichert.")
    }

    @Test fun aKeyNotReleasedSealsNothing() {
        unlockAtStart()
        compose.waitUntil(20_000) { compose.waitForIdle(); server.sent("GET", "/club/roster").isNotEmpty() }
        settle()
        org.junit.Assert.assertThrows(ch.getu.app.crypto.NotReleased::class.java) { GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, java.util.UUID.randomUUID(), "[]") }
    }

    private fun day(vm: ch.getu.app.AnwesendViewModel) {
        compose.runOnUiThread { vm.load(TODAY.toString()) }
        compose.waitUntil(10_000) { compose.waitForIdle(); vm.state.value.loaded != null }
        compose.runOnUiThread { vm.toggle(vm.state.value.loaded!!.groups[0], vm.state.value.loaded!!.groups[0].members[0].id) }
    }

    @Test fun aLockedAttendanceSaveReadsTheDayAgainAndSeals() {
        waitFor("Hoi Lea")
        server.on("GET", "/account/key", lockedKey)
        server.onFixture("PUT", "/attendance/$TODAY", "GET_attendance")
        val vm = ch.getu.app.AnwesendViewModel()
        day(vm)
        var out: String? = null
        val job = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Main).launch { out = vm.save(java.util.UUID.randomUUID()) }
        waitFor("Schlüssel entsperren")
        assertTrue(server.sent("PUT", "/attendance/$TODAY").isEmpty())
        type("Passwort", "geheim")
        tap("Entsperren")
        compose.waitUntil(30_000) { compose.waitForIdle(); job.isCompleted }
        assertTrue(out, out != null)
        assertEquals(2, server.sent("GET", "/attendance").size)
        val group = bodyOf(server.sent("PUT", "/attendance/$TODAY").single()).getValue("groups").jsonArray[0].jsonObject
        assertTrue("presentCt" in group)
    }

    @Test fun aLockedPersonNobodyReleasedIsNotAsked() {
        waitFor("Hoi Lea")
        server.onFixture("PUT", "/attendance/$TODAY", "GET_attendance")
        val vm = ch.getu.app.AnwesendViewModel()
        day(vm)
        var out: String? = null
        val job = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Main).launch { out = vm.save(java.util.UUID.randomUUID()) }
        compose.waitUntil(20_000) { compose.waitForIdle(); job.isCompleted }
        assertTrue(out, out != null)
        assertFalse("presentCt" in bodyOf(server.sent("PUT", "/attendance/$TODAY").single()).getValue("groups").jsonArray[0].jsonObject)
        org.junit.Assert.assertThrows(ch.getu.app.crypto.NotReleased::class.java) { GetuApp.keys.seal(ch.getu.app.crypto.Fields.PRESENT, java.util.UUID.randomUUID(), "[]") }
    }
}
