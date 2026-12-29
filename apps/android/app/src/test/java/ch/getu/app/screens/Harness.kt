@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package ch.getu.app.screens

import android.app.Application
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performTextInput
import kotlinx.serialization.json.jsonObject
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.getu.app.Api
import ch.getu.app.GetuApp
import ch.getu.app.MainActivity
import ch.getu.app.configureSerializer
import ch.getu.app.crypto.KeyFlow
import com.github.takahirom.roborazzi.captureScreenRoboImage
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.rules.ExternalResource
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.LocalDate
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A fake GeTu server on localhost. A request `METHOD /api/v2/a/b?x` is answered from the fixture `api/METHOD_a_b.json`
 * (`__TODAY__` and `__TODAY+n__` become dates), or from an override set with [on] or, per day, [onDay]. No fixture: 404 `not_found`.
 */
class FakeServer : ExternalResource() {
    private val server = MockWebServer()
    private val overrides = HashMap<String, MockResponse>()
    val requests = CopyOnWriteArrayList<RecordedRequest>()

    /** Bodies are strings; `status` 200 by default. Set before the screen is opened. */
    fun on(method: String, path: String, body: String = "{}", status: Int = 200, delayMs: Long = 0) {
        overrides["$method $path"] = MockResponse.Builder().code(status).addHeader("Content-Type", "application/json").body(body).headersDelay(delayMs, java.util.concurrent.TimeUnit.MILLISECONDS).build()
    }

    private val first = java.util.concurrent.ConcurrentHashMap<String, MockResponse>()

    /** Answers the next such request only; after it [on] applies again. */
    fun once(method: String, path: String, body: String) {
        first["$method $path"] = MockResponse.Builder().addHeader("Content-Type", "application/json").body(body).build()
    }

    private val days = HashMap<String, Pair<String, Long>>()

    /** Answers `GET /attendance?date=` for that date with `body` after `delayMs`, so a test can make one day slower than another. */
    fun onDay(date: String, body: String, delayMs: Long = 0) { days[date] = body to delayMs }

    fun problem(method: String, path: String, status: Int, code: String) =
        on(method, path, """{"type":"about:blank","title":"$code","status":$status,"code":"$code"}""", status)

    /** Answer with a fixture file's content (dates filled in), e.g. the PUT that returns the same day as the GET. */
    fun onFixture(method: String, path: String, fixture: String) =
        on(method, path, dates(javaClass.classLoader!!.getResource("api/$fixture.json")!!.readText()))

    /** Recorded requests, e.g. `sent("POST", "/auth/session")`. Path without the `/api/v2` prefix and without the query. */
    fun sent(method: String, path: String) = requests.filter { it.method == method && it.url.encodedPath == "/api/v2$path" }

    override fun before() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += request
                val path = request.url.encodedPath.removePrefix("/api/v2")
                val key = "${request.method} $path"
                days[request.url.queryParameter("date")]?.takeIf { key == "GET /attendance" }?.let { (b, ms) ->
                    return MockResponse.Builder().addHeader("Content-Type", "application/json").body(b).headersDelay(ms, java.util.concurrent.TimeUnit.MILLISECONDS).build()
                }
                first.remove(key)?.let { return it }
                overrides[key]?.let { return it }
                val name = "api/${request.method}${path.replace('/', '_')}${if (request.url.queryParameter("state") == "mine") "_mine" else ""}.json"
                val text = javaClass.classLoader!!.getResource(name)?.readText()
                    ?: return MockResponse.Builder().code(404).addHeader("Content-Type", "application/json")
                        .body("""{"type":"about:blank","title":"nf","status":404,"code":"not_found"}""").build()
                return MockResponse.Builder().code(200).addHeader("Content-Type", "application/json").body(dates(text)).build()
            }
        }
        server.start()
    }

    override fun after() = server.close()

    val url get() = server.url("/").toString().trimEnd('/')
}

/** The day every screen test runs on: a fixed one, so that no result depends on the date of the run. */
val TODAY: LocalDate = LocalDate.parse("2026-12-28")

fun dates(s: String): String = Regex("__TODAY(?:\\+(\\d+))?__").replace(s) { TODAY.plusDays((it.groupValues[1].ifEmpty { "0" }).toLong()).toString() }

private const val W360 = "w360dp-h740dp-xhdpi"

/** GetuApp minus the second `configureSerializer()` (the generated Serializer is a JVM singleton; Robolectric, the JVM test runner, builds the application per test) and the Coil loader. */
class TestApp : Application() {
    override fun onCreate() {
        super.onCreate()
        if (!configured) { configureSerializer(); configured = true }
        GetuApp.prefs = getSharedPreferences("getu", MODE_PRIVATE)
    }
    private companion object { var configured = false }
}

