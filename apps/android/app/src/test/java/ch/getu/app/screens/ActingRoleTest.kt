@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package ch.getu.app.screens

import androidx.compose.ui.test.onAllNodesWithText
import android.os.Looper
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import ch.getu.app.ContestCrypto
import ch.getu.app.DeepLink
import ch.getu.app.GetuApp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

private const val ADMIN = "00000000-0000-4000-8000-000000000001"
private const val MARCEL = "00000000-0000-4000-8000-000000000002"
private const val DAY = "2026-01-06"
private const val C1 = "00000000-0000-4000-8000-0000000c0001"
private const val SR = "/contests/$C1/entries/00000000-0000-4000-8000-000000000003/scores/SR"
private const val HELD = "[\"club_admin\",\"head_coach\",\"coach\",\"js_coach\"]"

/** «Ansicht wechseln» (ADR 0025): the sheet, the bar as a role and as a person, and the server ending it. */
class ActingRoleTest : ScreenTest() {
    private val asRole = GET_ME.replace(HELD, "[\"coach\"],\"actingRole\":\"coach\"")
    private val asMarcel = GET_ME.replace(HELD, "[\"coach\"],\"actingBy\":{\"id\":\"$ADMIN\",\"name\":\"Lea Muster\"}")
        .replace("\"id\":\"$ADMIN\",\"accountId\"", "\"id\":\"$MARCEL\",\"accountId\"").replace("\"name\":\"Lea Muster\",\"emailVerified\"", "\"name\":\"Marcel Beispiel\",\"emailVerified\"")

    override fun stubs() {
        server.on("GET", "/me/acting-options", """{"roles":["coach","head_coach","js_coach"],"people":[{"id":"$MARCEL","name":"Marcel Beispiel","roles":["coach"],"groupIds":["00000000-0000-4000-8000-000000000070"]}]}""")
        server.on("PUT", "/me/acting-role", asRole)
        server.on("PUT", "/me/acting-person", asMarcel)
        server.on("DELETE", "/me/acting-person", GET_ME)
        when (testName) {
            "personSeesTheBarAndNoSettings" -> server.on("GET", "/me", asMarcel)
            "unsavedAttendanceAsksBeforeTheViewEnds" -> server.on("GET", "/me", asRole)
            "refusedSaveSaysItWasNotStored" -> {
                server.on("GET", "/me", asMarcel)
                server.on("GET", "/attendance", javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText().replace("__TODAY__", DAY))
                server.problem("PUT", "/attendance/$DAY", 409, "acting_ended")
            }
            "endedByAReadCountsTheUnsavedAttendance" -> server.on("GET", "/me", asMarcel)
            "anUnsavedGradeStopsTheSwitch" -> {
                server.on("GET", "/me", asRole.replace("\"lists\"]", "\"lists\",\"contests\"]"))
                ContestCrypto.ready = { true }
                ContestCrypto.open = { _, _, ct -> ct.removePrefix("ct:") }
                ContestCrypto.seal = { _, _, v -> "ct:$v" }
            }
            "failedReadsEndTheViewOnce" -> {
                server.on("GET", "/me", asMarcel)
                server.problem("GET", "/plan", 409, "acting_ended")
                server.problem("GET", "/me/tasks", 409, "acting_ended")
            }
            "endedBeforeTheStartSaysSo" -> server.problem("GET", "/me", 409, "acting_ended")
        }
    }

    @After fun keysBack() {
        ContestCrypto.ready = { GetuApp.keys.clubKeys.isNotEmpty() }
        ContestCrypto.open = { f, r, ct -> GetuApp.keys.open(f, r, ct) }
        ContestCrypto.seal = { f, r, v -> GetuApp.keys.seal(f, r, v) }
    }

    private fun gone(t: String) = compose.waitUntil(10_000) { compose.onAllNodes(hasText(t)).fetchSemanticsNodes().isEmpty() }

    @Test fun rowSwitchesTheRoleAndBeendenReturns() {
        option("Ansicht wechseln")
        tap("Hauptleitung")
        waitFor("Du handelst als")
        assertEquals("""{"role":"head_coach"}""", server.sent("PUT", "/me/acting-role").single().body!!.utf8())
        tap("Beenden")
        waitFor("Du bist wieder Lea Muster.")
        gone("Du handelst als")
    }

    @Test fun searchFindsAPersonByGroupAndSwitches() {
        option("Ansicht wechseln")
        // The field needs the options, the people and the groups; on a busy machine that has taken over the default 10 s.
        waitFor("Person suchen")
        type("Person suchen", "Gruppe")
        waitFor("1 Treffer")
        waitFor("Leitung, Gruppe A")
        tap("Marcel Beispiel")
        waitFor("Du handelst als")
        assertEquals("""{"personId":"$MARCEL"}""", server.sent("PUT", "/me/acting-person").single().body!!.utf8())
    }

