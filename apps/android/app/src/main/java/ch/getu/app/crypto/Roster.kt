package ch.getu.app.crypto

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A member as the verified roster lists it (crypto spec §6.3). */
class RosterMember(val xPk: ByteArray, val sPk: ByteArray, val roles: Set<String>, val removed: Boolean)

/** `entry` is the canonical JSON as the server stored it, `signerAccountId` the account the server says signed it. */
class RawEntry(val seq: Int, val entry: ByteArray, val sig: ByteArray, val signerAccountId: String)

/** The chain verified end to end: members by account id, the club recovery key, the hash after each entry, and every `s_pk` an entry listing `club_admin` gave each account (ADR 0021). */
class Roster(val members: Map<String, RosterMember>, val crk: ByteArray?, val hashes: List<ByteArray>, val adminKeys: Map<String, List<ByteArray>> = emptyMap()) {
    val seq get() = hashes.size

    fun isAdmin(accountId: String) = members[accountId]?.let { !it.removed && "club_admin" in it.roles } == true

    /** Own-key check (spec §6.3): the roster's key for this account must be ours. A member not in the roster yet is not a mismatch. */
    fun ownKeyMismatch(accountId: String, xPk: ByteArray, sPk: ByteArray) =
        members[accountId]?.let { !it.removed && !(it.xPk.contentEquals(xPk) && it.sPk.contentEquals(sPk)) } == true
}

object RosterCheck {
    private val KINDS = setOf("member_added", "role_changed", "member_removed", "key_changed", "recovery_key")
    private const val NIL = "00000000-0000-0000-0000-000000000000"

    private fun canonical(e: JsonElement): String = when (e) {
        is JsonObject -> e.keys.sorted().joinToString(",", "{", "}") { JsonPrimitive(it).toString() + ":" + canonical(e.getValue(it)) }
        is JsonArray -> e.joinToString(",", "[", "]") { canonical(it) }
        else -> e.toString()
    }

    /** Verifies the whole chain from seq 1; throws [CryptoRefused] on anything a client must refuse (spec §6.3). */
    fun verify(clubId: ByteArray, entries: List<RawEntry>): Roster {
        if (entries.isEmpty()) throw CryptoRefused("empty roster")
        val members = HashMap<String, RosterMember>()
        var crk: ByteArray? = null
        var crkS: ByteArray? = null
        val hashes = ArrayList<ByteArray>()
        val adminKeys = HashMap<String, MutableList<ByteArray>>()
        for ((i, raw) in entries.withIndex()) try {
            if (raw.seq != i + 1) throw CryptoRefused("roster seq ${raw.seq} after $i")
            val o = runCatching { Json.parseToJsonElement(raw.entry.decodeToString()).jsonObject }.getOrNull() ?: throw CryptoRefused("roster entry is not JSON")
            if (!canonical(o).toByteArray().contentEquals(raw.entry)) throw CryptoRefused("roster entry not canonical")
            val prev = if (i == 0) ByteArray(32) else hashes[i - 1]
            val kind = o["kind"]?.jsonPrimitive?.content
            val id = o["account_id"]?.jsonPrimitive?.content
            val roles = o["roles"]?.jsonArray?.map { it.jsonPrimitive.content }?.toSet()
            val x = o["x_pk"]?.jsonPrimitive?.content?.hexToByteArray()
            val s = o["s_pk"]?.jsonPrimitive?.content?.hexToByteArray()
            if (o["seq"]?.jsonPrimitive?.int != raw.seq || o["prev_hash"]?.jsonPrimitive?.content != prev.toHexString() || kind !in KINDS || id == null || roles == null || x?.size != 32 || (s != null && s.size != 32)) throw CryptoRefused("roster entry malformed")
            // The first entry is the founding admin's own, signed with the key it lists; every later one by an admin of the roster so far, or a release below.
            fun signedBy(key: ByteArray?) = key != null && Sodium.verify(raw.sig, "getu/v1/roster|".toByteArray() + clubId + raw.entry, key)
            // The one entry the club sheet's key may sign (spec §6.3, ADR 0028): a listed club admin's new key, with the same roles. The server does not sign `signerAccountId`, so it plays no part.
            fun sheetRelease() = kind == "key_changed" && members[id].let { it != null && !it.removed && "club_admin" in it.roles && it.roles == roles } && signedBy(crkS)
            val signerKey = if (i == 0) s else members[raw.signerAccountId]?.takeIf { raw.signerAccountId.isNotEmpty() && !it.removed && "club_admin" in it.roles }?.sPk
            if (i == 0 && (kind != "member_added" || "club_admin" !in roles || id != raw.signerAccountId)) throw CryptoRefused("first roster entry")
            if (!signedBy(signerKey) && !sheetRelease()) throw CryptoRefused("roster signer")
            // Only a recovery key entry stored before ADR 0028 has no `s_pk`.
            if (s == null && kind != "recovery_key") throw CryptoRefused("entry without s_pk")
            when (kind) {
                "recovery_key" -> { if (id != NIL || roles.isNotEmpty()) throw CryptoRefused("recovery_key entry"); crk = x; crkS = s }
                "member_removed" -> members[id] = (members[id] ?: throw CryptoRefused("removing an unknown member")).let { RosterMember(it.xPk, it.sPk, it.roles, true) }
                else -> {
                    if (kind != "member_added" && id !in members) throw CryptoRefused("$kind for an unknown member")
                    members[id] = RosterMember(x, s!!, roles, false)
                    if ("club_admin" in roles) adminKeys.getOrPut(id) { ArrayList() }.let { l -> if (l.none { it.contentEquals(s) }) l += s!! }
                }
            }
            hashes += Sodium.hash(32, prev + raw.entry)
        } catch (e: CryptoRefused) { throw e } catch (e: Exception) { throw CryptoRefused("roster entry unreadable") }
        return Roster(members, crk, hashes, adminKeys)
    }

    /** A chain that does not contain the head this device stored last time is a fork or a truncation. */
    fun extends(roster: Roster, storedSeq: Int, storedHash: ByteArray) =
        storedSeq == 0 || (storedSeq <= roster.seq && roster.hashes[storedSeq - 1].contentEquals(storedHash))
}
