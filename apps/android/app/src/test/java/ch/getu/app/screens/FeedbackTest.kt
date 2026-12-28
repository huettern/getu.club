package ch.getu.app.screens

import ch.getu.app.GetuApp
import ch.getu.app.crypto.Sodium
import ch.getu.app.crypto.unb64
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FeedbackTest : ScreenTest() {
    private val pk = GetuApp.feedbackPk

    @After fun reset() { GetuApp.feedbackPk = pk }

    override fun stubs() {
        when (testName) {
            "feedbackServerErrorKeepsTheText" -> server.problem("POST", "/feedback", 500, "internal")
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

    @Test fun feedbackSendsScreenshotWhenChecked() {
        more("Feedback senden")
        waitFor("Bildschirmfoto mitsenden")
        tap("Bildschirmfoto mitsenden")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        awaitSent("POST", "/feedback")
        val shot = bodyOf(server.sent("POST", "/feedback").single())["screenshot"]!!.toString()
        assertTrue(shot, shot.contains("\"type\":\"image/jpeg\""))
        assertTrue(shot.contains("\"data\":\""))
    }

    @Test fun feedbackSendsOnlySealedFieldsWithAKey() {
        runBlocking { Sodium.init() }
        val (pk, sk) = Sodium.boxKeypair(ByteArray(32) { 7 })
        GetuApp.feedbackPk = pk.toHexString()
        more("Feedback senden")
        waitFor("Bildschirmfoto mitsenden")
        tap("Bildschirmfoto mitsenden")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        awaitSent("POST", "/feedback")
        val b = bodyOf(server.sent("POST", "/feedback").single())
        assertFalse(b.containsKey("text"))
        assertFalse(b.containsKey("screenshot"))
        fun open(e: JsonElement) = unb64(e.jsonPrimitive.content).let { assertEquals(1, it[0].toInt()); Sodium.sealOpen(it.copyOfRange(1, it.size), pk, sk) }
        assertEquals("Der Knopf klemmt.", open(b["textSealed"]!!).decodeToString())
        val shot = b["screenshotSealed"]!!.jsonObject
        assertEquals("image/jpeg", shot["type"]!!.jsonPrimitive.content)
        assertEquals(0xFF.toByte(), open(shot["data"]!!)[0]) // JPEG
    }

    @Test fun feedbackSendsNoScreenshotByDefault() {
        more("Feedback senden")
        type("Was ist passiert, oder was wünschst du dir?", "Der Knopf klemmt.")
        tap("Feedback senden")
        waitFor("Danke! Dein Feedback ist angekommen.")
        assertFalse(bodyOf(server.sent("POST", "/feedback").single()).containsKey("screenshot"))
    }
}
