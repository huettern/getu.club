package ch.getu.app.screens

import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import org.junit.Test

class StartTest : ScreenTest() {
    private fun raw(name: String) = dates(javaClass.classLoader!!.getResource("api/$name.json")!!.readText())

    override fun stubs() {
        if (testName == "planErrorShowsGermanText") server.problem("GET", "/plan", 500, "internal")
        if (testName == "claimAtATimeYouAlreadyLeadAsksFirst" || testName == "theQuestionClosesWhenAReloadLiftsTheConflict") server.on("GET", "/coach-slots", raw("GET_coach-slots").replace("\"myConflict\": null", """"myConflict": {"groupSession":{"id":"00000000-0000-4000-8000-000000000102"},"group":{"id":"00000000-0000-4000-8000-000000000002","name":"Gruppe B"}}"""))
        if (testName == "failedTasksAreSaid") server.problem("GET", "/me/tasks", 500, "internal")
    }

    @Test fun showsNextTrainingAndClaimsAnOpenSlot() {
        waitFor("Gruppe A – K3", substring = true) // the card label depends on the time of day
        waitFor("Hoi Lea")
        waitFor("Offene Leitungsplätze", substring = true)
        shot("start")
        click("Übernehmen, Gruppe A")
        awaitSent("POST", "/coach-slots/00000000-0000-4000-8000-000000000114/claim")
    }

    @Test fun claimAtATimeYouAlreadyLeadAsksFirst() {
        waitFor("Du leitest dann schon Gruppe B")
        click("Übernehmen, Gruppe A")
        waitFor("Du leitest gleichzeitig Gruppe B – trotzdem übernehmen?")
        tap("Übernehmen")
        awaitSent("POST", "/coach-slots/00000000-0000-4000-8000-000000000114/claim")
    }

    @Test fun theQuestionClosesWhenAReloadLiftsTheConflict() {
        waitFor("Du leitest dann schon Gruppe B")
        click("Übernehmen, Gruppe A")
        waitFor("Du leitest gleichzeitig Gruppe B – trotzdem übernehmen?")
        server.on("GET", "/coach-slots", raw("GET_coach-slots"))
        compose.onAllNodes(isRoot())[0].performTouchInput { swipeDown() } // the screen under the dialog, pull to refresh
        compose.waitUntil(10_000) { compose.onAllNodesWithText("trotzdem übernehmen?", substring = true).fetchSemanticsNodes().isEmpty() }
    }

    @Test fun tasksPanelListsOpenAttendancesAndOpensTheDayWithItsGroup() {
        waitFor("Offene Anwesenheiten")
        waitFor("Meine (1)")
        tap("Alle (2)")
        waitFor("Gruppe B", substring = true)
        shot("start-tasks")
        click("Anwesenheit Fr, 20. Nov. · Gruppe A")
        compose.waitUntil(10_000) { server.requests.any { it.url.encodedPath == "/api/v2/attendance" && it.url.queryParameter("date") == "2026-11-20" } }
        waitFor("Verlauf", substring = true)
    }

    @Test fun planErrorShowsGermanText() {
        waitFor("Der Plan konnte nicht geladen werden.")
    }

    @Test fun failedTasksAreSaid() {
        waitFor("Offene Anwesenheiten konnten nicht geladen werden.", substring = true)
    }
}
