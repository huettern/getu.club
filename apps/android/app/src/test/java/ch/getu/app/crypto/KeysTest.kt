package ch.getu.app.crypto

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.long
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test

/** Runs crypto/vectors/v1/keys.json (crypto spec §4, §6.2, §6.3, §7) and `pwhash_nfkc` of primitives.json. The `escrow` section is an admin function, web only. */
class KeysTest {
    companion object {
        private lateinit var root: JsonObject
        private lateinit var primitives: JsonObject

        @BeforeClass @JvmStatic fun load() {
            runBlocking { Sodium.init() }
            fun read(n: String) = Json.parseToJsonElement(KeysTest::class.java.getResource("/$n")!!.readText()).jsonObject
            root = read("keys.json")
            primitives = read("primitives.json")
        }
    }

    private fun cases(key: String) = (root[key] as JsonArray).map { it.jsonObject }
    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
    private fun JsonObject.hex(k: String) = str(k).hexToByteArray()
    private fun JsonObject.fails() = containsKey("fails")
    private val account = root.getValue("account_key").jsonObject
    private val accountId get() = account.hex("account_id")

    @Test fun passwordDerivation() {
        val cs = cases("password_derivation")
        for (c in cs) {
            assertEquals(c.str("normalised_utf8"), Keys.normalise(c.str("password")).toHexString())
            val d = Keys.derive(c.str("password"), c.hex("pw_salt"), c.getValue("ops").jsonPrimitive.long, c.getValue("mem").jsonPrimitive.long)
            assertEquals(c.str("auth_key"), d.authKey.toHexString())
            assertEquals(c.str("unlock_key"), d.unlockKey.toHexString())
        }
    }

    @Test fun nfkcCasesGiveOneHash() {
        for (c in (primitives["pwhash_nfkc"] as JsonArray).map { it.jsonObject }) {
            assertEquals(c.str("password_utf8"), c.str("password").toByteArray().toHexString())
            assertEquals(c.str("normalised_utf8"), Keys.normalise(c.str("password")).toHexString())
            val h = Sodium.argon2id(Keys.normalise(c.str("password")), c.hex("salt"), c.getValue("ops").jsonPrimitive.long, c.getValue("mem").jsonPrimitive.long)
            assertEquals(c.str("hash"), h.toHexString())
        }
    }

    @Test fun parametersBelowTheFloorAreRefused() {
        val salt = ByteArray(16)
        assertThrows(CryptoRefused::class.java) { Keys.derive("x", salt, 2, MIN_MEM) }
        assertThrows(CryptoRefused::class.java) { Keys.derive("x", salt, 3, MIN_MEM - 1) }
        assertThrows(CryptoRefused::class.java) { Keys.derive("x", ByteArray(15), 3, MIN_MEM) }
    }

    @Test fun parametersAboveTheCapAreRefused() {
        val salt = ByteArray(16)
        assertThrows(ParamsRefused::class.java) { Keys.checkParams(salt, MAX_OPS + 1, MIN_MEM) }
        assertThrows(ParamsRefused::class.java) { Keys.checkParams(salt, 3, MAX_MEM + 1) }
        Keys.checkParams(salt, MAX_OPS, MAX_MEM)
    }

    @Test fun accountKeyAndSeal() {
        val secrets = AccountSecrets(account.hex("ik_x_sk"), account.hex("ik_s_seed"))
        assertEquals(account.str("ik_x_pk"), secrets.xPk.toHexString())
        assertEquals(account.str("ik_s_pk"), secrets.sPk.toHexString())
        assertEquals(account.str("sig"), Sodium.sign(Keys.selfSigMessage(accountId, secrets.xPk, secrets.sPk), secrets.sSk).toHexString())
        for (c in cases("seal_amk")) {
            if (c.fails()) { assertThrows(Exception::class.java) { Keys.openAmkSeal(c.hex("amk"), c.hex("seal_amk"), 1, c.hex("ad").copyOfRange(16, 32)) }; continue }
            assertEquals(c.str("seal_amk"), Keys.sealAmk(c.hex("amk"), secrets, accountId, c.hex("nonce")).toHexString())
            val opened = Keys.openAmkSeal(c.hex("amk"), c.hex("seal_amk"), 1, accountId)
            assertArrayEquals(secrets.xSk, opened.xSk)
            assertArrayEquals(secrets.sSeed, opened.sSeed)
            assertThrows(CryptoRefused::class.java) { Keys.openAmkSeal(c.hex("amk"), c.hex("seal_amk"), 2, accountId) }
        }
    }

