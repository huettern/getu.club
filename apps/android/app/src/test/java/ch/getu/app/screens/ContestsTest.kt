package ch.getu.app.screens

import ch.getu.app.GetuApp
import org.junit.Assert.assertFalse
import kotlinx.coroutines.runBlocking
import androidx.compose.ui.test.performClick

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import ch.getu.app.ContestCrypto
import ch.getu.app.contestClock
import ch.getu.app.contestRefreshMs
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val CONTESTS = "\"features\":[\"trainingsplan\",\"attendance\",\"elements\",\"lists\",\"contests\"]"
private const val C1 = "00000000-0000-4000-8000-0000000c0001"
private const val C3 = "00000000-0000-4000-8000-0000000c0003"
private const val JASMIN = "00000000-0000-4000-8000-000000000003"
private const val SR = "/contests/$C1/entries/$JASMIN/scores/SR"

/** Wettkämpfe on the phone. The keys are replaced: an envelope is «ct:» and the text. */
class ContestsTest : ScreenTest() {
    private fun raw(name: String) = dates(javaClass.classLoader!!.getResource("api/$name.json")!!.readText())

    override fun stubs() {
        val roles = if (testName == "aPlainCoachDoesNotEnterGradesOfAClosedContest") "[\"coach\"]" else "[\"club_admin\",\"head_coach\",\"coach\",\"js_coach\"]"
        server.on("GET", "/me", GET_ME.replace("\"features\":[\"trainingsplan\",\"attendance\",\"elements\",\"lists\"]", CONTESTS).replace("\"roles\":[\"club_admin\",\"head_coach\",\"coach\",\"js_coach\"]", "\"roles\":$roles"))
        contestClock = { 0L }
        ContestCrypto.ready = { testName != "withoutKeysTheListSaysSo" }
        ContestCrypto.open = { _, _, ct -> ct.removePrefix("ct:") }
        ContestCrypto.seal = { _, _, v -> "ct:$v" }
        if (testName == "startHasNoTileWithoutALiveContest") server.on("GET", "/contests", raw("GET_contests").replace("\"status\": \"live\"", "\"status\": \"planned\""))
        if (testName == "gradesAreSavedOneByOne") server.on("PUT", SR, """{"id":"00000000-0000-4000-8000-000000009999","discipline":"SR","valueCt":"ct:935","updatedAt":"2027-03-20T10:05:00Z"}""")
    }

    @After fun keysBack() {
        ContestCrypto.ready = { ch.getu.app.GetuApp.keys.clubKeys.isNotEmpty() }
        ContestCrypto.open = { f, r, ct -> ch.getu.app.GetuApp.keys.open(f, r, ct) }
        ContestCrypto.seal = { f, r, v -> ch.getu.app.GetuApp.keys.seal(f, r, v) }
        contestRefreshMs = 15_000L
        contestClock = System::currentTimeMillis
    }

    private fun cell(desc: String) = compose.onNode(hasContentDescription(desc) and hasSetTextAction())
    private fun openNoten() { more("Wettkämpfe"); tap("Noten erfassen"); waitFor("Jede Note wird sofort gespeichert.", substring = true) }
    private fun pickSr() { click("Schaukelringe, 0 von 2 Noten"); waitFor("0 von 2 Noten") }

    @Test fun startShowsTheLiveTileAndItsRanking() {
        waitFor("Vereinsmeisterschaft")
        waitFor("3 von 8 Noten", substring = true)
        shot("wettkampf-start")
        tap("Rangliste ansehen")
        waitFor("Zwischenstand, aktualisiert vor 0 Sekunden")
        waitFor("K3, 4 Geräte")
        waitFor("Jasmin Probe")
        waitFor("2 von 4 Geräten", substring = true)
        shot("wettkampf-live-rangliste")
    }

    @Test fun startHasNoTileWithoutALiveContest() {
        waitFor("Hoi Lea")
        compose.waitUntil(10_000) { server.sent("GET", "/contests").isNotEmpty() }
        compose.onAllNodes(hasText("Noten erfassen")).assertCountEquals(0)
    }

