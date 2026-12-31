package ch.getu.app.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.TextLayoutResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

class AnwesendTest : ScreenTest() {
    private companion object { const val LONG = "Jasmin Schwarzenegger" }

    override fun stubs() {
        if (testName == "failedSaveKeepsEditsAndOffersRetry") {
            server.onFixture("GET", "/attendance", "GET_attendance")
            server.problem("PUT", "/attendance/${dates("__TODAY__")}", 500, "internal")
        } else if (testName == "staleSaveOffersReloadAndKeepsTheEdits") {
            server.problem("PUT", "/attendance/${dates("__TODAY__")}", 409, "list_stale")
        } else if (testName == "rotationDuringASaveDoesNotLeaveItStuck" || testName == "theDayIsNotEditableDuringASave") {
            server.on("PUT", "/attendance/${dates("__TODAY__")}", dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()), delayMs = 1_500)
        } else if (testName == "loadErrorShowsGermanText") server.problem("GET", "/attendance", 500, "internal")
        else if (testName.startsWith("sessions")) {
            val raw = dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText())
            val g = raw.substringAfter("\"groups\": [").substringBeforeLast("],\n \"log\"")
            val one = g.replace("\"startTime\": \"18:00\"", "\"sessionId\": \"00000000-0000-4000-8000-0000000000a1\", \"startTime\": \"17:00\"")
            val two = g.replace("\"startTime\": \"18:00\"", "\"sessionId\": \"00000000-0000-4000-8000-0000000000a2\", \"readOnly\": true, \"startTime\": \"19:00\"")
            server.on("GET", "/attendance", raw.replace(g, "$one,$two"))
            server.onFixture("PUT", "/attendance/${dates("__TODAY__")}", "GET_attendance")
        } else if (testName == "longNamesStayOnOneLine") server.on("GET", "/attendance", dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()).replace("Jasmin Probe", LONG))
        else server.onFixture("PUT", "/attendance/${dates("__TODAY__")}", "GET_attendance")
    }

    private fun assertOneLine() {
        val node = compose.onNode(hasText(LONG)).fetchSemanticsNode()
        val results = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!(results)
        assertEquals(1, results.single().lineCount)
    }

    @Config(qualifiers = "w411dp-h891dp")
    @Test fun longNamesStayOnOneLine() {
        tab("Anwesenheit")
        waitFor(LONG)
        assertOneLine()
        compose.onNode(hasText(LONG)).performScrollTo().performClick()
        assertOneLine()
    }

    @Test fun failedSaveKeepsEditsAndOffersRetry() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        waitFor("Erneut versuchen")
        waitFor("noch nicht gespeichert", substring = true)
    }

    @Test fun pullToRefreshIsSkippedWhileEditsArePending() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        waitFor("noch nicht gespeichert", substring = true)
        val loads = server.sent("GET", "/attendance").size
        repeat(3) { compose.onRoot().performTouchInput { swipeDown() } } // scrolls the day back to its top
        compose.onRoot().performTouchInput { swipe(Offset(centerX, 300f), Offset(centerX, 900f), 1_500) } // then a slow drag past the pull threshold
        waitFor("Zuerst speichern, dann aktualisieren.")
        assertEquals(loads, server.sent("GET", "/attendance").size)
        waitFor("noch nicht gespeichert", substring = true)
    }

    @Test fun saveSendsOnlyTheDelta() {
        tab("Anwesenheit")
        waitFor("Gruppe A", substring = true)
        waitFor("Jasmin Probe")
        shot("anwesend")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        waitFor("noch nicht gespeichert", substring = true)
        tap("Speichern")
        compose.waitUntil(10_000) { server.sent("PUT", "/attendance/${TODAY}").isNotEmpty() }
        val g = bodyOf(server.sent("PUT", "/attendance/${TODAY}").single())["groups"].toString()
        assertEquals(true, g.contains("00000000-0000-4000-8000-000000000003") && g.contains("\"removed\":[]"))
    }

    @Test fun sessionsOfOneGroupShowTheirTimeReadOnlyIsGreyedAndTheSaveNamesTheSession() {
        tab("Anwesenheit")
        waitFor("17:00", substring = true)
        waitFor("19:00", substring = true)
        waitFor("Nur lesbar, hier lässt sich nichts ändern.")
        compose.onAllNodes(hasText("Jasmin Probe"))[1].assertIsNotEnabled() // the read-only card
        compose.onAllNodes(hasText("Jasmin Probe"))[0].performScrollTo().performClick()
        tap("Speichern")
        awaitSent("PUT", "/attendance/${TODAY}")
        assertEquals("true", server.sent("GET", "/attendance").first().url.queryParameter("perSession"))
        val g = bodyOf(server.sent("PUT", "/attendance/${TODAY}").single())["groups"].toString()
        assertEquals(true, g.contains("00000000-0000-4000-8000-0000000000a1") && !g.contains("00000000-0000-4000-8000-0000000000a2"))
    }

    @Test fun noTrainingSavesTheGroupAsEmpty() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Kein Training / niemand da")).performScrollTo().performClick()
        waitFor("✓ Kein Training / niemand da")
        tap("Speichern")
        awaitSent("PUT", "/attendance/${TODAY}")
        val g = bodyOf(server.sent("PUT", "/attendance/${TODAY}").single())["groups"].toString()
        assertEquals(true, g.contains("\"empty\":true") && g.contains("\"added\":[]"))
    }

    @Test fun leitungFromThePlanIsSentOnlyOnceConfirmedForThatGroup() {
        tab("Anwesenheit")
        waitFor("Leitung offen")
        waitFor("Offen")
        waitFor("Lea Muster")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        awaitSent("PUT", "/attendance/${TODAY}")
        assertEquals(false, bodyOf(server.sent("PUT", "/attendance/${TODAY}").single())["groups"].toString().contains("leaders")) // the plan is never sent implicitly
    }

    @Test fun leitungBestaetigenSendsThePlanLeadersOfThatGroup() {
        tab("Anwesenheit")
        waitFor("Leitung offen")
        compose.onNode(hasText("Leitung bestätigen")).performScrollTo().performClick()
        tap("Speichern")
        awaitSent("PUT", "/attendance/${TODAY}")
        val g = bodyOf(server.sent("PUT", "/attendance/${TODAY}").single())["groups"].toString()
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
        assertTrue(server.sent("PUT", "/attendance/${TODAY.minusDays(1)}").isEmpty())
    }

    @Test fun aSlowEarlierDayDoesNotOverwriteThePickedDay() {
        val slowMs = 2_000L
        val fixture = javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()
        // The raw text gets the target date before `dates` would turn the placeholder into today.
        val day = { back: Long, name: String -> dates(fixture.replace("__TODAY__", TODAY.minusDays(back).toString()).replace("Jasmin Probe", name)) }
        server.onDay(TODAY.minusDays(1).toString(), day(1, "Langsam Lena"), slowMs)
        server.onDay(TODAY.minusDays(2).toString(), day(2, "Schnell Sven"))
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasContentDescription("Vorheriger Tag")).performClick()
        compose.onNode(hasContentDescription("Vorheriger Tag")).performClick()
        waitFor("Schnell Sven")
        // The slow answer is due after `slowMs`; waitUntil keeps the looper running until it has arrived.
        val until = System.currentTimeMillis() + slowMs + 1_000
        compose.waitUntil(10_000) { System.currentTimeMillis() > until }
        compose.onAllNodesWithText("Langsam Lena").assertCountEquals(0)
        waitFor("Schnell Sven")
    }

    @Test fun saveIsDisabledWhileAnotherDayLoads() {
        val earlier = TODAY.minusDays(1).toString()
        server.onDay(earlier, dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()).replace(TODAY.toString(), earlier), 3_000)
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasContentDescription("Vorheriger Tag")).performClick()
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick() // The old day is still shown while the new one loads.
        waitFor("Speichern")
        compose.onAllNodesWithText("Speichern").fetchSemanticsNodes().indices.forEach { compose.onAllNodesWithText("Speichern")[it].assertIsNotEnabled() }
        assertTrue(server.sent("PUT", "/attendance/$earlier").isEmpty() && server.sent("PUT", "/attendance/${TODAY}").isEmpty())
    }

    @Test fun thePlanAloneOffersNoSave() {
        tab("Anwesenheit")
        waitFor("Leitung offen")
        compose.onAllNodesWithText("Speichern").assertCountEquals(0)
        assertEquals(0, server.sent("PUT", "/attendance/${TODAY}").size)
    }

    @Test fun calendarMarksTodayOpenAndThereIsNoExport() {
        tab("Anwesenheit")
        waitFor("Kein Training / niemand da")
        compose.onNode(hasContentDescription("Kalender öffnen", substring = true)).performClick()
        waitFor("${TODAY.dayOfMonth} !")
        compose.onAllNodesWithText("Exportieren").assertCountEquals(0) // the default user is a J+S (Jugend+Sport) coach
    }

    @Test fun nichtErfasstSavesTheGroupAsSkipped() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        tap("Nicht erfasst")
        waitFor("✓ Nicht erfasst")
        tap("Speichern")
        awaitSent("PUT", "/attendance/${TODAY}")
        val g = bodyOf(server.sent("PUT", "/attendance/${TODAY}").single())["groups"].toString()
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
        compose.onNode(hasContentDescription("Anwesenheit ", substring = true) and hasContentDescription("Gruppe A", substring = true) and hasClickAction()).performClick()
        waitFor("Jasmin Probe")
        compose.waitUntil(10_000) { server.sent("GET", "/attendance").any { it.url.queryParameter("date") == "2026-11-20" } }
    }

    @Test fun keinTrainingOnAnOpenLineRecordsItsGroupsAsEmptyAndUndoes() {
        val date = "2026-11-20"
        server.onFixture("PUT", "/attendance/$date", "GET_attendance")
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        tab("Offen")
        tap("Kein Training")
        waitFor("Kein Training: Gruppe A")
        val sent = bodyOf(server.sent("PUT", "/attendance/$date").single())
        assertEquals(setOf("groups"), sent.keys)
        assertTrue(sent["groups"].toString().contains("\"empty\":true"))
        tap("Rückgängig")
        waitFor("Rückgängig gemacht.")
        val undo = bodyOf(server.sent("PUT", "/attendance/$date").last())["groups"].toString()
        assertTrue(undo.contains("\"presentCount\":0") && !undo.contains("\"empty\""))
    }

    @Test fun keinTrainingDoesNotOverwriteADayRecordedMeanwhile() {
        val date = "2026-11-20"
        server.onDay(date, dates(javaClass.classLoader!!.getResource("api/GET_attendance.json")!!.readText()).replace("\"recordedAt\": null", "\"recordedAt\": \"2026-11-20T20:00:00Z\""))
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        tab("Offen")
        tap("Kein Training")
        waitFor("Jemand anderes hat diese Anwesenheit inzwischen gespeichert.")
        assertTrue(server.sent("PUT", "/attendance/$date").isEmpty())
    }

    @Test fun staleSaveOffersReloadAndKeepsTheEdits() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        waitFor("Jemand anderes hat diese Anwesenheit inzwischen gespeichert.", substring = true)
        val loads = server.sent("GET", "/attendance").size
        tap("Neu laden")
        compose.waitUntil(10_000) { server.sent("GET", "/attendance").size > loads }
        waitFor("Speichern")
        waitFor("noch nicht gespeichert", substring = true)
    }

    @Test fun rotationDuringASaveDoesNotLeaveItStuck() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        waitFor("Wird gespeichert …")
        compose.activityRule.scenario.recreate()
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Wird gespeichert …").fetchSemanticsNodes().isEmpty() && compose.onAllNodesWithText("Speichern").fetchSemanticsNodes().isEmpty() }
    }

    @Test fun largeTextDoesNotBreakTheAllButton() {
        org.robolectric.RuntimeEnvironment.setFontScale(2f)
        compose.activityRule.scenario.recreate()
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        val results = mutableListOf<TextLayoutResult>()
        compose.onNode(hasText("Alle"), useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(results)
        assertEquals(1, results.single().lineCount)
    }

    @Test fun theDayIsNotEditableDuringASave() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        waitFor("Wird gespeichert …")
        compose.onNode(hasText("Jasmin Probe")).assertIsNotEnabled()
    }
}
