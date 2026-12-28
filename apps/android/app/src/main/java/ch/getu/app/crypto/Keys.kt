package ch.getu.app.crypto

import java.text.Normalizer

/** Raised for anything the crypto spec says a client MUST refuse. */
open class CryptoRefused(message: String) : Exception(message)

/** The server's Argon2id parameters or salt are outside what crypto spec §4.2 allows; the text is [PARAMS_REFUSED_TEXT]. */
class ParamsRefused(message: String) : CryptoRefused(message)

/** The scope's current epoch is below this device's epoch floor (ADR 0023): nothing of it is sealed or sent; the banner says why. */
open class ReadOnlyScope(val text: String = READ_ONLY_TEXT) : CryptoRefused("scope is read-only")
/** The club has keys and this session has not unlocked its own: [KeyFlow.unlocking] asks for that and goes on. */
class KeysLocked : ReadOnlyScope("Dein Schlüssel ist gesperrt. Entsperre ihn und versuche es nochmals.")
/** The account key is open but no admin has released the club's current key to it. */
class NotReleased : ReadOnlyScope("Ein Admin muss dich noch freigeben. Bis dahin kannst du das nicht speichern.")
/** The person looks at another club or view than when the save began. */
class ViewChanged : ReadOnlyScope("Der Verein oder die Ansicht hat inzwischen gewechselt. Es wurde nichts gespeichert.")
/** Nobody knows yet whether the club has keys, so nothing may go out in plaintext. */
class KeysNotLoaded : ReadOnlyScope("Speichern nicht möglich: Die Schlüssel deines Vereins sind nicht geladen. Öffne die Seite neu und versuche es nochmals.")

const val READ_ONLY_TEXT = "Speichern nicht möglich: Der Server bietet einen älteren Schlüssel an, als dieses Gerät kannte."
const val UNREADABLE = "(nicht lesbar)"

/** `prelogin` is gone on a device that saw it answer: the old password flow is never used again (ADR 0020). */
class Downgrade : Exception("downgrade")

const val PARAMS_REFUSED_TEXT = "Der Server verlangt schwächere Schutzeinstellungen, als die App zulässt."
const val DOWNGRADE_TEXT = "Der Server bietet die sichere Anmeldung nicht mehr an. Aus Sicherheitsgründen melden wir dich nicht an."

const val SUITE: Byte = 1
const val MIN_OPS = 3L
const val MIN_MEM = 64L shl 20
// Upper caps (crypto spec §4.2): a hostile `prelogin` could otherwise ask for memory the phone does not have.
const val MAX_OPS = 12L
const val MAX_MEM = 512L shl 20

private fun cat(vararg parts: Any): ByteArray = parts.fold(ByteArray(0)) { a, p -> a + (if (p is String) p.toByteArray(Charsets.US_ASCII) else p as ByteArray) }
private fun u32(n: Int) = byteArrayOf((n ushr 24).toByte(), (n ushr 16).toByte(), (n ushr 8).toByte(), n.toByte())

fun uuidBytes(id: String): ByteArray = id.replace("-", "").hexToByteArray().also { require(it.size == 16) }
fun bytesUuid(b: ByteArray): String = b.toHexString().let { "${it.substring(0, 8)}-${it.substring(8, 12)}-${it.substring(12, 16)}-${it.substring(16, 20)}-${it.substring(20)}" }
fun b64(b: ByteArray): String = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(b)
fun unb64(s: String): ByteArray = java.util.Base64.getUrlDecoder().decode(s)

/** The secret keys of an account (`account_secrets` of crypto spec §4.1) and the public keys they give. */
class AccountSecrets(val xSk: ByteArray, val sSeed: ByteArray) {
    val xPk: ByteArray = Sodium.boxPublic(xSk)
    private val sPair = Sodium.signKeypair(sSeed)
    val sPk: ByteArray get() = sPair.first
    val sSk: ByteArray get() = sPair.second
}

/** What `PUT /account/key` needs, plus the `amk` the client keeps. */
class NewAccountKey(val amk: ByteArray, val secrets: AccountSecrets, val sealAmk: ByteArray, val sig: ByteArray)

