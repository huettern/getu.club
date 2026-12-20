package ch.getu.app.crypto

import com.ionspin.kotlin.crypto.LibsodiumInitializer
import com.ionspin.kotlin.crypto.aead.AuthenticatedEncryptionWithAssociatedData as Aead
import com.ionspin.kotlin.crypto.box.Box
import com.ionspin.kotlin.crypto.generichash.GenericHash
import com.ionspin.kotlin.crypto.kdf.Kdf
import com.ionspin.kotlin.crypto.pwhash.crypto_pwhash_argon2id_ALG_ARGON2ID13
import com.ionspin.kotlin.crypto.signature.Signature
import com.sun.jna.Native
import com.ionspin.kotlin.crypto.util.LibsodiumUtil
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.BeforeClass
import org.junit.Test

/** Runs crypto/vectors/v1/primitives.json (docs/adr/0018-libsodium-spike.md) through ionspin (a Kotlin wrapper of libsodium) on the desktop JVM. */
class VectorsTest {
    companion object {
        private lateinit var root: JsonObject

        @BeforeClass @JvmStatic fun load() {
            // JNA (the Java native access library) encodes String arguments with jna.encoding (the locale by default); it must be set before JNA loads, and the length passed below is a UTF-8 byte count.
            System.setProperty("jna.encoding", "UTF-8")
            runBlocking { LibsodiumInitializer.initialize() }
            check(Native.getDefaultStringEncoding() == "UTF-8") { "JNA string encoding is not UTF-8" }
            val text = VectorsTest::class.java.getResource("/primitives.json")!!.readText()
            root = Json.parseToJsonElement(text).jsonObject
        }
    }

    private fun cases(key: String): List<JsonObject> = (root[key] as JsonArray).map { it.jsonObject }
    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
    private fun JsonObject.hex(k: String) = str(k).hexToByteArray().toUByteArray()
    private fun JsonObject.hexOrNull(k: String) = if (getValue(k) is JsonNull) null else hex(k)
    private fun JsonObject.fails() = containsKey("fails")
    private fun same(expected: UByteArray, actual: UByteArray) = assertArrayEquals(expected.toByteArray(), actual.toByteArray())

    @Test fun aead() {
        val cs = cases("aead_xchacha20poly1305_ietf")
        assertEquals(4, cs.size)
        for (c in cs) {
            val key = c.hex("key")
            val nonce = c.hex("nonce")
            val ad = c.hexOrNull("ad") ?: ubyteArrayOf()
            if (c.fails()) {
                assertThrows(Exception::class.java) { Aead.xChaCha20Poly1305IetfDecrypt(c.hex("ciphertext"), ad, nonce, key) }
                continue
            }
            same(c.hex("ciphertext"), Aead.xChaCha20Poly1305IetfEncrypt(c.hex("plaintext"), ad, nonce, key))
            same(c.hex("plaintext"), Aead.xChaCha20Poly1305IetfDecrypt(c.hex("ciphertext"), ad, nonce, key))
        }
    }

    @Test fun boxSeal() {
        val cs = cases("box_seal")
        assertEquals(2, cs.size)
        for (c in cs) {
            val pair = Box.seedKeypair(c.hex("recipient_seed"))
            same(c.hex("recipient_public_key"), pair.publicKey)
            val plaintext = c.hex("plaintext")
            same(plaintext, Box.sealOpen(c.hex("sealed"), pair.publicKey, pair.secretKey))
            same(plaintext, Box.sealOpen(Box.seal(plaintext, pair.publicKey), pair.publicKey, pair.secretKey))
            val wrong = Box.seedKeypair(c.hex("wrong_recipient_seed"))
            assertThrows(Exception::class.java) { Box.sealOpen(c.hex("sealed"), wrong.publicKey, wrong.secretKey) }
        }
    }

    @Test fun sign() {
        val cs = cases("sign_ed25519")
        assertEquals(2, cs.size)
        for (c in cs) {
            val pair = Signature.seedKeypair(c.hex("seed"))
            same(c.hex("public_key"), pair.publicKey)
            val message = c.hex("message")
            val sig = Signature.detached(message, pair.secretKey)
            same(c.hex("signature"), sig)
            Signature.verifyDetached(sig, message, pair.publicKey)
            // An empty message has no first byte to flip, so a one-byte message is verified instead.
            val flipped = if (message.isEmpty()) ubyteArrayOf(0u) else message.copyOf().also { it[0] = (it[0].toInt() xor 1).toUByte() }
            assertThrows(Exception::class.java) { Signature.verifyDetached(sig, flipped, pair.publicKey) }
        }
    }

    @Test fun pwhash() {
        val cs = cases("pwhash_argon2id13")
        assertEquals(4, cs.size)
        for (c in cs) {
            val password = c.str("password")
            assertEquals(c.str("password_utf8"), password.toByteArray(Charsets.UTF_8).toHexString())
            // PasswordHash.pwhash passes password.length (UTF-16 units) as the byte length, wrong for non-ASCII: call libsodium directly (ADR 0018).
            val out = ByteArray(32)
            val rc = LibsodiumInitializer.sodiumJna.crypto_pwhash(
                out, 32, password, password.toByteArray(Charsets.UTF_8).size.toLong(), c.hex("salt").toByteArray(),
                c.getValue("ops").jsonPrimitive.long, c.getValue("mem").jsonPrimitive.long, crypto_pwhash_argon2id_ALG_ARGON2ID13,
            )
            assertEquals(0, rc)
            val hash = out.toUByteArray()
            same(c.hex("hash"), hash)
        }
    }

    @Test fun kdf() {
        val cs = cases("kdf_blake2b")
        assertEquals(2, cs.size)
        for (c in cs) {
            same(c.hex("subkey"), Kdf.deriveFromKey(c.getValue("subkey_id").jsonPrimitive.int.toUInt(), 32, c.str("context"), c.hex("key")))
        }
    }

    @Test fun genericHash() {
        val cs = cases("generichash_blake2b")
        assertEquals(4, cs.size)
        for (c in cs) {
            same(c.hex("hash"), GenericHash.genericHash(c.hex("input"), c.getValue("length").jsonPrimitive.int, c.hexOrNull("key") ?: ubyteArrayOf()))
        }
    }

    @Test fun pad() {
        val cs = cases("pad_iso7816")
        assertEquals(5, cs.size)
        for (c in cs) {
            val block = c.getValue("block").jsonPrimitive.int
            if (c.fails()) {
                assertThrows(Exception::class.java) { LibsodiumUtil.unpad(c.hex("padded"), block) }
                continue
            }
            val input = c.hex("input")
            val padded = LibsodiumUtil.pad(input, block)
            same(c.hex("padded"), padded)
            same(input, LibsodiumUtil.unpad(padded, block))
        }
    }
}
