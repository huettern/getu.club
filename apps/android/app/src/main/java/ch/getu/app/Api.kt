package ch.getu.app

import android.content.Context
import ch.getu.api.apis.AbsencesApi
import ch.getu.api.apis.AttendanceApi
import ch.getu.api.apis.AuthApi
import ch.getu.api.apis.KeysApi
import ch.getu.app.crypto.LaterApi
import ch.getu.api.apis.ClubsApi
import ch.getu.api.apis.ContestsApi
import ch.getu.api.apis.BoardApi
import ch.getu.api.apis.ParticipantsApi
import ch.getu.api.apis.RulesApi
import ch.getu.api.apis.PayApi
import ch.getu.api.apis.PeopleApi
import ch.getu.api.apis.PrivacyApi
import ch.getu.api.apis.ScheduleApi
import ch.getu.api.apis.ElementsApi
import ch.getu.api.apis.FeedbackApi
import ch.getu.api.apis.SystemApi
import ch.getu.api.infrastructure.ApiClient
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import retrofit2.Response
import java.io.IOException
import java.util.UUID

/** `code` is the Problem code from the API (`invalid_credentials`, `rate_limited`, ...); `network` when there was no usable answer. */
class ApiError(val status: Int, val code: String, val retryAfter: Int? = null, val clubs: List<ClubRef> = emptyList(),
    /** Of a `list_stale` grade save: the stored grade, `JsonNull` for none; null when the answer names none. */
    val current: kotlinx.serialization.json.JsonElement? = null) : Exception(code)

/** A club of a `last_admin` answer to the account deletion. */
data class ClubRef(val id: UUID, val name: String)

class Api(context: Context, val baseUrl: String = GetuApp.serverUrl(), vault: Vault = KeystoreVault()) {
    private val cookies = context.getSharedPreferences("getu_cookies", Context.MODE_PRIVATE)
    private val jar = PersistentCookieJar(
        { cookies.all.mapNotNull { (k, v) -> (v as? String)?.let { k to it } }.toMap() },
        { m -> cookies.edit().clear().apply { m.forEach { (k, v) -> putString(k, v) } }.apply() },
        vault,
    )
    // The contract's server is /api/v2 (a relative path in `api/openapi.yaml`); the host comes from [GetuApp.serverUrl].
    /** Shared with Coil, the image loader, because pictograms need the login cookie. Every request names the build. */
    val http: OkHttpClient = OkHttpClient.Builder().cookieJar(jar)
        // The staging suffix `-<sha>` is not part of the dotted version number.
        .addInterceptor { it.proceed(it.request().newBuilder().header("X-Client", "android/${BuildConfig.VERSION_NAME.substringBefore('-')}").build()) }
        .build()
    private val client = ApiClient("$baseUrl/api/v2", http.newBuilder())
    fun pictogram(sha: String, thumb: Boolean = false) = "$baseUrl/api/v2/packets/getu/elements/pictograms/$sha" + if (thumb) "?size=thumb" else ""
    val auth: AuthApi = client.createService(AuthApi::class.java)
    val keys: KeysApi = client.createService(KeysApi::class.java)
    val later: LaterApi = client.createService(LaterApi::class.java)
    val clubs: ClubsApi = client.createService(ClubsApi::class.java)
    val clubLogoUrl = "$baseUrl/api/v2/club/logo"
    val system: SystemApi = client.createService(SystemApi::class.java)
    val schedule: ScheduleApi = client.createService(ScheduleApi::class.java)
    val board: BoardApi = client.createService(BoardApi::class.java)
    val absences: AbsencesApi = client.createService(AbsencesApi::class.java)
    val pay: PayApi = client.createService(PayApi::class.java)
    val people: PeopleApi = client.createService(PeopleApi::class.java)
    val attendance: AttendanceApi = client.createService(AttendanceApi::class.java)
    val elements: ElementsApi = client.createService(ElementsApi::class.java)
    val feedback: FeedbackApi = client.createService(FeedbackApi::class.java)
    val participants: ParticipantsApi = client.createService(ParticipantsApi::class.java)
    val rules: RulesApi = client.createService(RulesApi::class.java)
    val contests: ContestsApi = client.createService(ContestsApi::class.java)
    val privacy: PrivacyApi = client.createService(PrivacyApi::class.java)

    /** Emits when a club route answers 409 club_required: the app goes back to the club selection. */
    val clubRequired = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Emits when a call answers 403 `privacy_acceptance_required`: the app shows the agreement screen. */
    val privacyRequired = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Emits when a call answers 403 feature_off (a stale screen of a feature the club switched off). */
    val featureOff = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** True once any call answered 426 `client_outdated`: the app shows the update notice instead of the screen. */
    val outdated = MutableStateFlow(false)

    /** Emits when a call answers 409 `acting_ended` (ADR 0025); true when that call was a change, which is then lost. */
    val actingEnded = MutableSharedFlow<Boolean>(extraBufferCapacity = 16)

    /** Emits when any call answers 401: the app goes back to login. */
    val unauthorized = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    fun forgetSession() = jar.clear()

    @Suppress("UNCHECKED_CAST")
    suspend fun <T> call(block: suspend () -> Response<T>): T {
        val r = try { block() } catch (e: IOException) { android.util.Log.w("GetuApi", e); throw ApiError(0, "network") } catch (e: SerializationException) { android.util.Log.w("GetuApi", e); throw ApiError(0, "network") }
        if (r.isSuccessful) return r.body() as T
        val p = runCatching { Json.parseToJsonElement(r.errorBody()!!.string()).jsonObject }.getOrNull()
        val code = p?.get("code")?.jsonPrimitive?.content ?: "unknown"
        if (r.code() == 401 && code == "unauthenticated") unauthorized.tryEmit(Unit)
        // A suspended club is handled like a lost club: back to the selection, which shows it as «Gesperrt».
        if (r.code() == 409 && (code == "club_required" || code == "club_suspended")) clubRequired.tryEmit(Unit)
        if (r.code() == 409 && code == "acting_ended") actingEnded.tryEmit(r.raw().request.method != "GET")
        if (r.code() == 403 && code == "feature_off") featureOff.tryEmit(Unit)
        if (r.code() == 403 && code == "privacy_acceptance_required") privacyRequired.tryEmit(Unit)
        if (r.code() == 426 && code == "client_outdated") outdated.value = true
        val clubs = runCatching { p!!["clubs"]!!.jsonArray.map { it.jsonObject.let { c -> ClubRef(UUID.fromString(c["id"]!!.jsonPrimitive.content), c["name"]!!.jsonPrimitive.content) } } }.getOrDefault(emptyList())
        throw ApiError(r.code(), code, runCatching { p?.get("retryAfter")?.jsonPrimitive?.int }.getOrNull(), clubs, p?.get("current"))
    }
}

/** Client-made row ids, kept until the request succeeds, so that one sent again after a lost answer adds nothing twice; `apps/web/src/api.ts` `once`. */
private val unsent = HashMap<String, List<UUID>>()

suspend fun <T> once(key: String, n: Int, send: suspend (List<UUID>) -> T): T {
    val ids = unsent.getOrPut(key) { List(n) { UUID.randomUUID() } }
    return try { send(ids).also { unsent.remove(key) } }
    catch (e: ApiError) { if (e.code == "id_taken") unsent.remove(key); throw e }
}
