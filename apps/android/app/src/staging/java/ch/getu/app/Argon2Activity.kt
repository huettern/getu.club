package ch.getu.app

import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ionspin.kotlin.crypto.LibsodiumInitializer
import com.ionspin.kotlin.crypto.pwhash.crypto_pwhash_argon2id_ALG_ARGON2ID13
import com.sun.jna.Native
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

/** Staging-only screen: Argon2id (password hash function) vectors and timing on the phone. Deleted when the real crypto code lands (docs/adr/0018-libsodium-spike.md). */
class Argon2Activity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            var text by remember { mutableStateOf("") }
            var busy by remember { mutableStateOf(false) }
            val scope = rememberCoroutineScope()
            Column(Modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState())) {
                Button(enabled = !busy, onClick = {
                    busy = true
                    text = "läuft ..."
                    scope.launch {
                        text = withContext(Dispatchers.Default) { runCatching { measure() }.getOrElse { "Fehler: $it" } }
                        busy = false
                    }
                }) { Text("Messen") }
                Button(enabled = text.isNotEmpty(), onClick = {
                    (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("argon2", text))
                }) { Text("Kopieren") }
                SelectionContainer { Text(text) }
            }
        }
    }

    // Same call as VectorsTest: PasswordHash.pwhash passes the UTF-16 length of the password, wrong for non-ASCII.
    private fun hash(password: String, salt: ByteArray, ops: Long, mem: Long): ByteArray {
        val out = ByteArray(32)
        val rc = LibsodiumInitializer.sodiumJna.crypto_pwhash(
            out, 32, password, password.toByteArray(Charsets.UTF_8).size.toLong(), salt, ops, mem, crypto_pwhash_argon2id_ALG_ARGON2ID13,
        )
        check(rc == 0) { "crypto_pwhash rc=$rc" }
        return out
    }

    private suspend fun measure(): String {
        // JNA (the Java native access library) encodes String arguments with jna.encoding; it must be set before JNA loads, and the length passed to hash() is a UTF-8 byte count.
        System.setProperty("jna.encoding", "UTF-8")
        LibsodiumInitializer.initialize()
        check(Native.getDefaultStringEncoding() == "UTF-8") { "JNA string encoding is not UTF-8" }
        val vectors = Json.parseToJsonElement(assets.open("primitives.json").bufferedReader().readText())
            .jsonObject.getValue("pwhash_argon2id13").jsonArray.map { it.jsonObject }
        val mi = ActivityManager.MemoryInfo().also { (getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it) }
        val soc = if (Build.VERSION.SDK_INT >= 31) Build.SOC_MODEL else "n/a"
        val sb = StringBuilder()
        sb.appendLine("Gerät: ${Build.MANUFACTURER} ${Build.MODEL}, SoC $soc, Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        sb.appendLine("RAM ${"%.1f".format(mi.totalMem / (1024.0 * 1024 * 1024))} GiB, ${Runtime.getRuntime().availableProcessors()} Kerne")
        sb.appendLine("App ${BuildConfig.VERSION_NAME}, libsodium ${LibsodiumInitializer.sodiumJna.sodium_version_string()}")
        val salt = vectors.first().hexSalt()
        fun timed(mib: Long): Long {
            val t0 = System.nanoTime()
            hash("correct horse", salt, 3, mib * 1024 * 1024)
            return (System.nanoTime() - t0) / 1_000_000
        }
        // The cold run must be the first Argon2 call after start, so it comes before the vectors.
        val cold = mutableMapOf<Long, String>()
        for (mib in listOf(64L, 32L)) cold[mib] = runCatching { timed(mib).toString() }.getOrElse { "Fehler $it" }
        for (v in vectors) {
            val got = hash(v.getValue("password").jsonPrimitive.content, v.hexSalt(), v.num("ops"), v.num("mem")).toHex()
            sb.appendLine("Vektor ${v.getValue("name").jsonPrimitive.content}: ${if (got == v.getValue("hash").jsonPrimitive.content) "OK" else "FEHLER"}")
        }
        for (mib in listOf(64L, 32L)) {
            try {
                val warm = List(5) { timed(mib) }.sorted()
                sb.appendLine("$mib MiB, ops 3: kalt ${cold[mib]} ms, Median ${warm[2]} ms, Max ${warm.last()} ms")
            } catch (t: Throwable) {
                sb.appendLine("$mib MiB, ops 3: kalt ${cold[mib]}, Fehler $t")
            }
        }
        sb.appendLine("Fertig")
        return sb.toString()
    }

    private fun kotlinx.serialization.json.JsonObject.num(k: String) = getValue(k).jsonPrimitive.long
    private fun kotlinx.serialization.json.JsonObject.hexSalt() = getValue("salt").jsonPrimitive.content.hexToByteArray()
    private fun ByteArray.toHex() = toHexString()
}