    @Test fun theListShowsLivePlannedAndClosed() {
        more("Wettkämpfe")
        waitFor("Geplant")
        waitFor("Regionalmeisterschaft")
        waitFor("noch keine Turner:innen", substring = true)
        waitFor("Abgeschlossen, Saison", substring = true)
        waitFor("Frühlingswettkampf")
        waitFor("2 Turner:innen", substring = true)
        shot("wettkaempfe")
    }

    @Test fun withoutKeysTheListSaysSo() {
        more("Wettkämpfe")
        waitFor("Die Schlüssel deines Vereins sind noch nicht eingerichtet.", substring = true)
        assertEquals(0, server.sent("GET", "/contests").size)
    }

    @Test fun gradesAreSavedOneByOne() {
        openNoten()
        waitFor("3 von 8 Noten", substring = true)
        pickSr()
        cell("Jasmin Probe, Schaukelringe").performTextInput("935")
        cell("Jasmin Probe, Schaukelringe").performImeAction()
        compose.waitForIdle()
        awaitSent("PUT", SR)
        val b = bodyOf(server.sent("PUT", SR).single())
        assertEquals("ct:935", b.getValue("valueCt").jsonPrimitive.content)
        assertTrue(b.getValue("id").jsonPrimitive.content.length == 36)
        waitFor("1 von 2 Noten")
        compose.onAllNodes(hasText("Nicht gespeichert, nochmals senden")).assertCountEquals(0)
        assertEquals(0, server.sent("PUT", "/contests/$C1/entries/00000000-0000-4000-8000-000000000004/scores/SR").size)
        shot("wettkampf-noten")
    }

    @Test fun aFailedSaveKeepsTheValueAndCanBeSentAgain() {
        openNoten()
        pickSr()
        cell("Jasmin Probe, Schaukelringe").performTextInput("9,35")
        cell("Jasmin Probe, Schaukelringe").performImeAction()
        waitFor("Nicht gespeichert, nochmals senden")
        assertEquals(1, server.sent("PUT", SR).size)
        compose.onNode(hasText("9,35")).assertExists() // the typed text stays
        server.on("PUT", SR, """{"id":"00000000-0000-4000-8000-000000009999","discipline":"SR","valueCt":"ct:935","updatedAt":"2027-03-20T10:05:00Z"}""")
        tap("Nicht gespeichert, nochmals senden")
        compose.waitForIdle()
        compose.waitUntil(10_000) { server.sent("PUT", SR).size == 2 }
        // The same row id both times: a grade that did arrive keeps its id (`list_stale` otherwise).
        assertEquals(bodyOf(server.sent("PUT", SR)[0]).getValue("id"), bodyOf(server.sent("PUT", SR)[1]).getValue("id"))
        waitFor("1 von 2 Noten")
    }

    @Test fun aGradeOutOfRangeIsNotSent() {
        openNoten()
        pickSr()
        cell("Jasmin Probe, Schaukelringe").performTextInput("10.5")
        cell("Jasmin Probe, Schaukelringe").performImeAction()
        waitFor("0.00 bis 10.00")
        assertEquals(0, server.sent("PUT", SR).size)
    }

    @Test fun theRefreshNeverReplacesAGradeBeingTyped() {
        contestRefreshMs = 300
        openNoten()
        pickSr()
        cell("Jasmin Probe, Schaukelringe").performTextInput("93")
        // Another coach grades the same cell meanwhile; the next refreshes bring it.
        server.on("GET", "/contests/$C1", raw("GET_contests_$C1").replaceFirst("\"scores\": [", "\"scores\": [{\"id\": \"00000000-0000-4000-8000-000000509999\", \"discipline\": \"SR\", \"valueCt\": \"ct:800\", \"updatedAt\": \"2027-03-20T10:06:00Z\"},"))
        val before = server.sent("GET", "/contests/$C1").size
        compose.waitUntil(10_000) { server.sent("GET", "/contests/$C1").size >= before + 2 }
        compose.waitForIdle()
        compose.onNode(hasText("93")).assertExists()
        compose.onAllNodes(hasText("8.00")).assertCountEquals(0)
    }

