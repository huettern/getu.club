package ch.getu.app.crypto

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** What a sealed field holds (crypto spec §5): text, a sorted list of person ids, or the assignee object. */
enum class Value { Text, Ids, Assignees }

/** One entry of the fixed-name table of spec §5 (`crypto/vectors/v1/fields-map.json`). The daily-task and contest fields; the others are web. */
class Field(val scope: Int, val table: String, val column: String, val value: Value = Value.Text)

object Fields {
    val TRAINING_NAME = Field(1, "training", "name")
    val GROUP_NAME = Field(1, "training_group", "name")
    val GROUP_LEVEL = Field(1, "training_group", "level")
    val FACILITY_NAME = Field(1, "facility", "name")
    val CALENDAR_LABEL = Field(1, "calendar_entry", "label")
    val HINT_BODY = Field(1, "packet_getu_element_hint", "body")
    val LIST_NAME = Field(1, "packet_getu_element_list", "name")
    val ITEM_NOTE = Field(1, "packet_getu_element_list_item", "note")
    val PERSON_FIRST_NAME = Field(2, "person", "first_name")
    val PERSON_LAST_NAME = Field(2, "person", "last_name")
    val PRESENT = Field(2, "attendance_group", "present", Value.Ids)
    val LEADER_FUNCTION = Field(2, "attendance_leader", "function")
    val COACH_FUNCTION = Field(2, "person", "coach_function")
    val COURSE_FUNCTION = Field(2, "js_course_function", "function")
    val ASSIGNEES = Field(2, "packet_getu_element_list", "assignees", Value.Assignees)
    val CONTEST_NAME = Field(1, "contest", "name")
    val CONTEST_CATEGORY = Field(2, "contest_entry", "category")
    val CONTEST_SCORE = Field(2, "contest_score", "value")

    val ALL = listOf(TRAINING_NAME, GROUP_NAME, GROUP_LEVEL, FACILITY_NAME, CALENDAR_LABEL, HINT_BODY, LIST_NAME, ITEM_NOTE, PERSON_FIRST_NAME, PERSON_LAST_NAME, PRESENT, LEADER_FUNCTION, COACH_FUNCTION, COURSE_FUNCTION, ASSIGNEES, CONTEST_NAME, CONTEST_CATEGORY, CONTEST_SCORE)

    private const val MIN_ENVELOPE = 78
    private val UUID_RE = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

    private fun cat(vararg parts: Any): ByteArray = parts.fold(ByteArray(0)) { a, p -> a + (if (p is String) p.toByteArray(Charsets.US_ASCII) else p as ByteArray) }
    private fun u32(n: Int) = byteArrayOf((n ushr 24).toByte(), (n ushr 16).toByte(), (n ushr 8).toByte(), n.toByte())

    /** `ad` of spec §5; [table] and [column] are the fixed names, [clubId] and [rowId] the 16 raw bytes. */
    fun ad(clubId: ByteArray, table: String, rowId: ByteArray, column: String, scope: Int, epoch: Int) =
        cat("getu/v1/field|", clubId, table, "|", rowId, "|", column, "|", byteArrayOf(scope.toByte()), u32(epoch))

    /** `sodium_pad` (ISO/IEC 7816-4): always at least one byte of padding. */
    fun pad(plain: ByteArray, block: Int): ByteArray = plain + 0x80.toByte() + ByteArray(block - 1 - plain.size % block)

    /** `sodium_unpad`; refuses anything but zeros then 0x80 in the last [block] bytes. */
    fun unpad(padded: ByteArray, block: Int): ByteArray {
        if (padded.size < block) throw CryptoRefused("padding")
        var i = padded.size - 1
        while (i >= padded.size - block && padded[i] == 0.toByte()) i--
        if (i < padded.size - block || padded[i] != 0x80.toByte()) throw CryptoRefused("padding")
        return padded.copyOfRange(0, i)
    }

    /** Spec §5: the list rule, as a failed open. Ids sorted, unique, lowercase hyphenated; the assignee object has exactly `groups` and `people`; no whitespace. */
    fun checkValue(kind: Value, text: String) {
        fun ids(a: JsonArray): String {
            val l = a.map { (it as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: throw CryptoRefused("list entry") }
            if (l.any { !UUID_RE.matches(it) } || l.zipWithNext().any { (x, y) -> x >= y }) throw CryptoRefused("list rule")
            return l.joinToString(",", "[", "]") { "\"$it\"" }
        }
        val canonical = when (kind) {
            Value.Text -> text
            Value.Ids -> ids(Json.parseToJsonElement(text) as? JsonArray ?: throw CryptoRefused("not a list"))
            Value.Assignees -> {
                val o = Json.parseToJsonElement(text) as? JsonObject ?: throw CryptoRefused("not an object")
                if (o.keys != setOf("groups", "people")) throw CryptoRefused("assignee keys")
                "{\"groups\":${ids(o["groups"] as? JsonArray ?: throw CryptoRefused("groups"))},\"people\":${ids(o["people"] as? JsonArray ?: throw CryptoRefused("people"))}}"
            }
        }
        if (canonical != text) throw CryptoRefused("not canonical")
    }

    fun seal(f: Field, key: ByteArray, epoch: Int, clubId: ByteArray, rowId: ByteArray, value: String, nonce: ByteArray = Sodium.random(24)): ByteArray {
        checkValue(f.value, value)
        val utf8 = value.toByteArray(Charsets.UTF_8)
        val plain = pad(utf8, if (utf8.size > 200) 64 else 32)
        return byteArrayOf(SUITE, f.scope.toByte()) + u32(epoch) + nonce + Sodium.aeadSeal(key, nonce, plain, ad(clubId, f.table, rowId, f.column, f.scope, epoch))
    }

    /** The epoch of an envelope, once it has the field's shape (suite, scope, length), before anything is decrypted. */
    fun epochOf(f: Field, envelope: ByteArray): Int {
        if (envelope.size < MIN_ENVELOPE || envelope[0] != SUITE || envelope[1].toInt() != f.scope) throw CryptoRefused("envelope")
        return envelope.copyOfRange(2, 6).fold(0) { a, b -> (a shl 8) or (b.toInt() and 0xff) }
    }

    /** The value, or [CryptoRefused]; [keyOf] gives `ck[scope][epoch]` or null. */
    fun open(f: Field, keyOf: (Int, Int) -> ByteArray?, clubId: ByteArray, rowId: ByteArray, envelope: ByteArray): String {
        val epoch = epochOf(f, envelope)
        val key = keyOf(f.scope, epoch) ?: throw CryptoRefused("no key for epoch $epoch")
        val padded = Sodium.aeadOpen(key, envelope.copyOfRange(6, 30), envelope.copyOfRange(30, envelope.size), ad(clubId, f.table, rowId, f.column, f.scope, epoch))
        val text = try { Charsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT).onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(unpad(padded, if (padded.size <= 224) 32 else 64))).toString() } catch (e: java.nio.charset.CharacterCodingException) { throw CryptoRefused("not UTF-8") }
        checkValue(f.value, text)
        return text
    }

    /** Canonical JSON of a person id list: sorted, unique. */
    fun idList(ids: Collection<java.util.UUID>) = ids.map { it.toString() }.distinct().sorted().joinToString(",", "[", "]") { "\"$it\"" }

    fun assignees(groups: Collection<java.util.UUID>, people: Collection<java.util.UUID>) = "{\"groups\":${idList(groups)},\"people\":${idList(people)}}"
}
