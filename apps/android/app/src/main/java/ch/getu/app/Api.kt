package ch.getu.app

import android.content.Context
import ch.getu.api.apis.AbsencesApi
import ch.getu.api.apis.AttendanceApi
import ch.getu.api.apis.AuthApi
import ch.getu.api.apis.ClubsApi
import ch.getu.api.apis.BoardApi
import ch.getu.api.apis.PayApi
import ch.getu.api.apis.PeopleApi
import ch.getu.api.apis.RulesApi
import ch.getu.api.apis.ScheduleApi
import ch.getu.api.apis.DefaultApi
import ch.getu.api.apis.ElementsApi
import ch.getu.api.apis.FeedbackApi
import ch.getu.api.apis.GymnastsApi
import ch.getu.api.apis.JsApi
import ch.getu.api.apis.SystemApi
import ch.getu.api.infrastructure.ApiClient
import ch.getu.api.models.Gymnast
import ch.getu.api.apis.PlanningApi
import ch.getu.api.models.ElementsImportSummary
import ch.getu.api.models.ElementsPreview
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import retrofit2.Response
import java.io.IOException

/**
 * What the generated client does not do well: the catalogue import sends the file bytes as they are (a typed body would re-serialise
 * 28 MB and change the hash the token is built on), and downloads stream to a file instead of into memory.
 */
interface RawApi {
    @POST("elements/import/preview") suspend fun previewImport(@Body file: RequestBody): Response<ElementsPreview>
    @POST("elements/import") suspend fun applyImport(@Query("token") token: String, @Query("allowMassWithdrawal") allow: Boolean?, @Body file: RequestBody): Response<ElementsImportSummary>
    // the generated request type cannot carry `until: null`
    @PUT("coach-slots/{id}/until") suspend fun setUntil(@Path("id") id: java.util.UUID, @Body body: RequestBody): Response<ch.getu.api.models.CoachSlot>
    @PUT("club/logo") suspend fun putLogo(@Body file: RequestBody): Response<Unit>
    @Streaming @GET("backups/{name}") suspend fun backup(@Path("name") name: String): Response<ResponseBody>
    @Streaming @GET("pay.csv") suspend fun payCsv(@Query("from") from: String, @Query("to") to: String): Response<ResponseBody>
    @Streaming @GET("js/courses/{id}/export.csv") suspend fun jsExport(@Path("id") id: String, @Query("format") format: String, @Query("from") from: String, @Query("to") to: String): Response<ResponseBody>
    @Streaming @GET("audit.csv") suspend fun auditCsv(@Query("area") area: String?, @Query("personId") personId: String?, @Query("from") from: String?, @Query("to") to: String?): Response<ResponseBody>
}

/** `code` is the Problem code from the API (`invalid_credentials`, `rate_limited`, ...); `network` when there was no usable answer. */
class ApiError(val status: Int, val code: String, val retryAfter: Int? = null) : Exception(code)

class Api(context: Context, private val baseUrl: String = BuildConfig.API_URL) {
    private val cookies = context.getSharedPreferences("getu_cookies", Context.MODE_PRIVATE)
    private val jar = PersistentCookieJar(
        { cookies.all.mapNotNull { (k, v) -> (v as? String)?.let { k to it } }.toMap() },
        { m -> cookies.edit().clear().apply { m.forEach { (k, v) -> putString(k, v) } }.apply() },
    )
    // The spec's server is /api/v1 (relative); the host comes from BuildConfig.
    /** Shared with Coil: pictograms are login-only. */
    val http: OkHttpClient = OkHttpClient.Builder().cookieJar(jar).build()
    private val client = ApiClient("$baseUrl/api/v1", http.newBuilder())
    // Plan preview, backup and import work on the whole database or a 28 MB file: more time than the 10 s default.
    private val slowClient = ApiClient("$baseUrl/api/v1", http.newBuilder().readTimeout(120, TimeUnit.SECONDS).writeTimeout(120, TimeUnit.SECONDS))
    fun pictogram(sha: String, thumb: Boolean = false) = "$baseUrl/api/v1/elements/pictograms/$sha" + if (thumb) "?size=thumb" else ""
    fun feedbackScreenshot(id: java.util.UUID) = "$baseUrl/api/v1/feedback/$id/screenshot"
    val auth: AuthApi = client.createService(AuthApi::class.java)
    val default: DefaultApi = client.createService(DefaultApi::class.java)
    val clubs: ClubsApi = client.createService(ClubsApi::class.java)
    val clubLogoUrl = "$baseUrl/api/v1/club/logo"
    val system: SystemApi = client.createService(SystemApi::class.java)
    val schedule: ScheduleApi = client.createService(ScheduleApi::class.java)
    val board: BoardApi = client.createService(BoardApi::class.java)
    val absences: AbsencesApi = client.createService(AbsencesApi::class.java)
    val pay: PayApi = client.createService(PayApi::class.java)
    val people: PeopleApi = client.createService(PeopleApi::class.java)
    val attendance: AttendanceApi = client.createService(AttendanceApi::class.java)
    val elements: ElementsApi = client.createService(ElementsApi::class.java)
    val feedback: FeedbackApi = client.createService(FeedbackApi::class.java)
    val gymnasts: GymnastsApi = client.createService(GymnastsApi::class.java)
    val js: JsApi = client.createService(JsApi::class.java)
    val planning: PlanningApi = slowClient.createService(PlanningApi::class.java)
    val systemSlow: SystemApi = slowClient.createService(SystemApi::class.java)
    val raw: RawApi = slowClient.createService(RawApi::class.java)
    val rules: RulesApi = client.createService(RulesApi::class.java)

    /** Emits when a club route answers 409 club_required: the app goes back to the club selection. */
    val clubRequired = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Emits when a call answers 403 feature_off (a stale screen of a feature the club switched off). */
    val featureOff = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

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
        if (r.code() == 403 && code == "feature_off") featureOff.tryEmit(Unit)
        throw ApiError(r.code(), code, runCatching { p?.get("retryAfter")?.jsonPrimitive?.int }.getOrNull())
    }
}