    @Test fun aHeadCoachCanCorrectAClosedContest() {
        more("Wettkämpfe")
        tap("Frühlingswettkampf")
        waitFor("In der Jahresrangliste")
        waitFor("Noten")
        shot("wettkampf-geschlossen")
    }

    @Test fun aPlainCoachDoesNotEnterGradesOfAClosedContest() {
        more("Wettkämpfe")
        tap("Frühlingswettkampf")
        waitFor("In der Jahresrangliste")
        waitFor("K3, 4 Geräte")
        compose.onAllNodes(hasText("Noten")).assertCountEquals(0)
    }

    @Test fun theJahresranglisteAndTheGymnastView() {
        more("Wettkämpfe")
        tap("Jahresrangliste")
        waitFor("Bestes Total der Saison")
        waitFor("37.05") // Jasmin: 9.25 + 9.40 + 9.10 + 9.30
        shot("jahresrangliste")
        tap("Ganzer Verein")
        waitFor("Bester Durchschnitt pro Gerät", substring = true)
        waitFor("9.26") // 3705 / 4 = 926.25
        tap("Jasmin Probe")
        waitFor("Bestleistung K3")
        waitFor("Bestnoten pro Gerät")
        waitFor("Entwicklung")
        compose.onNode(hasContentDescription("Total pro Wettkampf: K2 36.15, danach K3 37.05", substring = true)).assertExists()
        waitFor("Alle Wettkämpfe")
        shot("turnerin")
        compose.onNode(hasText("Alle Wettkämpfe")).performScrollTo()
        shot("turnerin-entwicklung")
    }

    @Test fun leavingWithAGradeThatDidNotSaveAsksFirst() {
        openNoten()
        pickSr()
        cell("Jasmin Probe, Schaukelringe").performTextInput("935")
        cell("Jasmin Probe, Schaukelringe").performImeAction()
        waitFor("Nicht gespeichert, nochmals senden")
        compose.onNode(hasContentDescription("Zurück")).performClick()
        waitFor("Nicht gespeicherte Noten")
        tap("Abbrechen")
        waitFor("Nicht gespeichert, nochmals senden")
        compose.onNode(hasContentDescription("Zurück")).performClick()
        tap("Verwerfen")
        waitFor("Noten erfassen")
    }

    /** A screen the server or a banner took away leaves its grades behind without having asked. */
    @Test fun gradesLeftByAnEndedSessionGoWhenSomeoneElseSignsIn() {
        waitFor("Hoi Lea")
        val me = runBlocking { GetuApp.api.call { GetuApp.api.auth.getMe() } }
        val app = androidx.lifecycle.ViewModelProvider(compose.activity)[ch.getu.app.AppViewModel::class.java]
        compose.runOnUiThread { ch.getu.app.openGrades += ch.getu.app.ContestViewModel().apply { edit("a|b", "9,35") } }
        server.problem("GET", "/me", 401, "unauthenticated")
        runBlocking { runCatching { GetuApp.api.call { GetuApp.api.auth.getMe() } } }
        waitFor("Anmelden")
        compose.runOnUiThread { app.setMe(me) }
        assertTrue(ch.getu.app.unsavedGrades())
        compose.runOnUiThread { app.setMe(null); app.setMe(me.copy(id = java.util.UUID.randomUUID())) }
        assertFalse(ch.getu.app.unsavedGrades())
    }

    @Test fun aFailedGradeLeftBehindIsAskedAboutAtLogout() {
        waitFor("Vereinsmeisterschaft")
        val app = androidx.lifecycle.ViewModelProvider(compose.activity)[ch.getu.app.AppViewModel::class.java]
        compose.runOnUiThread {
            ch.getu.app.openGrades += ch.getu.app.ContestViewModel().apply { edit("a|b", "9,35") }
            app.logout()
        }
        waitFor("Eine Note ist nicht gespeichert")
        tap("Abbrechen")
        assertTrue(server.sent("DELETE", "/auth/session").isEmpty())
        compose.runOnUiThread { app.logout() }
        tap("Verwerfen")
        awaitSent("DELETE", "/auth/session")
    }
}
