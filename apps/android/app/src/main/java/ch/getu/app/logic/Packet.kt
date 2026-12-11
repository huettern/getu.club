package ch.getu.app.logic

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Resource types (apparatus codes and names) of the getu packet, from the bundled `packets/getu/manifest.json` (copied in by Gradle; GET /disciplines is gone). */
object Packet {
    private val manifest = Json.parseToJsonElement(Packet::class.java.classLoader!!.getResourceAsStream("packets/getu/manifest.json")!!.reader().readText()).jsonObject

    /** Upper case codes in plan order: BA, RE, BO, SSB, SR, SP. */
    val codes: List<String> = manifest["resourceTypes"]!!.jsonArray.map { it.jsonObject["code"]!!.jsonPrimitive.content }
    private val names = manifest["terms"]!!.jsonObject["de"]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }

    /** German name of a code; an unknown code shows as itself. */
    fun name(code: String) = names["resource.$code"] ?: code
}
