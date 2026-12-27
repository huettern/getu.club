import Foundation

/// A sealed field's fixed place (crypto spec §5): the `table` and `column` of its `ad` never change after the first sealing, whatever the live names become.
struct Field {
    var scope: Int, table: String, column: String
    static let present = Field(scope: 2, table: "attendance_group", column: "present")
    static let leaderFunction = Field(scope: 2, table: "attendance_leader", column: "function")
    static let courseFunction = Field(scope: 2, table: "js_course_function", column: "function")
    static let personFirst = Field(scope: 2, table: "person", column: "first_name")
    static let personLast = Field(scope: 2, table: "person", column: "last_name")
    static let personFunction = Field(scope: 2, table: "person", column: "coach_function")
    static let hintBody = Field(scope: 1, table: "packet_getu_element_hint", column: "body")
    static let listName = Field(scope: 1, table: "packet_getu_element_list", column: "name")
    static let listAssignees = Field(scope: 2, table: "packet_getu_element_list", column: "assignees")
    static let itemNote = Field(scope: 1, table: "packet_getu_element_list_item", column: "note")
    static let trainingName = Field(scope: 1, table: "training", column: "name")
    static let facilityName = Field(scope: 1, table: "facility", column: "name")
    static let calendarLabel = Field(scope: 1, table: "calendar_entry", column: "label")
    static let groupName = Field(scope: 1, table: "training_group", column: "name")
    static let groupLevel = Field(scope: 1, table: "training_group", column: "level")
    static let contestName = Field(scope: 1, table: "contest", column: "name")
    static let contestCategory = Field(scope: 2, table: "contest_entry", column: "category")
    static let contestScore = Field(scope: 2, table: "contest_score", column: "value")
}

/// Field envelopes (crypto spec §5): `suite || scope || epoch (4) || nonce (24) || ciphertext`, checked against `crypto/vectors/v1/fields.json`.
enum Fields {
    static func ad(_ f: Field, clubId: Bytes, row: Bytes, scope: Int, epoch: Int) -> Bytes {
        Keys.ascii("getu/v1/field|") + clubId + Keys.ascii(f.table + "|") + row + Keys.ascii("|" + f.column + "|") + [UInt8(scope)] + Keys.be32(epoch)
    }

    /// ISO/IEC 7816-4 padding (`sodium_pad`): `0x80` then zeros up to a multiple of the block, 64 for a value over 200 bytes and else 32.
    static func pad(_ v: Bytes) -> Bytes {
        let block = v.count > 200 ? 64 : 32
        let n = (v.count / block + 1) * block
        return v + [0x80] + Bytes(repeating: 0, count: n - v.count - 1)
    }

    static func unpad(_ p: Bytes) -> Bytes? {
        let block = p.count <= 224 ? 32 : 64
        guard p.count % block == 0, let i = p.lastIndex(where: { $0 != 0 }), p[i] == 0x80 else { return nil }
        return Bytes(p[..<i])
    }

    /// `nonce` is an argument only so the vectors can fix it.
    static func seal(_ value: String, _ f: Field, key: Bytes, epoch: Int, clubId: Bytes, row: Bytes, nonce: Bytes? = nil) -> Bytes {
        [Keys.suite, UInt8(f.scope)] + Keys.be32(epoch) + Keys.seal(key, pad(Bytes(value.utf8)), ad: ad(f, clubId: clubId, row: row, scope: f.scope, epoch: epoch), nonce: nonce)
    }

    /// The header and its epoch, refused before any decryption: at least 78 bytes, suite 1, and the field's own scope byte.
    static func epoch(_ env: Bytes, _ f: Field) -> Int? {
        guard env.count >= 78, env[0] == Keys.suite, Int(env[1]) == f.scope else { return nil }
        return env[2..<6].reduce(0) { $0 << 8 | Int($1) }
    }

    /// `key` is the scope key of `epoch(env, f)`; nil for anything that fails to open or unpad.
    static func open(_ env: Bytes, _ f: Field, key: Bytes, clubId: Bytes, row: Bytes) -> String? {
        guard let e = epoch(env, f), let p = Keys.open(key, Bytes(env[6...]), ad: ad(f, clubId: clubId, row: row, scope: f.scope, epoch: e)), let v = unpad(p) else { return nil }
        return String(bytes: v, encoding: .utf8)
    }

    // MARK: Lists

    private static func isId(_ s: String) -> Bool { UUID(uuidString: s)?.uuidString.lowercased() == s }

    /// The canonical JSON of a list of person ids: sorted, no duplicates, lowercase hyphenated uuids, no whitespace.
    static func canonicalList(_ ids: [String]) -> String { "[" + Set(ids.map { $0.lowercased() }).sorted().map { "\"\($0)\"" }.joined(separator: ",") + "]" }

    /// `{"groups":[…],"people":[…]}` with both lists as above.
    static func canonicalAssignees(groups: [String], people: [String]) -> String { "{\"groups\":\(canonicalList(groups)),\"people\":\(canonicalList(people))}" }

    /// The ids of an opened list, or nil when it breaks the canonical rule (the field then shows as an error).
    static func parseList(_ s: String) -> [String]? {
        guard let ids = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String], ids.allSatisfy(isId), canonicalList(ids) == s else { return nil }
        return ids
    }

    static func parseAssignees(_ s: String) -> (groups: [String], people: [String])? {
        guard let o = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: [String]], Set(o.keys) == ["groups", "people"],
              let g = o["groups"], let p = o["people"], g.allSatisfy(isId), p.allSatisfy(isId), canonicalAssignees(groups: g, people: p) == s else { return nil }
        return (g, p)
    }
}
