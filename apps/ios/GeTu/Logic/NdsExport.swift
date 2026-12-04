import Foundation

// Texts for the NDS import; same cases as apps/web/src/ndsExport.test.ts (port of apps/android/.../logic/NdsExport.kt).
typealias JsNumberImport = Components.Schemas.JsNumberImport
typealias ImportEntry = Components.Schemas.JsNumberImport.entriesPayloadPayload

/// One line about what a read NDS file would do.
func importSummary(_ entries: [ImportEntry]) -> String {
    func n(_ r: ImportEntry.resultPayload) -> Int { entries.filter { $0.result == r }.count }
    let parts: [String?] = [
        n(.set) > 0 ? (n(.set) == 1 ? "1 Nummer wird gesetzt" : "\(n(.set)) Nummern werden gesetzt") : nil,
        n(.same) > 0 ? "\(n(.same)) schon eingetragen" : nil,
        n(.conflict) > 0 ? "\(n(.conflict)) mit anderer Nummer (bleiben unverändert)" : nil,
        n(.taken) > 0 ? "\(n(.taken)) Nummer\(n(.taken) == 1 ? "" : "n") schon bei anderen Personen (bleiben unverändert)" : nil,
        n(.unmatched) > 0 ? "\(n(.unmatched)) nicht gefunden" : nil,
        n(.ambiguous) > 0 ? "\(n(.ambiguous)) nicht eindeutig" : nil,
    ]
    let list = parts.compactMap { $0 }
    return list.isEmpty ? "Die Datei enthält keine Personen mit Nummer." : list.joined(separator: " · ")
}