/** Crypto spec §4: password derivation, account key, unlock wraps, recovery sheet. */
object Keys {
    class Derived(val authKey: ByteArray, val unlockKey: ByteArray)

    /** Parameters below the floor are refused and nothing is derived (spec §4.2): a server that lowered them would get a cheaper `auth_key` to guess. */
    fun checkParams(salt: ByteArray, ops: Long, mem: Long) {
        if (salt.size != 16) throw ParamsRefused("salt is not 16 bytes")
        if (ops !in MIN_OPS..MAX_OPS || mem !in MIN_MEM..MAX_MEM) throw ParamsRefused("Argon2id parameters out of range")
    }

    fun normalise(password: String): ByteArray = Normalizer.normalize(password, Normalizer.Form.NFKC).toByteArray(Charsets.UTF_8)

    fun derive(password: String, salt: ByteArray, ops: Long, mem: Long): Derived {
        checkParams(salt, ops, mem)
        val root = Sodium.argon2id(normalise(password), salt, ops, mem)
        return Derived(Sodium.kdf(1, "getuAUTH", root), Sodium.kdf(2, "getuUNLK", root)).also { root.fill(0) }
    }

    fun selfSigMessage(accountId: ByteArray, xPk: ByteArray, sPk: ByteArray) = cat("getu/v1/pk|", accountId, xPk, sPk)

    fun newAccountKey(accountId: ByteArray): NewAccountKey {
        val amk = Sodium.random(32)
        val secrets = AccountSecrets(Sodium.boxKeypair(Sodium.random(32)).second, Sodium.random(32))
        return NewAccountKey(amk, secrets, sealAmk(amk, secrets, accountId), Sodium.sign(selfSigMessage(accountId, secrets.xPk, secrets.sPk), secrets.sSk))
    }

    private fun accountAd(accountId: ByteArray) = cat("getu/v1/account|", accountId)

    fun sealAmk(amk: ByteArray, secrets: AccountSecrets, accountId: ByteArray, nonce: ByteArray = Sodium.random(24)): ByteArray =
        nonce + Sodium.aeadSeal(amk, nonce, cat(byteArrayOf(SUITE), secrets.xSk, secrets.sSeed), accountAd(accountId))

    /** Opens `seal_amk`; `suite` is `account_key.suite`. */
    fun openAmkSeal(amk: ByteArray, sealAmk: ByteArray, suite: Int, accountId: ByteArray): AccountSecrets {
        if (suite != SUITE.toInt() || sealAmk.size < 24 + 16) throw CryptoRefused("unknown suite")
        val plain = Sodium.aeadOpen(amk, sealAmk.copyOfRange(0, 24), sealAmk.copyOfRange(24, sealAmk.size), accountAd(accountId))
        if (plain.size != 65 || plain[0] != SUITE) throw CryptoRefused("account secrets malformed")
        return AccountSecrets(plain.copyOfRange(1, 33), plain.copyOfRange(33, 65))
    }

    fun passkeyWrapKey(prfOutput: ByteArray) = Sodium.kdf(1, "getuPRF_", prfOutput)
    fun recoveryWrapKey(recoverySecret: ByteArray) = Sodium.kdf(1, "getuREC_", recoverySecret)

    private fun unlockAd(accountId: ByteArray, method: String, methodId: ByteArray) = cat("getu/v1/amk|", accountId, method, methodId)

    fun wrapAmk(wrapKey: ByteArray, amk: ByteArray, accountId: ByteArray, method: String, methodId: ByteArray = ByteArray(0), nonce: ByteArray = Sodium.random(24)): ByteArray =
        byteArrayOf(SUITE) + nonce + Sodium.aeadSeal(wrapKey, nonce, amk, unlockAd(accountId, method, methodId))

    fun unwrapAmk(wrapKey: ByteArray, wrapped: ByteArray, accountId: ByteArray, method: String, methodId: ByteArray = ByteArray(0)): ByteArray {
        if (wrapped.size < 1 + 24 + 16 || wrapped[0] != SUITE) throw CryptoRefused("unknown suite")
        return Sodium.aeadOpen(wrapKey, wrapped.copyOfRange(1, 25), wrapped.copyOfRange(25, wrapped.size), unlockAd(accountId, method, methodId))
    }