    @Test fun newAccountKeyOpensAgain() {
        val k = Keys.newAccountKey(accountId)
        assertTrue(Sodium.verify(k.sig, Keys.selfSigMessage(accountId, k.secrets.xPk, k.secrets.sPk), k.secrets.sPk))
        assertArrayEquals(k.secrets.xSk, Keys.openAmkSeal(k.amk, k.sealAmk, 1, accountId).xSk)
    }

    @Test fun unlockWraps() {
        val amk = cases("seal_amk")[0].hex("amk")
        for (c in cases("account_unlock")) {
            val method = c.str("method")
            val id = c.hex("method_id")
            if (c.fails()) { assertThrows(Exception::class.java) { Keys.unwrapAmk(c.hex("wrap_key"), c.hex("wrapped"), accountId, method, id) }; continue }
            assertArrayEquals(amk, Keys.unwrapAmk(c.hex("wrap_key"), c.hex("wrapped"), accountId, method, id))
            assertEquals(c.str("wrapped"), Keys.wrapAmk(c.hex("wrap_key"), amk, accountId, method, id, c.hex("nonce")).toHexString())
            when (method) {
                "passkey" -> assertEquals(c.str("wrap_key"), Keys.passkeyWrapKey(c.hex("prf_output")).toHexString())
                "recovery" -> assertEquals(c.str("wrap_key"), Keys.recoveryWrapKey(c.hex("recovery_secret")).toHexString())
                "password" -> assertEquals(c.str("wrap_key"), cases("password_derivation").first { it.str("name") == c.str("password") }.str("unlock_key"))
            }
        }
    }

    private val roster get() = root.getValue("club_roster").jsonObject
    private val clubId get() = roster.hex("club_id")
    private fun raw(c: JsonObject, signers: Map<String, String>) =
        RawEntry(c.getValue("entry").jsonObject.getValue("seq").jsonPrimitive.long.toInt(), c.hex("canonical"), c.hex("sig"), signers[c.str("signer_pk")] ?: "00000000-0000-0000-0000-000000000000")

    private fun chain() = roster.getValue("entries").jsonArray.map { it.jsonObject }
    // Which account holds which signing key: every key the chain lists.
    private fun signers() = signersOf(chain() + listOf(roster.getValue("fork").jsonObject, roster.getValue("entry_6_by_coach").jsonObject))
    // A recovery key entry has the nil account, so `crk_s` maps to it; a key no entry lists gets it too.
    private fun signersOf(entries: List<JsonObject>): Map<String, String> = entries
        .flatMap { c -> c.getValue("entry").jsonObject.let { e -> listOfNotNull(e["s_pk"]?.jsonPrimitive?.content?.let { it to e.getValue("account_id").jsonPrimitive.content }) } }.toMap()

    @Test fun rosterChain() {
        val cs = chain()
        val r = RosterCheck.verify(clubId, cs.map { raw(it, signers()) })
        assertEquals(5, r.seq)
        assertEquals(roster.str("head"), r.hashes.last().toHexString())
        assertEquals(cs[1].getValue("entry").jsonObject.getValue("x_pk").jsonPrimitive.content, r.crk!!.toHexString())
        // Entry 5 changed the member's key: only the rotated one matches the roster.
        val member = cs[3].getValue("entry").jsonObject.getValue("account_id").jsonPrimitive.content
        val old = cs[3].getValue("entry").jsonObject
        assertTrue(r.ownKeyMismatch(member, old.getValue("x_pk").jsonPrimitive.content.hexToByteArray(), old.getValue("s_pk").jsonPrimitive.content.hexToByteArray()))
        val now = cs[4].getValue("entry").jsonObject
        assertFalse(r.ownKeyMismatch(member, now.getValue("x_pk").jsonPrimitive.content.hexToByteArray(), now.getValue("s_pk").jsonPrimitive.content.hexToByteArray()))
        assertFalse(r.ownKeyMismatch("11111111-1111-1111-1111-111111111111", ByteArray(32), ByteArray(32)))
    }

