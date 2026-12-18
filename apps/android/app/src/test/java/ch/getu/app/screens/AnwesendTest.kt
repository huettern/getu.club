package ch.getu.app.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.text.TextLayoutResult
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

class AnwesendTest : ScreenTest() {
    private companion object { const val LONG = "Jasmin Schwarzenegger" }

    override fun stubs() {
        if (testName == "loadErrorShowsGermanText") server.problem("GET", "/attendance", 500, "internal")
        else if (testName == "longNamesBreakOnlyAfterSpaceOrHyphen") server.on("GET", "/attendance", dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()).replace("Jasmin Probe", LONG))
        else server.onFixture("PUT", "/attendance/${LocalDate.now()}", "GET_attendance")
    }

    private fun assertBreaksOnlyAfterSpaceOrHyphen() {
        val node = compose.onNode(hasText(LONG)).fetchSemanticsNode()
        val results = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!(results)
        val l = results.single()
        assertTrue(l.lineCount > 1)
        assertTrue(node.boundsInRoot.right < compose.onRoot().fetchSemanticsNode().size.width * 0.6) // first of two columns
        (0 until l.lineCount - 1).forEach { i -> assertTrue(l.layoutInput.text.text[l.getLineEnd(i) - 1] in " -") }
    }

    @Config(qualifiers = "w411dp-h891dp")
    @Test fun longNamesBreakOnlyAfterSpaceOrHyphen() {
        tab("Anwesenheit")
        waitFor(LONG)
        assertBreaksOnlyAfterSpaceOrHyphen()
        compose.onNode(hasText(LONG)).performScrollTo().performClick()
        assertBreaksOnlyAfterSpaceOrHyphen()
    }

    @Test fun saveSendsOnlyTheDelta() {
        tab("Anwesenheit")
        waitFor("Gruppe A", substring = true)
        waitFor("Jasmin Probe")
        shot("anwesend")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        waitFor("noch nicht gespeichert", substring = true)
        tap("Speichern")
        compose.waitUntil(10_000) { server.sent("PUT", "/attendance/${LocalDate.now()}").isNotEmpty() }
        val g = bodyOf(server.sent("PUT", "/attendance/${LocalDate.now()}").single())["groups"].toString()
        assertEquals(true, g.contains("00000000-0000-4000-8000-000000000003") && g.contains("\"removed\":[]"))
    }

    @Test fun noTrainingSavesTheGroupAsEmpty() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Kein Training / niemand da")).performScrollTo().performClick()
        waitFor("✓ Kein Training / niemand da")
        tap("Speichern")
        awaitSent("PUT", "/attendance/${LocalDate.now()}")
        val g = bodyOf(server.sent("PUT", "/attendance/${LocalDate.now()}").single())["groups"].toString()
        assertEquals(true, g.contains("\"empty\":true") && g.contains("\"added\":[]"))
    }

    @Test fun leitungFromThePlanIsSentOnlyOnceConfirmedForThatGroup() {
        tab("Anwesenheit")
        waitFor("Leitung offen")
        waitFor("Offen")
        waitFor("Lea Muster")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        awaitSent("PUT", "/attendance/${LocalDate.now()}")
        assertEquals(false, bodyOf(server.sent("PUT", "/attendance/${LocalDate.now()}").single())["groups"].toString().contains("leaders")) // the plan is never sent implicitly
    }

    @Test fun leitungBestaetigenSendsThePlanLeadersOfThatGroup() {
        tab("Anwesenheit")
        waitFor("Leitung offen")
        compose.onNode(hasText("Leitung bestätigen")).performScrollTo().performClick()
        tap("Speichern")
        awaitSent("PUT", "/attendance/${LocalDate.now()}")
        val g = bodyOf(server.sent("PUT", "/attendance/${LocalDate.now()}").single())["groups"].toString()
        assertEquals(true, g.contains("\"leaders\":[\"00000000-0000-4000-8000-000000000001\"]") && g.contains("\"added\":[]"))
    }

    @Test fun loadErrorShowsGermanText() {
        tab("Anwesenheit")
        waitFor("Die Anwesenheit konnte nicht geladen werden.")
    }

    @Test fun failedDayLoadDropsTheOldDayAndSendsNothing() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        server.problem("GET", "/attendance", 500, "internal")
        compose.onNode(hasContentDescription("Vorheriger Tag")).performClick()
        waitFor("Die Anwesenheit konnte nicht geladen werden.")
        compose.onAllNodesWithText("Jasmin Probe").assertCountEquals(0)
        compose.onAllNodesWithText("Speichern").assertCountEquals(0)
        assertTrue(server.sent("PUT", "/attendance/${LocalDate.now().minusDays(1)}").isEmpty())
    }

    @Test fun thePlanAloneOffersNoSave() {
        tab("Anwesenheit")
        waitFor("Leitung offen")
        compose.onAllNodesWithText("Speichern").assertCountEquals(0)
        assertEquals(0, server.sent("PUT", "/attendance/${LocalDate.now()}").size)
    }

    @Test fun calendarMarksTodayOpenAndThereIsNoExport() {
        tab("Anwesenheit")
        waitFor("Kein Training / niemand da")
        compose.onNode(hasContentDescription("Kalender öffnen", substring = true)).performClick()
        waitFor("${LocalDate.now().dayOfMonth} !")
        compose.onAllNodesWithText("Exportieren").assertCountEquals(0) // the default user is a J+S coach
    }

    @Test fun nichtErfasstSavesTheGroupAsSkipped() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        tap("Nicht erfasst")
        waitFor("✓ Nicht erfasst")
        tap("Speichern")
        awaitSent("PUT", "/attendance/${LocalDate.now()}")
        val g = bodyOf(server.sent("PUT", "/attendance/${LocalDate.now()}").single())["groups"].toString()
        assertEquals(true, g.contains("\"skipped\":true") && !g.contains("\"empty\""))
    }

    @Test fun offenListsTheCatchUpTasksAndATapOpensTheDay() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        tab("Offen")
        waitFor("Gruppe A", substring = true)
        compose.onAllNodesWithText("Gruppe B").assertCountEquals(0) // «Nur meine Gruppen» is the default when an entry is mine
        tap("Alle Gruppen")
        waitFor("Gruppe B", substring = true)
        assertEquals(true, server.sent("GET", "/me/tasks").any { it.url.queryParameter("catchUp") == "true" })
        compose.onNode(hasContentDescription("Gruppe A", substring = true) and hasClickAction()).performClick()
        waitFor("Jasmin Probe")
        compose.waitUntil(10_000) { server.sent("GET", "/attendance").any { it.url.queryParameter("date") == "2026-11-20" } }
    }
}
