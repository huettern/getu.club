package ch.getu.app.screens

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Test

class ElementeTest : ScreenTest() {
    override fun stubs() {
        when (testName) {
            "catalogueErrorShowsGermanText" -> server.problem("GET", "/packets/getu/elements", 500, "internal")
            "missingElementShowsGermanText" -> server.problem("GET", "/packets/getu/elements/1002", 404, "not_found")
        }
    }

    @Test fun catalogueRendersAndSearchFilters() {
        more("Elemente")
        waitFor("Kippe")
        waitFor("Rolle vorwärts")
        shot("elemente")
        type("Elemente suchen", "Kippe")
        compose.waitUntil(10_000) { compose.onAllNodes(hasText("Rolle vorwärts")).fetchSemanticsNodes().isEmpty() }
        text("Kippe")
    }

    @Test fun catalogueErrorShowsGermanText() {
        more("Elemente")
        waitFor("Die Elemente konnten nicht geladen werden.")
    }

    @Test fun elementShowsHintAndAddsToList() {
        more("Elemente")
        waitFor("Kippe")
        text("Kippe").performClick()
        waitFor("Zuerst an der tiefen Stange üben.")
        waitFor("Hüfte offen")
        shot("element")
        server.on("POST", "/packets/getu/element-lists/00000000-0000-4000-8000-000000000300/items", "{}")
        tap("Zu Übung oder Liste")
        waitFor("Aufwärmen K3")
        text("Aufwärmen K3").performClick()
        tap("Hinzufügen")
        awaitSent("POST", "/packets/getu/element-lists/00000000-0000-4000-8000-000000000300/items")
        assertEquals("[1002]", bodyOf(server.sent("POST", "/packets/getu/element-lists/00000000-0000-4000-8000-000000000300/items").single())["elementIds"].toString())
    }

    @Test fun missingElementShowsGermanText() {
        more("Elemente")
        waitFor("Kippe")
        text("Kippe").performClick()
        waitFor("Dieses Element gibt es nicht.")
    }

    @Test fun aTypedHintSurvivesRotation() {
        more("Elemente")
        waitFor("Kippe")
        text("Kippe").performClick()
        waitFor("Zuerst an der tiefen Stange üben.")
        type("Neuer Hinweis", "Arme lang")
        compose.activityRule.scenario.recreate()
        waitFor("Arme lang")
    }
}