    @Test fun rosterOwnKeyCases() {
        for (c in roster.getValue("cases").jsonArray.map { it.jsonObject }) {
            val es = c.getValue("entries").jsonArray.map { it.jsonObject }
            val sg = signersOf(es)
            val r = RosterCheck.verify(clubId, es.map { raw(it, sg) })
            assertEquals(c.str("name"), c.str("head"), r.hashes.last().toHexString())
            for (o in c.getValue("own").jsonArray.map { it.jsonObject }) {
                // ownKeyMismatch is false for an account the roster lacks, so own=true must also be present.
                if (o.getValue("own").jsonPrimitive.boolean) assertTrue(c.str("name"), r.members.containsKey(o.str("account_id")))
                assertEquals(c.str("name"), !o.getValue("own").jsonPrimitive.boolean, r.ownKeyMismatch(o.str("account_id"), o.hex("x_pk"), o.hex("s_pk")))
            }
        }
    }

    @Test fun rosterRefusedChains() {
        for (c in roster.getValue("refused").jsonArray.map { it.jsonObject }) {
            val es = c.getValue("entries").jsonArray.map { it.jsonObject }
            val sg = signersOf(es)
            val raws = es.map { raw(it, sg) }
            RosterCheck.verify(clubId, raws.dropLast(1))
            assertThrows(c.str("name"), CryptoRefused::class.java) { RosterCheck.verify(clubId, raws) }
        }
    }

    @Test fun rosterRefusals() {
        val sg = signers()
        val cs = chain().map { raw(it, sg) }
        // Fork on head 4: a chain of its own, but not an extension of the head 5 this device stored.
        val fork = RosterCheck.verify(clubId, cs.take(4) + raw(roster.getValue("fork").jsonObject, sg))
        assertFalse(RosterCheck.extends(fork, 5, roster.hex("head")))
        assertTrue(RosterCheck.extends(RosterCheck.verify(clubId, cs), 5, roster.hex("head")))
        // Truncation: the chain is shorter than the stored head.
        assertFalse(RosterCheck.extends(RosterCheck.verify(clubId, cs.take(3)), 5, roster.hex("head")))
        assertThrows(CryptoRefused::class.java) { RosterCheck.verify(clubId, cs + raw(roster.getValue("entry_6_by_coach").jsonObject, sg)) }
        assertThrows(CryptoRefused::class.java) { RosterCheck.verify(clubId, cs.take(4) + raw(roster.getValue("fork").jsonObject, sg) + cs[4]) }
        // A changed byte: not canonical or not signed.
        val bad = cs.toMutableList().also { it[2] = RawEntry(3, it[2].entry.copyOf().also { b -> b[b.size - 3] = if (b[b.size - 3] == '9'.code.toByte()) '8'.code.toByte() else '9'.code.toByte() }, it[2].sig, it[2].signerAccountId) }
        assertThrows(CryptoRefused::class.java) { RosterCheck.verify(clubId, bad) }
        assertThrows(CryptoRefused::class.java) { RosterCheck.verify(clubId, cs.drop(1)) }
    }

    @Test fun founderWithTwoRolesVerifiesAndGarbageIsRefused() {
        val club = ByteArray(16) { 1 }
        val (xPk, _) = Sodium.boxKeypair(ByteArray(32) { 2 })
        val (sPk, sSk) = Sodium.signKeypair(ByteArray(32) { 3 })
        val id = "11111111-1111-4111-8111-111111111111"
        val entry = """{"account_id":"$id","at":"2026-01-01T10:00:00Z","kind":"member_added","prev_hash":"${"00".repeat(32)}","roles":["club_admin","head_coach"],"s_pk":"${sPk.toHexString()}","seq":1,"x_pk":"${xPk.toHexString()}"}""".toByteArray()
        val sig = Sodium.sign("getu/v1/roster|".toByteArray() + club + entry, sSk)
        assertEquals(1, RosterCheck.verify(club, listOf(RawEntry(1, entry, sig, id))).seq)
        assertThrows(CryptoRefused::class.java) { RosterCheck.verify(club, emptyList()) }
        for (junk in listOf("not json", """{"seq":1e0}""", """{"seq":[1],"prev_hash":{}}""", "[]")) {
            assertThrows(junk, CryptoRefused::class.java) { RosterCheck.verify(club, listOf(RawEntry(1, junk.toByteArray(), sig, id))) }
        }
    }

