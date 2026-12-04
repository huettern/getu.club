import SwiftUI
import UniformTypeIdentifiers

private let COLUMNS = "Die Datei braucht die Spalten PERSONENNUMMER, NAME und VORNAME (CSV-Export «Teilnehmende» aus der NDS)."

/// Reads the NDS «Teilnehmende» file in two steps (preview, then apply); only the numbers are stored. As the web's `NdsImport`.
@Observable @MainActor
final class NdsImportModel {
    var imp: (file: String, result: JsNumberImport)?
    var msg = ""
    var error = ""

    init(imp: (file: String, result: JsNumberImport)? = nil, msg: String = "", error: String = "") { self.imp = imp; self.msg = msg; self.error = error }

    private func run(_ file: String, dry: Bool) async throws -> JsNumberImport {
        try await Api.call { try await Api.client.importJsNumbers(body: .json(.init(file: file, dryRun: dry))).ok.body.json }
    }

    func pick(_ url: URL) async {
        msg = ""
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { error = "Die Datei konnte nicht gelesen werden."; return }
        let file = data.base64EncodedString()
        do { imp = (file, try await run(file, dry: true)); error = "" }
        catch let e { imp = nil; error = (e as? ApiError)?.code == "validation" ? COLUMNS : errText(e) }
    }

    func apply() async {
        guard let (file, _) = imp else { return }
        do { let done = try await run(file, dry: false); msg = "Übernommen: " + importSummary(done.entries); imp = nil; error = "" } catch let e { error = errText(e) }
    }
}

/// The content of the «J+S-Nummern aus NDS einlesen» sheet.
struct NdsImportView: View {
    @State private var model: NdsImportModel
    @State private var picking = false
    init(model: NdsImportModel = NdsImportModel()) { _model = State(initialValue: model) }

    var body: some View {
        let m = model
        VStack(alignment: .leading, spacing: Tok.space4) {
            GButton("J+S-Nummern aus NDS einlesen") { picking = true }
            Muted("Die Datei «Teilnehmende» aus der NDS. Gelesen werden nur Personennummer und Name; die Zuordnung geschieht über Vor- und Nachname.")
            if let (_, r) = m.imp {
                Text(importSummary(r.entries)).tok("body").foregroundStyle(Tok.ink)
                ForEach(Array(r.entries.filter { $0.result == .conflict }.enumerated()), id: \.offset) { _, e in
                    Text("• \(e.name): Datei \(e.jsNumber), bei uns \(e.current ?? "")").tok("body").foregroundStyle(Tok.ink)
                }
                HStack(spacing: Tok.space2) {
                    GButton("Übernehmen", primary: true) { Task { await m.apply() } }.disabled(!r.entries.contains { $0.result == .set })
                    GButton("Verwerfen") { m.imp = nil }
                }
            }
            if !m.msg.isEmpty { Text(m.msg).tok("body").foregroundStyle(Tok.ink) }
            ErrorBox(m.error)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.commaSeparatedText, .plainText, .data]) { r in
            if case .success(let url) = r { Task { await m.pick(url) } }
        }
    }
}
