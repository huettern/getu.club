package ch.getu.app.screens

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FeedbackAdminTest : ScreenTest() {
    override fun stubs() {
        when (testName) {
            "feedbackServerErrorKeepsTheText" -> server.problem("POST", "/feedback", 500, "internal")
            "adminFeedbackRowShowsScreenshotLink" -> server.on("GET", "/feedback", dates(javaClass.classLoader!!.getResource("api/GET_feedback.json")!!.readText()).replace("\"hasScreenshot\": false", "\"hasScreenshot\": true"))
        }
    }

    @Test fun feedbackSheetSendsKindTextAndPage() {
        more("Feedback senden")
        waitFor("Worum geht es?")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        waitFor("Danke! Dein Feedback ist angekommen.")
        val b = bodyOf(server.sent("POST", "/feedback").single())
        assertEquals("\"Der Knopf klemmt.\"", b["text"].toString())
        assertEquals("\"bug\"", b["kind"].toString())
        assertEquals("\"/start\"", b["page"]!!.toString().substringAfter("\"path\":").substringBefore(",").trim())
    }

    @Test fun feedbackSheetRenders() {
        more("Feedback senden")
        waitFor("Bildschirmfoto mitsenden")
        shot("feedback") // not in the send test: the screenshot recreates the activity, which drops the captured page (not saved across rotation)
    }

    @Test fun feedbackTooShortShowsGermanText() {
        more("Feedback senden")
        waitFor("Worum geht es?")
        type("Was ist passiert, oder was wünschst du dir?", "x")
        tap("Feedback senden")
        waitFor("Schreibe mindestens", substring = true)
        assertEquals(0, server.sent("POST", "/feedback").size)
    }

    @Test fun feedbackServerErrorKeepsTheText() {
        more("Feedback senden")
        waitFor("Worum geht es?")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        waitFor("Das hat nicht geklappt. Dein Text bleibt erhalten, versuche es nochmals.")
    }

    @Test fun adminOverviewShowsSectionLines() {
        more("Admin")
        waitFor("Trainings, Zeiten, Hallen · Plan generieren")
        waitFor("Katalog Stand", substring = true)
        waitFor("Zugriff, Verein", substring = true)
        shot("admin")
    }

    @Test fun feedbackSendsScreenshotWhenChecked() {
        more("Feedback senden")
        waitFor("Bildschirmfoto mitsenden")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        awaitSent("POST", "/feedback")
        val shot = bodyOf(server.sent("POST", "/feedback").single())["screenshot"]!!.toString()
        assertTrue(shot, shot.contains("\"type\":\"image/jpeg\""))
        assertTrue(shot.contains("\"data\":\""))
    }

    @Test fun feedbackSendsNoScreenshotWhenUnchecked() {
        more("Feedback senden")
        tap("Bildschirmfoto mitsenden")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        waitFor("Danke! Dein Feedback ist angekommen.")
        assertFalse(bodyOf(server.sent("POST", "/feedback").single()).containsKey("screenshot"))
    }
}