    @Test fun clubKeyWraps() {
        val sg = signers()
        val r = RosterCheck.verify(clubId, chain().map { raw(it, sg) })
        for (c in cases("club_key_wrap")) {
            val (xPk, xSk) = Sodium.boxKeypair(c.hex("recipient_x_seed"))
            // The recovery-key wrap has no account_id: the signed 16 bytes are crk.pk[0..16] (ADR 0023).
            val acc = c.getValue("account_id").takeIf { it !is kotlinx.serialization.json.JsonNull }?.jsonPrimitive?.content?.let { uuidBytes(bytesUuid(it.hexToByteArray())) } ?: c.hex("recipient_pk").copyOf(16)
            if (!c.fails()) assertArrayEquals(c.str("name"), c.hex("signed_id"), acc)
            val signer = sg.getValue(c.str("signer_pk"))
            val open = { Wraps.open(r, signer, c.hex("club_id"), c.getValue("scope").jsonPrimitive.long.toInt(), c.getValue("epoch").jsonPrimitive.long.toInt(), c.getValue("epoch").jsonPrimitive.long.toInt(), acc, c.hex("wrapped"), c.hex("sig"), xPk, xSk) }
            if (c.fails()) { assertThrows(c.str("name"), Exception::class.java) { open() }; continue }
            assertEquals(c.str("name"), c.str("ck"), open().toHexString())
        }
    }

    @Test fun clubKeyWrapSigner() {
        val w = root.getValue("club_key_wrap_signer").jsonObject
        val ids = w.getValue("entries").jsonArray.map { it.jsonObject }
        val sg = ids.mapNotNull { c -> c.getValue("entry").jsonObject.let { e -> e["s_pk"]?.jsonPrimitive?.content?.let { it to e.getValue("account_id").jsonPrimitive.content } } }.toMap()
        val r = RosterCheck.verify(w.hex("club_id"), ids.map { raw(it, sg) })
        val cs = w.getValue("cases").jsonArray.map { it.jsonObject }
        assertEquals(11, cs.size)
        for (c in cs) {
            val (xPk, xSk) = Sodium.boxKeypair(c.hex("recipient_x_seed"))
            val open = { Wraps.open(r, c.str("signer_account_id"), c.hex("club_id"), c.getValue("scope").jsonPrimitive.long.toInt(), c.getValue("epoch").jsonPrimitive.long.toInt(), c.getValue("current_epoch").jsonPrimitive.long.toInt(), uuidBytes(bytesUuid(c.hex("account_id"))), c.hex("wrapped"), c.hex("sig"), xPk, xSk) }
            if (c.getValue("opens").jsonPrimitive.boolean) assertEquals(c.str("name"), c.str("ck"), open().toHexString())
            else assertEquals(c.str("name"), c.getValue("skip_warning").jsonPrimitive.boolean, assertThrows(c.str("name"), CryptoRefused::class.java) { open() } is Wraps.FormerAdmin)
        }
    }

    @Test fun recoverySheet() {
        for (c in cases("recovery_sheet")) {
            val name = c.str("name")
            if (c.fails()) { assertThrows(name, CryptoRefused::class.java) { Keys.sheetSecret(c.str("text")) }; continue }
            if (name == "sheet_typed") { assertArrayEquals(c.hex("recovery_secret"), Keys.sheetSecret(c.str("text"))); continue }
            assertEquals(name, c.str("text"), Keys.sheetText(c.hex("recovery_secret")))
            assertArrayEquals(name, c.hex("recovery_secret"), Keys.sheetSecret(c.str("text")))
        }
    }
}
