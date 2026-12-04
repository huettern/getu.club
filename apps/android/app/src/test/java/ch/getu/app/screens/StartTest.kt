package ch.getu.app.screens

import org.junit.Assert.assertEquals
import org.junit.Test

class StartTest : ScreenTest() {
    override fun stubs() { if (testName == "planErrorShowsGermanText") server.problem("GET", "/plan", 500, "internal") }

    @Test fun showsNextTrainingAndClaimsAnOpenSlot() {
        waitFor("Gruppe A – K3", substring = true) // the card label depends on the time of day
        waitFor("Hoi Lea")
        waitFor("Offene Leitungsplätze", substring = true)
        shot("start")
        click("Übernehmen, Gruppe A")
        awaitSent("POST", "/coach-slots/00000000-0000-4000-8000-000000000114/claim")
    }

    @Test fun tasksPanelListsOpenAttendancesAndOpensTheDayWithItsGroup() {
        waitFor("Offene Anwesenheiten")
        waitFor("Meine (1)")
        tap("Alle (2)")
        waitFor("Gruppe B", substring = true)
        shot("start-tasks")
        click("Anwesenheit Fr, 20. Nov. · Gruppe A")
        compose.waitUntil(10_000) { server.requests.any { it.url.encodedPath == "/api/v1/attendance" && it.url.queryParameter("date") == "2026-11-20" } }
        waitFor("Verlauf", substring = true)
    }

    @Test fun planErrorShowsGermanText() {
        waitFor("Der Plan konnte nicht geladen werden.")
    }
}
