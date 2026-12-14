package ch.getu.app.screens

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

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
        server.on("PUT", "/me/absences/${LocalDate.now()}", """{"date":"${LocalDate.now()}","kind":"A","released":[]}""")
        tap("Ich bin an diesem Tag abwesend")
        tap("Abwesend setzen")
        compose.waitUntil(10_000) { server.sent("PUT", "/me/absences/${LocalDate.now()}").isNotEmpty() }
        assertEquals("A", bodyOf(server.sent("PUT", "/me/absences/${LocalDate.now()}").single())["kind"]!!.toString().trim('"'))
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
}
