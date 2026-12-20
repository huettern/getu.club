package ch.getu.app.screens

import org.junit.Assert.assertEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performScrollTo
import org.junit.Test

class LeitungMeineTest : ScreenTest() {
    override fun stubs() { if (testName == "claimConflictShowsGermanText") server.problem("POST", "/coach-slots/00000000-0000-4000-8000-000000000114/claim", 409, "slot_taken") }

    @Test fun leitungListsOpenSlotsAndClaims() {
        tab("Leitung")
        waitFor("1 offen")
        shot("leitung")
        click("Übernehmen, Gruppe A")
        awaitSent("POST", "/coach-slots/00000000-0000-4000-8000-000000000114/claim")
    }

    @Test fun claimConflictShowsGermanText() {
        tab("Leitung")
        waitFor("1 offen")
        click("Übernehmen, Gruppe A")
        waitFor("Schon vergeben")
    }

    @Test fun meineShowsMyTrainingsAndReleases() {
        more("Meine Einsätze")
        waitFor("Meine Verfügbarkeit")
        shot("meine")
        waitFor("Leitung nur bis 19:15") // the plan fixture sets `until` on this slot, so the release is «Ersatz suchen» (find a replacement)
        waitFor("Ersatz suchen"); compose.onAllNodesWithText("Ersatz suchen").onLast().performScrollTo() // the Einsätze above push it below the fold
        tap("Ersatz suchen")
        awaitSent("POST", "/coach-slots/00000000-0000-4000-8000-000000000115/release")
    }
}
