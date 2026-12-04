package ch.getu.app.logic

import ch.getu.api.models.Element
import ch.getu.api.models.NullableApparatus
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** The real catalogue is STV content kept in seed/ (not bundled in the app); null where the file is missing. */
fun testCatalogue(): List<Element>? {
    val f = File("../../../seed/stv-elements/elements.json").takeIf { it.exists() } ?: return null
    fun strs(a: JsonElement) = a.jsonArray.map { it.jsonPrimitive.content }
    return Json.parseToJsonElement(f.readText()).jsonObject.getValue("elements").jsonArray.map { x ->
        val o: JsonObject = x.jsonObject
        fun opt(k: String) = o[k]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
        Element(o.getValue("id").jsonPrimitive.content.toInt(), opt("title")!!, opt("apparatus")?.let { a -> NullableApparatus.entries.first { it.value == a } }, opt("difficulty"),
            strs(o.getValue("levels")), strs(o.getValue("groups")), strs(o.getValue("criteria")), opt("pictogram"), false)
    }
}
