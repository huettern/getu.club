import Foundation
import OpenAPIRuntime

// Port of apps/android/.../logic/ImportRules.kt (itself a port of apps/web/src/importRules.ts).
typealias Change = Components.Schemas.ElementsPreview.itemsPayloadPayload.changesPayloadPayload
typealias ImportAction = Components.Schemas.ElementsPreview.itemsPayloadPayload.actionPayload

/// Mirrors the contract: abbr 1-10 of [a-z0-9], not sw+digit, not numeric; expansion 1-60; abbr unique. One message per row, "" when fine.
func abbrErrors(_ rows: [Abbreviation]) -> [String] {
    var seen = Set<String>()
    return rows.map { r in
        let a = r.abbr.trimmingCharacters(in: .whitespaces), x = r.expansion.trimmingCharacters(in: .whitespaces)
        let e: String
        if a.wholeMatch(of: /[a-z0-9]{1,10}/) == nil { e = "Kürzel: 1 bis 10 Zeichen, nur a–z und 0–9." }
        else if a.wholeMatch(of: /sw\d/) != nil || a.wholeMatch(of: /\d+/) != nil { e = "Dieses Kürzel ist für Schwierigkeit oder Nummer reserviert." }
        else if seen.contains(a) { e = "Dieses Kürzel gibt es schon." }
        else if x.count < 1 || x.count > 60 { e = "Bedeutung: 1 bis 60 Zeichen." }
        else { e = "" }
        seen.insert(a)
        return e
    }
}

/// More than max(10, 10 % of the active elements) withdrawn: the server wants an extra confirmation.
func massWithdrawal(_ withdrawn: Int, _ active: Int) -> Bool { Double(withdrawn) > max(10.0, Double(active) * 0.1) }

let FIELD: [String: String] = ["title": "Titel", "apparatus": "Gerät", "difficulty": "Schwierigkeit", "levels": "Stufen", "groups": "Gruppen", "criteria": "Kriterien", "pictogram": "Piktogramm"]

private func v(_ x: Any?) -> String {
    switch x {
    case let a as [Any?]: return a.map(v).joined(separator: ", ")
    case let s as String: return s.isEmpty ? "–" : s
    case nil, is NSNull: return "–"
    case let b as Bool: return b ? "true" : "false"
    default: return "\(x!)"
    }
}

/// `from`/`to` arrive as JSON values (the generated `OpenAPIValueContainer`).
func changeText(_ c: Change) -> String {
    let field = FIELD[c.field.rawValue]!
    let (a, b) = (c.from.value, c.to.value)
    if c.field == .pictogram { return "\(field): \(a == nil ? "neu" : "neues Bild")" }
    if c.field == .criteria, let x = a as? [Any?], let y = b as? [Any?] { return "\(field): \(x.count) → \(y.count) Zeilen" }
    return "\(field): \(v(a)) → \(v(b))"
}

/// First problem of a file the server refused (it gives no detail): what can be seen in the file itself.
func firstProblem(_ text: String) -> String {
    let j: Any
    do { j = try JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed]) } catch { return "Kein gültiges JSON (\((error as NSError).localizedDescription))." }
    guard let o = j as? [String: Any] else { return "Die Datei enthält kein Objekt." }
    let sv = o["schemaVersion"]
    if (sv as? Int) != 3 { return "schemaVersion ist \(sv.map { "\($0)" } ?? "nicht gesetzt"), erwartet wird 3." }
    guard let el = o["elements"] as? [Any], !el.isEmpty else { return "Die Liste «elements» fehlt oder ist leer." }
    return ""
}
