package ch.getu.app.logic

import ch.getu.api.models.ElementAbbreviation
import ch.getu.api.models.ElementsPreviewItemsInnerChangesInner as Change
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.JsonElement

// Port of apps/web/src/importRules.ts.
/** Mirrors the contract: abbr 1-10 of [a-z0-9], not sw+digit, not numeric; expansion 1-60; abbr unique. One message per row, "" when fine. */
fun abbrErrors(rows: List<ElementAbbreviation>): List<String> {
    val seen = HashSet<String>()
    return rows.map { r ->
        val a = r.abbr.trim()
        val x = r.expansion.trim()
        val e = when {
            !Regex("^[a-z0-9]{1,10}$").matches(a) -> "Kürzel: 1 bis 10 Zeichen, nur a–z und 0–9."
            Regex("^sw\\d$").matches(a) || Regex("^\\d+$").matches(a) -> "Dieses Kürzel ist für Schwierigkeit oder Nummer reserviert."
            a in seen -> "Dieses Kürzel gibt es schon."
            x.length < 1 || x.length > 60 -> "Bedeutung: 1 bis 60 Zeichen."
            else -> ""
        }
        seen.add(a)
        e
    }
}

/** More than max(10, 10 % of the active elements) withdrawn: the server wants an extra confirmation. */
fun massWithdrawal(withdrawn: Int, active: Int) = withdrawn > maxOf(10.0, active * 0.1)

val FIELD = mapOf("title" to "Titel", "apparatus" to "Gerät", "difficulty" to "Schwierigkeit", "levels" to "Stufen", "groups" to "Gruppen", "criteria" to "Kriterien", "pictogram" to "Piktogramm")

private fun v(x: Any?): String = when {
    x is JsonArray -> x.joinToString(", ") { v(it) }
    x is JsonPrimitive && x.isString -> x.content.ifEmpty { "–" }
    x is JsonPrimitive -> if (x.content == "null") "–" else x.content
    x == null -> "–"
    else -> x.toString()
}

/** `from`/`to` arrive as JSON values (the generated `Any`). */
fun changeText(c: Change): String {
    val field = FIELD.getValue(c.`field`.value)
    if (c.`field` == Change.Field.pictogram) return "$field: ${if (c.from == null || (c.from as? JsonPrimitive)?.content == "null") "neu" else "neues Bild"}"
    val (a, b) = c.from to c.to
    if (c.`field` == Change.Field.criteria && a is JsonArray && b is JsonArray) return "$field: ${a.size} → ${b.size} Zeilen"
    return "$field: ${v(a)} → ${v(b)}"
}

/** First problem of a file the server refused (it gives no detail): what can be seen in the file itself. */
fun firstProblem(text: String): String {
    val j: JsonElement = try { Json.parseToJsonElement(text) } catch (e: Exception) { return "Kein gültiges JSON (${e.message?.lineSequence()?.first()})." }
    val o = j as? JsonObject ?: return "Die Datei enthält kein Objekt."
    val sv = o["schemaVersion"]
    if ((sv as? JsonPrimitive)?.intOrNull != 3) return "schemaVersion ist ${sv ?: "nicht gesetzt"}, erwartet wird 3."
    val el = o["elements"]
    if (el !is JsonArray || el.isEmpty()) return "Die Liste «elements» fehlt oder ist leer."
    return ""
}
