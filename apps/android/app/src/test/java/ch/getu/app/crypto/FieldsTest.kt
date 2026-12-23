package ch.getu.app.crypto

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test

/** Runs crypto/vectors/v1/fields.json and fields-map.json (crypto spec §5): envelopes, padding edges, lists, refusals. The blind index is a J+S field, not a daily task. */
class FieldsTest {
    companion object {
        private lateinit var root: JsonObject
        private lateinit var map: JsonObject

        @BeforeClass @JvmStatic fun load() {
            runBlocking { Sodium.init() }
            fun read(n: String) = Json.parseToJsonElement(FieldsTest::class.java.getResource("/$n")!!.readText()).jsonObject
            root = read("fields.json")
            map = read("fields-map.json")
        }
    }

    private fun cases(key: String) = (root[key] as JsonArray).map { it.jsonObject }
    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
    private fun JsonObject.hex(k: String) = str(k).hexToByteArray()
    private fun JsonObject.int(k: String) = str(k).toInt()

    private fun kind(c: JsonObject) = when {
        c.str("column") == "assignees" -> Value.Assignees
        c.str("column") == "present" -> Value.Ids
        else -> Value.Text
    }

    private fun field(c: JsonObject) = Field(c.int("scope"), c.str("table"), c.str("column"), kind(c))
    private fun open(c: JsonObject, envelope: ByteArray = c.hex("envelope")) =
        Fields.open(field(c), { sc, ep -> if (sc == c.int("scope") && ep == c.int("epoch")) c.hex("key") else null }, c.hex("club_id"), c.hex("row_id"), envelope)

    @Test fun envelopesOpenAndSealAgain() {
        for (c in cases("envelope") + cases("rename") + cases("list")) {
            val n = c.str("name")
            assertArrayEquals(n, Fields.ad(c.hex("club_id"), c.str("table"), c.hex("row_id"), c.str("column"), c.int("ad_scope"), c.int("ad_epoch")), c.hex("ad"))
            if (c.containsKey("fails")) {
                // An `ad` with another scope or epoch than the header's cannot come out of `Fields.open`, which builds it from the header: the AEAD alone must refuse it.
                if (c.int("ad_scope") != c.int("scope") || c.int("ad_epoch") != c.int("epoch")) { val e = c.hex("envelope"); assertThrows(n, Exception::class.java) { Sodium.aeadOpen(c.hex("key"), e.copyOfRange(6, 30), e.copyOfRange(30, e.size), c.hex("ad")) } }
                else assertThrows(n, Exception::class.java) { open(c) }
                continue
            }
            assertEquals(n, c.str("value"), open(c))
            assertArrayEquals(n, c.hex("envelope"), Fields.seal(field(c), c.hex("key"), c.int("epoch"), c.hex("club_id"), c.hex("row_id"), c.str("value"), c.hex("nonce")))
        }
    }

    @Test fun refusals() {
        for (c in cases("refuse")) assertThrows(c.str("name"), CryptoRefused::class.java) { open(c) }
        // Shorter than 78 bytes, and a scope byte that is not the field's, before anything is decrypted.
        val c = cases("envelope").first { it.str("name") == "env_ad_ok" }
        assertThrows(CryptoRefused::class.java) { open(c, c.hex("envelope").copyOf(77)) }
        assertThrows(CryptoRefused::class.java) { open(c, c.hex("envelope").also { it[1] = 3 }) }
    }

    @Test fun theFixedNamesAreTheMap() {
        val rows = map.getValue("fields").jsonArray.map { it.jsonObject }.associateBy { "${it.str("table")}.${it.str("column")}" }
        for (f in Fields.ALL) {
            val r = rows.getValue("${f.table}.${f.column}")
            assertEquals(r.int("scope"), f.scope)
            assertEquals("${f.column}_ct", r.str("sealed_column"))
            assertEquals(r.str("value"), when (f.value) { Value.Text -> "text"; Value.Ids -> "id_list"; Value.Assignees -> "assignees" })
        }
    }

    @Test fun anUnreadableValueIsNeverSavedBack() {
        org.junit.Assert.assertTrue(ch.getu.app.unreadable("a", UNREADABLE))
        org.junit.Assert.assertFalse(ch.getu.app.unreadable("a", ""))
        // Malformed UTF-8 after a good tag is a failed open, not U+FFFD.
        val key = ByteArray(32) { 1 }; val club = ByteArray(16); val row = ByteArray(16)
        val f = Field(1, "training", "name")
        val bad = Fields.pad(byteArrayOf(0xC3.toByte()), 32)
        val nonce = ByteArray(24)
        val env = byteArrayOf(SUITE, 1, 0, 0, 0, 1) + nonce + Sodium.aeadSeal(key, nonce, bad, Fields.ad(club, f.table, row, f.column, 1, 1))
        assertThrows(CryptoRefused::class.java) { Fields.open(f, { _, _ -> key }, club, row, env) }
    }

    @Test fun idListsAreCanonical() {
        val a = java.util.UUID.fromString("0e764f86-2e1f-df5e-3084-0fb70e583e8e")
        val b = java.util.UUID.fromString("4bab1819-6891-af55-0bbc-a49e02a9a924")
        assertEquals("[\"$a\",\"$b\"]", Fields.idList(listOf(b, a, a)))
        assertTrue(Fields.assignees(listOf(b), emptyList()).startsWith("{\"groups\":[\"$b\"],\"people\":[]"))
        Fields.checkValue(Value.Ids, Fields.idList(listOf(b, a)))
    }
}
