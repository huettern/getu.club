package ch.getu.app

import android.app.Application
import android.content.Context
import android.content.Intent
import android.net.Uri
import ch.getu.api.infrastructure.Serializer
import ch.getu.app.crypto.KeyFlow
import ch.getu.app.logic.Dismissal
import ch.getu.app.logic.pickFeedbackKey
import ch.getu.app.logic.pickServer
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.svg.SvgDecoder
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.modules.SerializersModuleBuilder
import kotlinx.serialization.modules.contextual

/** The contract's free-form values (audit `detail`, import change `from`/`to`) arrive as `Any`; they stay JSON values. */
object AnySerializer : KSerializer<Any> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor
    override fun deserialize(decoder: Decoder): Any = decoder.decodeSerializableValue(JsonElement.serializer())
    override fun serialize(encoder: Encoder, value: Any) = encoder.encodeSerializableValue(JsonElement.serializer(), value as JsonElement)
}

/** The only contextual type left: API v2 value sets are plain strings, so no enum needs registering. */
val enumAdapters: SerializersModuleBuilder.() -> Unit = {
    contextual(Any::class, AnySerializer)
}

/** Defaults are not encoded, so unset optional fields are omitted (an absent property is null in POST/PUT and unchanged in PATCH). */
fun configureSerializer() {
    Serializer.kotlinxSerializationAdaptersConfiguration = enumAdapters
    Serializer.kotlinxSerializationJsonConfiguration = { encodeDefaults = false }
}

class GetuApp : Application() {
    override fun onCreate() {
        super.onCreate()
        configureSerializer()
        prefs = getSharedPreferences("getu", Context.MODE_PRIVATE)
        api = Api(this)
        keys = KeyFlow(api, prefs, KeystoreLock(this, "getu.device.${api.baseUrl}"))
        Push.createChannel(this)
        SingletonImageLoader.setSafe { ImageLoader.Builder(it).components { add(OkHttpNetworkFetcherFactory({ api.http })); add(SvgDecoder.Factory()) }.build() }
    }

    companion object {
        // No dependency-injection framework: one Api and one preferences file, built here.
        lateinit var api: Api
        lateinit var prefs: android.content.SharedPreferences
        lateinit var keys: KeyFlow

        // Tests replace this to capture the URL instead of opening a browser.
        // shortcut: plain ACTION_VIEW, not a Custom Tab (androidx.browser is not a dependency), upgrade if the admin should open in-app.
        var openUrl: (Context, String) -> Unit = { c, u -> runCatching { c.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }

        /** Empty except in the test app (staging build), which can switch to the production server; a `var` for tests. */
        var prodUrl = BuildConfig.PROD_API_URL
        /** Feedback sealing keys of the build's server and, in the test app, of production; a `var` for tests. */
        var feedbackPk = BuildConfig.FEEDBACK_PK
        var prodFeedbackPk = BuildConfig.PROD_FEEDBACK_PK
        fun feedbackKey() = pickFeedbackKey(feedbackPk, prodFeedbackPk, prodUrl, prodServer)

        private const val PROD_SERVER = "getu.prodServer"
        val prodServer get() = prefs.getBoolean(PROD_SERVER, false)
        fun serverUrl() = pickServer(BuildConfig.API_URL, prodUrl, prodServer)

        // A new process, so that nothing held in memory for one server (keys, screen data, cookie jar, image loader) reaches the other. Tests replace it.
        var restart: (Context) -> Unit = { c ->
            c.startActivity(Intent.makeRestartActivityTask(android.content.ComponentName(c, MainActivity::class.java)))
            Runtime.getRuntime().exit(0)
        }

        fun useProd(c: Context, on: Boolean) {
            // The push token registration belongs to the server being left, so a later logout on the other one must not send it there.
            prefs.edit().putBoolean(PROD_SERVER, on).remove(Push.TOKEN).commit() // Not apply(): the process ends right after.
            restart(c)
        }

        // Same key as the `sessionStorage` entry in `apps/web/src/emailStep.ts`.
        private const val DISMISSAL = "getu.emailStep"
        fun readDismissal(): Dismissal? = Dismissal.entries.firstOrNull { it.name == prefs.getString(DISMISSAL, null) }
        fun writeDismissal(v: Dismissal?) = prefs.edit().apply { if (v == null) remove(DISMISSAL) else putString(DISMISSAL, v.name) }.apply()
    }
}