    // ---- Recovery sheet (spec §7) ----

    private const val CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

    private fun b32(bits: String) = bits.chunked(5).joinToString("") { CROCKFORD[it.padEnd(5, '0').toInt(2)].toString() }
    private fun bitsOf(b: ByteArray) = b.joinToString("") { (it.toInt() and 0xff).toString(2).padStart(8, '0') }
    private fun checksum(secret: ByteArray) = b32(bitsOf(Sodium.hash(32, cat("getu/v1/recovery-sheet|", secret))).take(10))

    fun newRecoverySecret() = Sodium.random(32)

    /** 13 groups of 4 characters and the 2-character checksum, hyphen separated. */
    fun sheetText(secret: ByteArray): String = (b32(bitsOf(secret)).chunked(4) + checksum(secret)).joinToString("-")

    /** Accepts lower case, spaces, I and L for 1, O for 0; refuses a wrong checksum or a set pad bit. */
    fun sheetSecret(text: String): ByteArray {
        val s = text.uppercase().filter { it != '-' && !it.isWhitespace() }.map { when (it) { 'I', 'L' -> '1'; 'O' -> '0'; else -> it } }.joinToString("")
        if (s.length != 54 || s.any { it !in CROCKFORD }) throw CryptoRefused("recovery sheet malformed")
        val bits = s.take(52).map { CROCKFORD.indexOf(it).toString(2).padStart(5, '0') }.joinToString("")
        if (bits.takeLast(4) != "0000") throw CryptoRefused("recovery sheet pad bits set")
        val secret = ByteArray(32) { bits.substring(it * 8, it * 8 + 8).toInt(2).toByte() }
        if (checksum(secret) != s.takeLast(2)) throw CryptoRefused("recovery sheet checksum")
        return secret
    }
}

/** Crypto spec §6.2: a club key wrapped to one account or to the club recovery key. [accountId] is the 16 account id bytes, or `crk.pk[0..16]` for the recovery-key wrap (ADR 0023). */
object Wraps {
    fun message(clubId: ByteArray, scope: Int, epoch: Int, accountId: ByteArray, wrapped: ByteArray) =
        cat("getu/v1/wrap|", clubId, byteArrayOf(scope.toByte()), u32(epoch), accountId, Sodium.hash(32, wrapped))

    /** A wrap of the current epoch signed by an admin who no longer is one, but was (ADR 0021): refused, and not a forgery while the scope waits for its rotation. */
    class FormerAdmin : CryptoRefused("wrap signer is a former club_admin")

    /**
     * The club key, or a refusal (spec §6.2). [currentEpoch] is the scope's epoch from `GET /club/keys`. Scopes 1-3 at the current epoch or above need
     * a signer who is a club_admin in [roster] now; an older epoch and scope 131 also open for a signature under any `s_pk` the signer had as admin.
     */
    fun open(roster: Roster, signerAccountId: String, clubId: ByteArray, scope: Int, epoch: Int, currentEpoch: Int, accountId: ByteArray, wrapped: ByteArray, sig: ByteArray, xPk: ByteArray, xSk: ByteArray): ByteArray {
        if (scope !in 1..3 && scope != 131) throw CryptoRefused("unknown scope")
        if (wrapped.isEmpty() || wrapped[0] != SUITE) throw CryptoRefused("unknown suite")
        val msg = message(clubId, scope, epoch, accountId, wrapped)
        val current = roster.members[signerAccountId]?.takeIf { roster.isAdmin(signerAccountId) }?.let { Sodium.verify(sig, msg, it.sPk) } == true
        if (!current) {
            val formerAdmin = roster.adminKeys[signerAccountId]?.any { Sodium.verify(sig, msg, it) } == true
            if (scope in 1..3 && epoch >= currentEpoch) {
                if (formerAdmin && epoch == currentEpoch && currentEpoch > 0) throw FormerAdmin()
                throw CryptoRefused("wrap signer is no club_admin")
            }
            if (!formerAdmin) throw CryptoRefused("wrap signer is no club_admin")
        }
        return Sodium.sealOpen(wrapped.copyOfRange(1, wrapped.size), xPk, xSk).also { if (it.size != 32) throw CryptoRefused("club key is not 32 bytes") }
    }
}
