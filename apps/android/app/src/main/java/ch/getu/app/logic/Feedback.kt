package ch.getu.app.logic

import ch.getu.api.models.CreateFeedbackRequest
import ch.getu.api.models.FeedbackClient
import ch.getu.api.models.FeedbackPage
import ch.getu.api.models.FeedbackScreenshot
import ch.getu.api.models.FeedbackScreenshotSealed
import ch.getu.app.ApiError
import ch.getu.app.crypto.Sodium
import ch.getu.app.crypto.b64

// Port of apps/web/src/feedback.ts. Change both sides together; the test cases are the same.

const val TEXT_MIN = 5
const val TEXT_MAX = 5000
data class FeedbackDraft(val kind: String = FeedbackKind.bug, val text: String = "", val withPage: Boolean = true)

val KINDS = listOf(FeedbackKind.bug to "Fehler", FeedbackKind.idea to "Verbesserung", FeedbackKind.question to "Frage")

private val PATH = Regex("""/(?!/)[^:\\\x00-\x1f\x7f]*""")

/** Same rule as `api/openapi.yaml`: relative app path, no scheme, colon, backslash or control character. */
fun validPath(p: String) = PATH.matches(p) && p.length <= 500

/** The page as the person sees it right now; null when its path would be rejected (then nothing is sent). */
fun capturePage(pathname: String, search: String, h1: String?): FeedbackPage? {
    val path = (pathname + search).take(500)
    if (!validPath(path)) return null
    return FeedbackPage(path, (h1 ?: "").replace(Regex("\\s+"), " ").trim().take(200))
}

/** Error text for the text field, '' when fine. */
fun textError(text: String): String {
    val n = text.trim().length
    return if (n < TEXT_MIN) "Schreibe mindestens $TEXT_MIN Zeichen." else if (n > TEXT_MAX) "Höchstens $TEXT_MAX Zeichen." else ""
}

fun buildBody(d: FeedbackDraft, page: FeedbackPage?, client: FeedbackClient) = CreateFeedbackRequest(
    kind = d.kind,
    client = FeedbackClient(client.version.take(100), client.userAgent.take(500), maxOf(0, client.viewportWidth)),
    text = d.text.trim(),
    page = if (d.withPage) page else null,
)

/**
 * The wire body of `POST /feedback` (crypto spec §9): with a feedback public key (hex) the text and the opted-in JPEG leave only sealed to it.
 * Call `Sodium.init()` first. Mirrors `feedbackWire` of apps/web/src/crypto/support.ts.
 */
fun feedbackWire(body: CreateFeedbackRequest, jpeg: ByteArray?, pk: String): CreateFeedbackRequest {
    val type = "image/jpeg"
    if (pk.isEmpty()) return body.copy(screenshot = jpeg?.let { FeedbackScreenshot(type, java.util.Base64.getEncoder().encodeToString(it)) })
    val key = pk.hexToByteArray()
    fun seal(plain: ByteArray) = b64(byteArrayOf(1) + Sodium.seal(plain, key))
    return body.copy(text = null, textSealed = seal(body.text!!.toByteArray()), screenshotSealed = jpeg?.let { FeedbackScreenshotSealed(type, seal(it)) })
}

fun sendError(e: Throwable): String =
    if (e is ApiError && e.status == 429) "Du hast gerade viel geschickt. Versuche es in ${maxOf(1, Math.ceil((e.retryAfter ?: 60) / 60.0).toInt())} Min. nochmals."
    else if (e is ApiError && e.code == "validation") "Das Feedback ist nicht gültig. Prüfe den Text."
    else "Das hat nicht geklappt. Dein Text bleibt erhalten, versuche es nochmals."

const val THANKS = "Danke! Dein Feedback ist angekommen."