    /**
     * The app runs effects on the main thread only. A test that resumes them on OkHttp's thread writes state there, which races the
     * recomposition: the sheet then sometimes stayed on «Lädt …» for good. The late answer makes the resumption certain to come from outside.
     */
    @Test fun aLateAnswerIsHandledOnTheMainThread() {
        server.on("GET", "/groups", "[]", delayMs = 1_000)
        val offMain = java.util.concurrent.CopyOnWriteArrayList<String>()
        option("Ansicht wechseln")
        awaitSent("GET", "/me/acting-options")
        val observer = Snapshot.registerGlobalWriteObserver { if (!Looper.getMainLooper().isCurrentThread) offMain += Thread.currentThread().name }
        try { waitFor("Person suchen") } finally { observer.dispose() }
        assertEquals(emptyList<String>(), offMain.toList())
    }

    @Test fun personSeesTheBarAndNoSettings() {
        waitFor("Du handelst als")
        waitFor("Marcel Beispiel")
        shot("acting-person")
        option("Benachrichtigungen")
        waitFor("Nur Marcel kann das ändern")
        assertEquals(0, server.sent("GET", "/me/preferences").size)
    }

    @Test fun unsavedAttendanceAsksBeforeTheViewEnds() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Beenden")
        waitFor("Ungespeicherte Änderungen")
        tap("Abbrechen")
        assertEquals(0, server.sent("DELETE", "/me/acting-person").size)
        tap("Beenden")
        tap("Verwerfen")
        awaitSent("DELETE", "/me/acting-person")
        gone("Du handelst als")
    }

    @Test fun refusedSaveSaysItWasNotStored() {
        waitFor("Du handelst als")
        DeepLink.pending.value = "anwesend?date=$DAY"
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        waitFor("Die Ansicht als Marcel Beispiel ist beendet.")
        waitFor("Deine letzte Änderung wurde nicht gespeichert. Du bist wieder Lea Muster.")
        assertEquals(1, server.sent("DELETE", "/me/acting-person").size)
        tap("Verstanden")
        gone("Die Ansicht als Marcel Beispiel ist beendet.")
    }

    @Test fun endedByAReadCountsTheUnsavedAttendance() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        server.problem("GET", "/me/tasks", 409, "acting_ended")
        compose.onAllNodes(hasText("Offen"))[0].performClick() // The segment; a Leitung slot below says «Offen» too.
        waitFor("Deine letzte Änderung wurde nicht gespeichert. Du bist wieder Lea Muster.")
        // The screens are rebuilt for oneself, so the marks made as the other person are gone.
        tap("Verstanden")
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onAllNodesWithText("Speichern").assertCountEquals(0)
    }

    @Test fun anUnsavedGradeStopsTheSwitch() {
        more("Wettkämpfe")
        tap("Noten erfassen")
        waitFor("Jede Note wird sofort gespeichert.", substring = true)
        click("Schaukelringe, 0 von 2 Noten")
        val cell = hasContentDescription("Jasmin Probe, Schaukelringe") and hasSetTextAction()
        compose.onNode(cell).performTextInput("935")
        compose.onNode(cell).performImeAction()
        waitFor("Nicht gespeichert, nochmals senden") // The server has no answer for this PUT.
        tap("Beenden") // The screen with the grade asks before anything happens.
        waitFor("Nicht gespeicherte Noten")
        assertEquals(0, server.sent("DELETE", "/me/acting-person").size)
        tap("Abbrechen")
        waitFor("Nicht gespeichert, nochmals senden")
        // Emptying the field drops a grade the server does not have.
        compose.onNode(cell).performTextClearance()
        compose.onNode(cell).performImeAction()
        tap("Beenden")
        awaitSent("DELETE", "/me/acting-person")
        // Leaving tries the failed grade once more, with the same envelope; emptying the field adds nothing.
        val puts = server.sent("PUT", SR).map { bodyOf(it) }
        assertEquals(2, puts.size)
        assertEquals(puts[0], puts[1])
    }

    @Test fun failedReadsEndTheViewOnce() {
        waitFor("Die Ansicht als Marcel Beispiel ist beendet.")
        waitFor("Du bist wieder Lea Muster.")
        compose.waitForIdle()
        assertEquals(1, server.sent("DELETE", "/me/acting-person").size)
    }

    @Test fun endedBeforeTheStartSaysSo() {
        waitFor("Die Ansicht als andere Person ist beendet.")
        waitFor("Du bist wieder Lea Muster.")
        compose.onAllNodes(hasText("Du handelst als")).assertCountEquals(0)
    }
}
