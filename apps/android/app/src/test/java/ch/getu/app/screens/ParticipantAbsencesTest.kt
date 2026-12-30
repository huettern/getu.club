package ch.getu.app.screens

import androidx.compose.ui.test.assert
import androidx.compose.ui.test.isOff
import androidx.compose.ui.test.isOn
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import org.junit.Assert.assertEquals
import org.junit.Test

private const val JASMIN = "00000000-0000-4000-8000-000000000003"
private const val YANNICK = "00000000-0000-4000-8000-000000000004"

class ParticipantAbsencesTest : ScreenTest() {
    private fun fixture(n: String) = dates(javaClass.classLoader!!.getResource("api/$n.json")!!.readText())

    override fun stubs() {
        // Today's Gruppe A has one gymnast announced absent and one maybe.
        server.on("GET", "/plan", fixture("GET_plan").replaceFirst("\"absences\": [],", """"absences": [], "participantAbsences": [
            {"person":{"id":"$JASMIN","name":"Jasmin Probe"},"groupId":"00000000-0000-4000-8000-000000000070","kind":"A"},
            {"person":{"id":"$YANNICK","name":"Yannick Muster"},"groupId":"00000000-0000-4000-8000-000000000070","kind":"E"}],"""))
        server.on("GET", "/attendance", fixture("GET_attendance")
            .replace("\"name\": \"Jasmin Probe\",", "\"name\": \"Jasmin Probe\", \"absence\": \"A\",")
            .replace("\"name\": \"Yannick Muster\",", "\"name\": \"Yannick Muster\", \"absence\": \"E\","))
        server.on("PUT", "/participants/$JASMIN/absences", """{"days":1}""")
        server.on("DELETE", "/participants/$JASMIN/absences", "", status = 204)
    }

    private fun openSheet() {
        tab("Plan")
        waitFor("Jasmin Probe · Abwesend")
    }

    @Test fun theCardListsAbsencesAndAChipOpensTheSheetWhichSaves() {
        openSheet()
        waitFor("Yannick Muster · Eventuell")
        compose.onAllNodes(hasText("Turner:in abmelden") and hasClickAction()).onFirst().performScrollTo()
        shot("plan-abmeldungen")
        tap("Yannick Muster · Eventuell")
        waitFor("Nur ein Hinweis für die Leitung. Die Anwesenheit wird am Training erfasst.")
        compose.onNode(hasContentDescription("Turner:in: Yannick Muster")).assertExists()
        compose.onNode(hasContentDescription("Turner:in: Yannick Muster")).performClick()
        tap("Jasmin Probe")
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Suchen").fetchSemanticsNodes().isEmpty() }
        shot("abmelden-sheet")
        tap("Speichern")
        awaitSent("PUT", "/participants/$JASMIN/absences")
        val body = bodyOf(server.sent("PUT", "/participants/$JASMIN/absences").single())
        assertEquals(listOf("$TODAY", "$TODAY", "E"), listOf("from", "to", "kind").map { body[it]!!.toString().trim('"') })
        compose.waitUntil(10_000) { server.sent("GET", "/plan").size > 1 && compose.onAllNodesWithText("Speichern").fetchSemanticsNodes().isEmpty() }
    }

    @Test fun kommtClearsTheRange() {
        openSheet()
        tap("Jasmin Probe · Abwesend")
        tap("Kommt")
        waitFor("Entfernt die Abmeldung in diesem Zeitraum.")
        tap("Speichern")
        awaitSent("DELETE", "/participants/$JASMIN/absences")
        val url = server.sent("DELETE", "/participants/$JASMIN/absences").single().url
        assertEquals("$TODAY" to "$TODAY", url.queryParameter("from") to url.queryParameter("to"))
    }

    @Test fun theLinkOpensAnEmptySheetThatCannotSaveYet() {
        openSheet()
        compose.onAllNodes(hasText("Turner:in abmelden") and hasClickAction()).onFirst().performScrollTo().performClick()
        waitFor("Wählen")
        compose.onNode(hasText("Speichern")).assertIsNotEnabled()
    }

    @Test fun attendanceShowsTheAbsencesAndAlleLeavesOutTheAbsent() {
        tab("Anwesenheit")
        waitFor("1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.")
        compose.onNode(hasContentDescription("Jasmin Probe, abgemeldet", substring = true)).assertExists()
        compose.onNode(hasContentDescription("Yannick Muster, eventuell", substring = true)).assertExists()
        shot("anwesend-abmeldungen")
        tap("Alle")
        waitFor("Keine")
        compose.onNode(hasContentDescription("Jasmin Probe, abgemeldet", substring = true)).assert(isOff())
        compose.onNode(hasContentDescription("Manuela Test", substring = true)).assert(isOn())
    }
}
