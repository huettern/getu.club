package ch.getu.app

import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.annotation.RequiresApi
import ch.getu.app.crypto.CryptoRefused
import kotlinx.coroutines.suspendCancellableCoroutine
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume

// Everything that needs the Android Keystore or a system prompt, behind [Vault] and [DeviceLock] so that JVM tests can fake it.

/** Encrypts small strings for storage on this phone; null when it cannot. */
interface Vault {
    fun seal(plain: String): String?
    fun open(sealed: String): String?
}

/** A secret that the phone releases only after biometrics or the device PIN (crypto spec §4.1, method `device`). */
interface DeviceLock {
    val available: Boolean
    /** Asks the person, then encrypts [plain] under a new key; null when cancelled or failed. */
    suspend fun seal(context: Context, plain: ByteArray): ByteArray?
    /** Asks the person, then decrypts; null when cancelled or failed, [CryptoRefused] when the key is gone for good. */
    suspend fun open(context: Context, sealed: ByteArray): ByteArray?
    fun clear()
}

object NoDeviceLock : DeviceLock {
    override val available = false
    override suspend fun seal(context: Context, plain: ByteArray): ByteArray? = null
    override suspend fun open(context: Context, sealed: ByteArray): ByteArray? = null
    override fun clear() {}
}

private const val STORE = "AndroidKeyStore"
private const val GCM = "AES/GCM/NoPadding"
private const val IV = 12

private fun keystore() = KeyStore.getInstance(STORE).apply { load(null) }

private fun newKey(alias: String, spec: KeyGenParameterSpec.Builder.() -> Unit = {}): SecretKey =
    KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).apply {
        init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).apply(spec).build())
    }.generateKey()

private fun decipher(key: SecretKey, sealed: ByteArray) = Cipher.getInstance(GCM).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, IV)) }

class KeystoreVault(private val alias: String = "getu.cookies") : Vault {
    @Synchronized private fun key() = keystore().getKey(alias, null) as SecretKey? ?: newKey(alias)

    override fun seal(plain: String): String? = runCatching {
        val c = Cipher.getInstance(GCM).apply { init(Cipher.ENCRYPT_MODE, key()) }
        java.util.Base64.getEncoder().encodeToString(c.iv + c.doFinal(plain.toByteArray()))
    }.onFailure { android.util.Log.w("GetuKeystore", it) }.getOrNull()

    override fun open(sealed: String): String? = runCatching {
        val b = java.util.Base64.getDecoder().decode(sealed)
        String(decipher(key(), b).doFinal(b, IV, b.size - IV))
    }.onFailure { android.util.Log.w("GetuKeystore", it) }.getOrNull()
}

/** shortcut: offered from Android 11 only, where one system prompt takes biometrics or the PIN for a single use of a key; add `androidx.biometric` if older phones need it. */
class KeystoreLock(private val app: Context, private val alias: String) : DeviceLock {
    override val available get() = Build.VERSION.SDK_INT >= 30 && app.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true

    override suspend fun seal(context: Context, plain: ByteArray): ByteArray? {
        if (Build.VERSION.SDK_INT < 30) return null
        return try {
            val key = newKey(alias) {
                setUserAuthenticationRequired(true)
                setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
            }
            val c = prompt(context, Cipher.getInstance(GCM).apply { init(Cipher.ENCRYPT_MODE, key) }) ?: return null
            c.iv + c.doFinal(plain)
        } catch (e: java.security.GeneralSecurityException) { android.util.Log.w("GetuKeystore", e); null }
    }

    override suspend fun open(context: Context, sealed: ByteArray): ByteArray? {
        if (Build.VERSION.SDK_INT < 30) return null
        return try {
            val key = keystore().getKey(alias, null) as SecretKey? ?: throw CryptoRefused("device key gone")
            val c = prompt(context, decipher(key, sealed)) ?: return null
            c.doFinal(sealed, IV, sealed.size - IV)
        } catch (e: KeyPermanentlyInvalidatedException) { throw CryptoRefused("device key invalidated") }
        catch (e: java.security.GeneralSecurityException) { android.util.Log.w("GetuKeystore", e); null }
    }

    override fun clear() { runCatching { keystore().deleteEntry(alias) } }

    @RequiresApi(30)
    private suspend fun prompt(context: Context, cipher: Cipher): Cipher? = suspendCancellableCoroutine { cont ->
        val cancel = CancellationSignal()
        cont.invokeOnCancellation { cancel.cancel() }
        BiometricPrompt.Builder(context).setTitle("GeTu.club entsperren")
            .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL).build()
            .authenticate(BiometricPrompt.CryptoObject(cipher), cancel, context.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) { if (cont.isActive) cont.resume(result.cryptoObject?.cipher) }
                // A single non-matching finger is not the end; only an error (cancelled, locked out) is.
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { if (cont.isActive) cont.resume(null) }
            })
    }
}
