package ch.getu.app.crypto

import ch.getu.api.models.FeedbackClient
import ch.getu.app.logic.FeedbackDraft
import ch.getu.app.logic.buildBody
import ch.getu.app.logic.feedbackWire
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test

/** The `feedback` cases of crypto/vectors/v1/support.json (crypto spec §9). */
class FeedbackSealTest {
    private val cases = Json.parseToJsonElement(javaClass.getResource("/support.json")!!.readText())
        .jsonObject.getValue("feedback").jsonArray.map { it.jsonObject }

    @Before fun init() = runBlocking { Sodium.init() }

    private fun JsonObject.str(k: String) = getValue(k).jsonPrimitive.content
    private fun JsonObject.hex(k: String) = str(k).hexToByteArray()

    private fun open(box: ByteArray, pk: ByteArray, sk: ByteArray): ByteArray {
        assertEquals(1, box[0].toInt())
        return Sodium.sealOpen(box.copyOfRange(1, box.size), pk, sk)
    }

    @Test fun vectorBoxesOpenOrAreRefused() {
        for (c in cases) {
            val open = { open(c.hex("sealed"), c.hex("feedback_x_pk"), c.hex("feedback_x_sk")) }
            if ("fails" in c) assertThrows(CryptoRefused::class.java) { open() } else assertArrayEquals(c.hex("plaintext"), open())
        }
    }

    @Test fun whatTheAppSealsOpensOnlyWithTheFeedbackKey() {
        val body = buildBody(FeedbackDraft(text = "Der Plan zeigt Montag zweimal."), null, FeedbackClient("dev", "UA", 390))
        val image = cases.first { it.str("name") == "feedback_screenshot" }.hex("plaintext")
        val key = cases.first()
        val wire = feedbackWire(body, image, key.str("feedback_x_pk"))
        assertNull(wire.text)
        assertNull(wire.screenshot)
        fun openWire(s: String, c: JsonObject) = open(unb64(s), c.hex("feedback_x_pk"), c.hex("feedback_x_sk"))
        assertEquals(body.text, openWire(wire.textSealed!!, key).decodeToString())
        assertArrayEquals(image, openWire(wire.screenshotSealed!!.data, key))
        assertThrows(CryptoRefused::class.java) { openWire(wire.textSealed!!, cases.first { "fails" in it }) }
        assertNull(feedbackWire(body, null, key.str("feedback_x_pk")).screenshotSealed)
    }

    @Test fun withoutAKeyTheBodyStaysAsItWas() {
        val body = buildBody(FeedbackDraft(text = "Es geht nicht"), null, FeedbackClient("dev", "UA", 390))
        assertEquals(body, feedbackWire(body, null, ""))
    }
}