/**
 * Base for screen tests: the real app (MainActivity) against [server], logged in unless the test says otherwise.
 * The v2 rule queues effects on the test thread, as the app does on the main thread; the old one resumed them on OkHttp's thread.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
// SDK 37: Espresso (the Android UI test library, using InputManager.getInstance) does not run on it yet.
@Config(sdk = [36], qualifiers = W360, application = TestApp::class)
abstract class ScreenTest {
    private val name = org.junit.rules.TestName()
    val testName: String get() = name.methodName
    val server = FakeServer()
    val compose: AndroidComposeTestRule<androidx.test.ext.junit.rules.ActivityScenarioRule<MainActivity>, MainActivity> = createAndroidComposeRule<MainActivity>(kotlinx.coroutines.CoroutineExceptionHandler { _, e -> println("CEH " + e.stackTraceToString().take(1500)) })

    // The app is built at activity start, so the server and the replaced Api must exist before the compose rule launches it.
    private val swap = object : ExternalResource() {
        override fun before() {
            val app = ApplicationProvider.getApplicationContext<Application>()
            GetuApp.api = Api(app, server.url).also { it.forgetSession() }
            GetuApp.keys = KeyFlow(GetuApp.api, GetuApp.prefs)
            ch.getu.app.logic.clock = java.time.Clock.fixed(TODAY.atTime(12, 0).atZone(java.time.ZoneId.of("Europe/Zurich")).toInstant(), java.time.ZoneId.of("Europe/Zurich"))
            // Both outlive an activity, so one test's leftovers would reach the next.
            ch.getu.app.openGrades.clear()
            ch.getu.app.typedDrafts.clear()
            stubs()
        }
    }

    @get:org.junit.Rule val chain: TestRule = RuleChain.outerRule(name).around(server).around(swap).around(compose)

    /** Overrides for this test class ([FakeServer.on]); they must exist before the activity starts and loads the first screen. */
    open fun stubs() {}

    fun text(t: String): SemanticsNodeInteraction = compose.onNodeWithText(t)

    /** Network answers arrive off the compose clock: wait for the text instead of idling. */
    fun waitFor(t: String, substring: Boolean = false) = try {
        compose.waitUntil(10_000) { compose.onAllNodes(androidx.compose.ui.test.hasText(t, substring)).fetchSemanticsNodes().isNotEmpty() }
    } catch (e: Throwable) { println("TREE for '$t': " + compose.onAllNodes(androidx.compose.ui.test.isRoot()).onLast().printToString()); throw e }

    /** Click the last node with this text: a title and its button can share it (the button comes later). */
    // The Admin list is longer than the test screen: scroll the row into view when there is a list around it.
    fun tap(t: String) { waitFor(t); val n = compose.onAllNodesWithText(t).onLast(); runCatching { n.performScrollTo() }; n.performClick() }

    /** A bottom-bar tab (its label is also a title elsewhere, so match the clickable one). */
    fun tab(label: String) { val m = hasText(label) and hasClickAction(); compose.waitUntilAtLeastOneExists(m, 10_000); compose.onNode(m).performClick() }

    /** «Mehr» sheet, then one of its rows. */
    fun more(row: String) { tab("Mehr"); waitFor(row); tap(row) }

    /** A row of «Optionen», which the «Mehr» sheet opens. */
    fun option(row: String) { more("Optionen"); tap(row) }

    /** A text field by its content description (the label), e.g. `type("Name", "Neu")`. */
    fun type(desc: String, value: String) {
        val m = hasContentDescription(desc) and hasSetTextAction()
        compose.waitUntilAtLeastOneExists(m, 10_000)
        compose.onNode(m).performTextInput(value)
    }

    fun click(desc: String) { val m = hasContentDescription(desc, substring = true); compose.waitUntilAtLeastOneExists(m, 10_000); compose.onNode(m).performScrollTo().performClick() }

    /** Body of the last request, as JSON. */
    fun bodyOf(r: mockwebserver3.RecordedRequest) = kotlinx.serialization.json.Json.parseToJsonElement(r.body!!.utf8()).jsonObject

    /** Screenshot at 360 dp and, with font scale 2, at 200 % text (the activity is recreated, so state held in ViewModels stays). */
    /** Waits until the app has sent `method path`; on failure says what it did send. */
    fun awaitSent(method: String, path: String) = try {
        compose.waitUntil(10_000) { server.sent(method, path).isNotEmpty() }
    } catch (e: Throwable) { throw AssertionError("No $method $path. Sent: " + server.requests.map { it.method + " " + it.url.encodedPath }, e) }

    fun shot(name: String) {
        if (System.getProperty("roborazzi.test.record") != "true") return // screenshots only with `pnpm android:screens`
        captureScreenRoboImage("build/outputs/roborazzi/$name.png")
        org.robolectric.RuntimeEnvironment.setFontScale(2f)
        compose.activityRule.scenario.recreate()
        compose.waitForIdle()
        captureScreenRoboImage("build/outputs/roborazzi/$name-font200.png")
        org.robolectric.RuntimeEnvironment.setFontScale(1f)
    }
}
