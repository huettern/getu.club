@file:OptIn(ExperimentalUnsignedTypes::class)

package ch.getu.app.crypto

import com.ionspin.kotlin.crypto.LibsodiumInitializer
import com.ionspin.kotlin.crypto.aead.AuthenticatedEncryptionWithAssociatedData as Aead
import com.ionspin.kotlin.crypto.box.Box
import com.ionspin.kotlin.crypto.generichash.GenericHash
import com.ionspin.kotlin.crypto.kdf.Kdf
import com.ionspin.kotlin.crypto.pwhash.crypto_pwhash_argon2id_ALG_ARGON2ID13
import com.ionspin.kotlin.crypto.signature.Signature
import com.ionspin.kotlin.crypto.util.LibsodiumRandom
import com.sun.jna.Native

private fun ByteArray.u() = toUByteArray()
private fun UByteArray.b() = toByteArray()

/** libsodium through ionspin (ADR 0018) in ByteArrays; every failure to open or verify throws. Suite 0x01 only (crypto spec §2). */
object Sodium {
    private var ready = false

    /** Loads the native library once; call before any other member. */
    suspend fun init() {
        if (ready) return
        // The password reaches `crypto_pwhash` as a JNA String whose chars are the UTF-8 bytes (ISO-8859-1 maps char to byte), because ionspin's String API passes the UTF-16 length (ADR 0018 decision 2).
        // shortcut: the password also lives as an immutable String and is not zeroed, upgrade with an own JNA interface taking `byte[]`.
        System.setProperty("jna.encoding", "ISO-8859-1")
        LibsodiumInitializer.initialize()
        check(Native.getDefaultStringEncoding() == "ISO-8859-1") { "JNA string encoding is not ISO-8859-1" }
        ready = true
    }

    fun random(n: Int): ByteArray = LibsodiumRandom.buf(n).b()

    fun aeadSeal(key: ByteArray, nonce: ByteArray, plain: ByteArray, ad: ByteArray): ByteArray =
        Aead.xChaCha20Poly1305IetfEncrypt(plain.u(), ad.u(), nonce.u(), key.u()).b()

    fun aeadOpen(key: ByteArray, nonce: ByteArray, cipher: ByteArray, ad: ByteArray): ByteArray =
        try { Aead.xChaCha20Poly1305IetfDecrypt(cipher.u(), ad.u(), nonce.u(), key.u()).b() } catch (e: Exception) { throw CryptoRefused("AEAD tag") }

    /** Key pair of `crypto_box_seed_keypair`: (public, secret). */
    fun boxKeypair(seed: ByteArray): Pair<ByteArray, ByteArray> = Box.seedKeypair(seed.u()).let { it.publicKey.b() to it.secretKey.b() }

    fun boxPublic(secret: ByteArray): ByteArray = ByteArray(32).also { check(LibsodiumInitializer.sodiumJna.crypto_scalarmult_base(it, secret) == 0) }

    fun seal(plain: ByteArray, recipientPk: ByteArray): ByteArray = Box.seal(plain.u(), recipientPk.u()).b()

    fun sealOpen(sealed: ByteArray, pk: ByteArray, sk: ByteArray): ByteArray =
        try { Box.sealOpen(sealed.u(), pk.u(), sk.u()).b() } catch (e: Exception) { throw CryptoRefused("sealed box") }

    /** Key pair of `crypto_sign_seed_keypair`: (public, 64-byte secret whose first 32 bytes are the seed). */
    fun signKeypair(seed: ByteArray): Pair<ByteArray, ByteArray> = Signature.seedKeypair(seed.u()).let { it.publicKey.b() to it.secretKey.b() }

    fun sign(message: ByteArray, sk: ByteArray): ByteArray = Signature.detached(message.u(), sk.u()).b()

    fun verify(sig: ByteArray, message: ByteArray, pk: ByteArray): Boolean =
        sig.size == 64 && pk.size == 32 && runCatching { Signature.verifyDetached(sig.u(), message.u(), pk.u()) }.isSuccess

    /** `crypto_kdf_derive_from_key(32, id, context, key)`; `context` is 8 ASCII characters. */
    fun kdf(id: Int, context: String, key: ByteArray): ByteArray = Kdf.deriveFromKey(id.toUInt(), 32, context, key.u()).b()

    fun hash(length: Int, input: ByteArray, key: ByteArray? = null): ByteArray = GenericHash.genericHash(input.u(), length, key?.u() ?: ubyteArrayOf()).b()

    /** Argon2id v1.3, 32 bytes out; `password` is the NFKC UTF-8 bytes. */
    fun argon2id(password: ByteArray, salt: ByteArray, ops: Long, mem: Long): ByteArray {
        val out = ByteArray(32)
        val rc = LibsodiumInitializer.sodiumJna.crypto_pwhash(out, 32, String(password, Charsets.ISO_8859_1), password.size.toLong(), salt, ops, mem, crypto_pwhash_argon2id_ALG_ARGON2ID13)
        check(rc == 0) { "crypto_pwhash failed" }
        return out
    }
}
