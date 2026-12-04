package ch.getu.app

import android.app.Application
import android.content.Context
import ch.getu.api.infrastructure.Serializer
import ch.getu.api.models.AbsenceKind
import ch.getu.api.models.Apparatus
import ch.getu.api.models.CalendarKind
import ch.getu.api.models.NullableApparatus
import ch.getu.api.models.RegisterMyDeviceRequest
import ch.getu.api.models.NullableCategory
import ch.getu.api.models.AttendanceKind
import ch.getu.api.models.CoachFunction
import ch.getu.api.models.DisciplineCode
import ch.getu.api.models.ClubStatus
import ch.getu.api.models.Feature
import ch.getu.api.models.FeedbackKind
import ch.getu.api.models.Role
import ch.getu.api.models.Section
import ch.getu.api.models.SlotOrigin
import ch.getu.api.models.TrainingColor
import ch.getu.api.models.TrainingStatus
import ch.getu.app.logic.Dismissal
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

// The generator marks enums @Contextual but does not register them: every enum the app decodes must be listed here (SerializerTest decodes each response type).
val enumAdapters: SerializersModuleBuilder.() -> Unit = {
    contextual(Any::class, AnySerializer)
    contextual(FeedbackKind.serializer())
    contextual(Feature.serializer())
    contextual(ClubStatus.serializer())
    contextual(Role.serializer())
    contextual(CalendarKind.serializer())
    contextual(Section.serializer())
    contextual(DisciplineCode.serializer())
    contextual(TrainingStatus.serializer())
    contextual(TrainingColor.serializer())
    contextual(SlotOrigin.serializer())
    contextual(AbsenceKind.serializer())
    contextual(AttendanceKind.serializer())
    contextual(CoachFunction.serializer())
    contextual(RegisterMyDeviceRequest.Platform.serializer())
    contextual(Apparatus.serializer())
    contextual(NullableApparatus.serializer())
    contextual(NullableCategory.serializer())
}

/** Enums registered; defaults not encoded, so unset optional fields are omitted (a PATCH with `status: null` would be a 400) while a required null (assign `personId`) is still sent. */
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
        Push.createChannel(this)
        SingletonImageLoader.setSafe { ImageLoader.Builder(it).components { add(OkHttpNetworkFetcherFactory({ api.http })); add(SvgDecoder.Factory()) }.build() }
    }

    companion object {
        // No DI framework: one Api and one prefs file, built here.
        lateinit var api: Api
        lateinit var prefs: android.content.SharedPreferences

        // Same key as the web's sessionStorage entry.
        private const val DISMISSAL = "getu.emailStep"
        fun readDismissal(): Dismissal? = Dismissal.entries.firstOrNull { it.name == prefs.getString(DISMISSAL, null) }
        fun writeDismissal(v: Dismissal?) = prefs.edit().apply { if (v == null) remove(DISMISSAL) else putString(DISMISSAL, v.name) }.apply()
    }
}
