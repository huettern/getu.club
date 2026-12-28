package ch.getu.app.screens

import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.performScrollToNode

class PlanTest : ScreenTest() {
    override fun stubs() { if (testName == "planErrorShowsGermanText") server.problem("GET", "/plan", 500, "internal") }

    @Test fun daysAndTableRenderAndAbsenceIsSent() {
        tab("Plan")
        waitFor("DEIN NÄCHSTES TRAINING")
        shot("plan-tage")
        assertTrue(server.sent("GET", "/plan").isNotEmpty())
        tap("Tabelle")
        waitFor("Zelle antippen öffnet die Gruppe.")
        shot("plan-tabelle")
        tap("Tage")
        compose.onAllNodes(hasText("Gruppe A", substring = true)).onFirst().performClick()
        waitFor("Ich bin an diesem Tag abwesend")
        server.on("PUT", "/me/absences/${TODAY}", """{"date":"${TODAY}","kind":"A","released":[]}""")
        tap("Ich bin an diesem Tag abwesend")
        tap("Abwesend setzen")
        compose.waitUntil(10_000) { server.sent("PUT", "/me/absences/${TODAY}").isNotEmpty() }
        assertEquals("A", bodyOf(server.sent("PUT", "/me/absences/${TODAY}").single())["kind"]!!.toString().trim('"'))
    }

    @Test fun groupDotShowsBesideTheName() {
        tab("Plan")
        waitFor("DEIN NÄCHSTES TRAINING")
        compose.onAllNodesWithTag("group-dot", useUnmergedTree = true).onFirst().assertExists()
        compose.onAllNodes(hasText("Gruppe A", substring = true)).onFirst().assertExists()
    }

    @Test fun planErrorShowsGermanText() {
        tab("Plan")
        waitFor("Der Plan konnte nicht geladen werden.")
    }

    @Config(qualifiers = "w740dp-h360dp-land")
    @Test fun inLandscapeTheTrainingDaysCanBeReached() {
        tab("Plan")
        // The card is not composed until it is scrolled to, and the scroll fails until the plan has loaded.
        val card = hasText("DEIN NÄCHSTES TRAINING", substring = true)
        compose.waitUntil(10_000) { runCatching { compose.onNode(hasScrollToNodeAction()).performScrollToNode(card) }.isSuccess }
        compose.onNode(card).assertIsDisplayed()
    }

    @Test fun aSecondTapDuringASaveSendsNothing() {
        val slot = "/group-sessions/00000000-0000-4000-8000-000000000101/slots"
        server.on("POST", slot, delayMs = 3_000)
        tab("Plan")
        waitFor("DEIN NÄCHSTES TRAINING")
        compose.onAllNodes(hasText("Gruppe A", substring = true)).onFirst().performClick()
        waitFor("Termin bearbeiten")
        compose.onNode(hasText("Termin bearbeiten")).performScrollTo().performClick()
        waitFor("Offene Stelle hinzufügen")
        val add = compose.onNode(hasText("Offene Stelle hinzufügen"))
        add.performScrollTo().performClick()
        add.assertIsNotEnabled()
    }
}
