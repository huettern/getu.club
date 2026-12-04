import SwiftUI
import UniformTypeIdentifiers

private func sumText(_ s: Components.Schemas.ElementsImportSummary) -> String { "\(s.created) neu, \(s.changed) geändert, \(s.withdrawn) zurückgezogen, \(s.restored) wieder da" }
private let MAX_BYTES = 64 * 1024 * 1024
private let SHOW = 100 // shortcut: long lists are cut, the counts above stay exact; add paging if admins need to review all
private let GROUPS: [(ImportAction, String)] = [(.create, "Neu"), (.update, "Geändert"), (.withdraw, "Zurückgezogen"), (.restore, "Wieder da")]

/// Catalogue status, the abbreviations and the import (one state for the four pages); the state lives here so snapshots can set it.
@Observable @MainActor
final class ElementeAdminModel {
    var elements: [CatElement]?
    var imports: [ElementImport]?
    var abbrs: [Abbreviation]?
    var error = false
    // import
    var file = ""
    var size = 0
    var pv: Components.Schemas.ElementsPreview?
    var importError = ""
    var done = ""
    var busy = false
    var forced = false
    private var bytes: Data?
    let live: Bool

    init(elements: [CatElement]? = nil, imports: [ElementImport]? = nil, abbrs: [Abbreviation]? = nil, error: Bool = false, file: String = "", size: Int = 0, pv: Components.Schemas.ElementsPreview? = nil, importError: String = "", done: String = "", busy: Bool = false, forced: Bool = false, live: Bool = true) {
        self.elements = elements; self.imports = imports; self.abbrs = abbrs; self.error = error; self.file = file; self.size = size; self.pv = pv; self.importError = importError; self.done = done; self.busy = busy; self.forced = forced; self.live = live
    }

    func reload() async {
        guard live else { return }
        do {
            elements = try await Api.call { try await Api.client.listElements(query: .init(withdrawn: true)).ok.body.json }
            imports = try await Api.call { try await Api.client.listElementImports().ok.body.json }
            abbrs = try JSONDecoder.api.decode([Abbreviation].self, from: await Api.getJSON("element-abbreviations"))
            error = false
        } catch { self.error = true }
    }

    /// The whole list is replaced (the contract has no single-entry change).
    func saveAbbrs(_ rows: [Abbreviation]) async throws {
        let body = try JSONSerialization.data(withJSONObject: rows.map { ["abbr": $0.abbr.trimmingCharacters(in: .whitespaces), "expansion": $0.expansion.trimmingCharacters(in: .whitespaces)] })
        _ = try await Api.putJSON("element-abbreviations", body)
    }

    func reset() { bytes = nil; file = ""; size = 0; pv = nil; importError = ""; done = ""; busy = false; forced = false }

    func pick(_ url: URL) async {
        reset()
        file = url.lastPathComponent
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if size > MAX_BYTES { importError = "Die Datei ist zu gross."; return }
        busy = true
        guard let data = try? Data(contentsOf: url) else { busy = false; importError = "Die Datei konnte nicht gelesen werden."; return }
        bytes = data
        await preview()
    }

    private func preview() async {
        guard let bytes else { return }
        do {
            let (data, _) = try await Api.sendRaw("POST", "elements/import/preview", body: bytes, type: "application/json")
            pv = try JSONDecoder.api.decode(Components.Schemas.ElementsPreview.self, from: data); busy = false; importError = ""
        } catch let e as ApiError {
            let p = e.code == "validation" ? firstProblem(String(decoding: bytes, as: UTF8.self)) : ""
            busy = false; importError = e.code == "validation" ? "Die Datei ist ungültig.\(p.isEmpty ? "" : " \(p)")" : errText(e)
        } catch { busy = false; importError = GENERIC_ERROR }
    }

    func apply(_ allow: Bool) async {
        guard let pv, let bytes else { return }
        busy = true
        do {
            let (data, _) = try await Api.sendRaw("POST", "elements/import", query: allow ? ["token": pv.token, "allowMassWithdrawal": "true"] : ["token": pv.token], body: bytes, type: "application/json")
            let r = try JSONDecoder.api.decode(Components.Schemas.ElementsImportSummary.self, from: data)
            self.bytes = nil; done = "Import abgeschlossen: \(sumText(r))."; self.pv = nil; busy = false; importError = ""
            await reload()
        } catch let e as ApiError {
            switch e.code {
            case "mass_withdrawal": busy = false; forced = true; importError = "Es würden sehr viele Elemente zurückgezogen. Bestätige das unten extra."
            case "preview_stale": await preview(); importError = "Der Katalog hat sich inzwischen geändert. Die Vorschau wurde neu geladen."
            default: busy = false; importError = errText(e)
            }
        } catch { busy = false; importError = GENERIC_ERROR }
    }
}

private struct Quality: View {
    let n: Int
    let label: String
    var sub = ""
    var body: some View {
        HStack(spacing: Tok.space4) {
            Text("\(n)").tok("title").foregroundStyle(Tok.ink).frame(width: 56, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) { Text(label).tok("body").foregroundStyle(Tok.ink); if !sub.isEmpty { Muted(sub) } }
            Spacer(minLength: 0)
        }
        .frame(minHeight: 56).accessibilityElement(children: .combine)
    }
}

/// Admin › Elemente-Verwaltung: status, data quality, entries to the import, the abbreviations and the history (board `Admin-Elemente-Android`).
struct AdminElementeView: View {
    let app: AppModel
    @State private var model: ElementeAdminModel
    init(app: AppModel, model: ElementeAdminModel = ElementeAdminModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        let m = model
        let all = m.elements ?? []
        let active = all.filter { !$0.withdrawn }
        let last = m.imports?.max { $0.createdAt < $1.createdAt }
        let levels = Dictionary(grouping: active.flatMap(\.levels), by: { $0 }).mapValues(\.count)
        let levelLine = levels.keys.sorted { naturalCompare($0, $1) < 0 }.map { "\($0) (\(levels[$0]!))" }.joined(separator: ", ")
        List {
            if m.error { ErrorBox("Der Katalog konnte nicht geladen werden.").listRowBackground(Color.clear) }
            SwiftUI.Section {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    FlowLayout(hSpacing: 6, vSpacing: 6) { Pill(text: "\(active.count) Elemente aktiv", fill: Tok.petrolSoft); Pill(text: "\(all.count - active.count) zurückgezogen", fill: Tok.surface) }
                    Pill(text: "\(active.filter { $0.pictogram != nil }.count) Piktogramme", fill: Tok.surface)
                    Muted(last.map { "Letzter Import \(stamp($0.createdAt)) · \($0.person?.name ?? "System") · \(sumText($0.summary))" } ?? (m.imports == nil ? "" : "Noch kein Import."))
                }
                .padding(.vertical, Tok.space1).listRowBackground(Tok.surfaceRaised)
            } header: { head("Katalog") }
            SwiftUI.Section {
                Quality(n: active.filter { $0.apparatus == nil }.count, label: "Elemente ohne Gerät").listRowBackground(Tok.surfaceRaised)
                Quality(n: active.filter { $0.pictogram == nil }.count, label: "Elemente ohne Piktogramm").listRowBackground(Tok.surfaceRaised)
                Quality(n: levels.count, label: "Stufen-Codes ohne Namen", sub: levelLine).listRowBackground(Tok.surfaceRaised)
            } header: { head("Datenqualität") } footer: { FormNote("Was im STV-Katalog fehlt oder auffällt.") }
            SwiftUI.Section {
                NavigationLink { AdminImportView(app: app, model: model) } label: { AdminRow("Katalog aktualisieren", "Datei prüfen und importieren", chevron: false) {}.padding(.vertical, Tok.space1) }.listRowBackground(Tok.surfaceRaised)
                NavigationLink { AdminKuerzelView(app: app, model: model) } label: { AdminRow("Abkürzungen für die Suche", m.abbrs.map { "\($0.count) Einträge" } ?? "", chevron: false) {}.padding(.vertical, Tok.space1) }.listRowBackground(Tok.surfaceRaised)
                NavigationLink { AdminImporteView(model: model) } label: { AdminRow("Frühere Importe", m.imports.map { "\($0.count) \($0.count == 1 ? "Import" : "Importe")" } ?? "", chevron: false) {}.padding(.vertical, Tok.space1) }.listRowBackground(Tok.surfaceRaised)
            } header: { head("Verwalten") }
        }
        .adminList()
        .navigationTitle("Elemente").lightBar()
        .refreshable { await m.reload() }
        .task { await m.reload() }
    }

    private func head(_ t: String) -> some View { Text(t).tok("heading").foregroundStyle(Tok.ink).textCase(nil) }
}

private struct Steps: View {
    let current: Int
    var body: some View {
        HStack {
            ForEach(Array(["Datei wählen", "Vorschau", "Importieren"].enumerated()), id: \.offset) { i, l in
                if i > 0 { Spacer(minLength: 4) }
                HStack(spacing: 6) {
                    ZStack {
                        Circle().fill(i < current ? Tok.petrol : i == current ? Tok.petrolSoft : Tok.surface).frame(width: 24, height: 24)
                        if i < current { Image(systemName: "checkmark").font(.caption2.bold()).foregroundStyle(.white) } else { Text("\(i + 1)").tok("caption").foregroundStyle(Tok.ink) }
                    }
                    Text(l).tok("label").fontWeight(i == current ? .bold : .regular).foregroundStyle(Tok.ink).lineLimit(1).minimumScaleFactor(0.7)
                }
                .accessibilityElement(children: .combine).accessibilityAddTraits(i == current ? .isSelected : [])
            }
        }
    }
}

/// Own page: pick the file, review the preview, import (board `Admin-Elemente-Android`).
struct AdminImportView: View {
    let app: AppModel
    let model: ElementeAdminModel
    @State private var allow = false
    @State private var picking = false
    @State private var open: Set<ImportAction> = [.update]

    var body: some View {
        let m = model
        let pv = m.pv, s = pv?.summary
        let n = s.map { $0.created + $0.changed + $0.withdrawn + $0.restored } ?? 0
        let active = (m.elements ?? []).filter { !$0.withdrawn }.count
        let mass = s != nil && (m.forced || massWithdrawal(s!.withdrawn, active))
        List {
            VStack(alignment: .leading, spacing: Tok.space4) {
                Steps(current: !m.done.isEmpty ? 3 : pv != nil ? 1 : 0)
                Muted("Nur Admins, selten, wenn der STV den Katalog ändert. Wähle die Datei elements.json: Die Vorschau zeigt, was sich ändern würde. Noch nichts ist gespeichert.")
                GButton(m.file.isEmpty ? "Datei wählen" : "Andere Datei wählen") { picking = true }.disabled(m.busy)
                if !m.file.isEmpty { Muted("\(m.file) · \(String(format: "%.1f", Double(m.size) / 1024 / 1024).replacingOccurrences(of: ".", with: ",")) MB") }
                if m.busy { Muted("Einen Moment …") }
                ErrorBox(m.importError)
                if !m.done.isEmpty { GCard { Text(m.done).tok("body").foregroundStyle(Tok.ink).padding(Tok.space4) } }
            }
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
            if let pv, let s {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Text("Vorschau").tok("heading").foregroundStyle(Tok.ink)
                    FlowLayout(hSpacing: 6, vSpacing: 6) {
                        Pill(text: "\(s.created) neu", fill: Tok.color("add-soft")); Pill(text: "\(s.changed) geändert", fill: Tok.petrolSoft)
                        Pill(text: "\(s.withdrawn) zurückgezogen", fill: Tok.color("absent-soft")); Pill(text: "\(s.restored) wieder da", fill: Tok.surface)
                        Pill(text: "\(s.unchanged) unverändert", fill: Tok.surface)
                    }
                    if n == 0 { Text("Der Katalog ist schon auf dem Stand dieser Datei.").tok("body").foregroundStyle(Tok.ink) }
                }
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
                ForEach(GROUPS, id: \.0) { a, label in
                    let items = pv.items.filter { $0.action == a }
                    if !items.isEmpty {
                        DisclosureGroup(isExpanded: Binding(get: { open.contains(a) }, set: { if $0 { open.insert(a) } else { open.remove(a) } })) {
                            ForEach(items.prefix(SHOW), id: \.id) { i in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Nr. \(i.id)\(i.apparatus.map { " · \($0.rawValue.uppercased())" } ?? "") · \(i.title)").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                                    ForEach(Array((i.changes ?? []).enumerated()), id: \.offset) { _, c in Muted(changeText(c)) }
                                }
                                .padding(.vertical, Tok.space1)
                            }
                            if items.count > SHOW { Muted("… und \(items.count - SHOW) weitere") }
                        } label: { Text("\(label) (\(items.count))").tok("heading").foregroundStyle(Tok.ink) }
                        .tint(Tok.inkMuted).listRowBackground(Tok.surfaceRaised)
                    }
                }
                if mass {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        ErrorBox("Mehr als 10 % der Elemente würden zurückgezogen (zum Beispiel nach einem abgebrochenen Scrape). Prüfe die Datei, bevor du weitermachst.")
                        FormSwitch(label: "Ja, so viele Elemente zurückziehen", isOn: $allow)
                    }
                    .listRowBackground(Color.clear)
                }
            }
        }
        .listStyle(.plain).scrollContentBackground(.hidden).background(Tok.surface)
        .navigationTitle("Katalog aktualisieren").lightBar()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if pv != nil {
                VStack(spacing: 0) {
                    Divider().overlay(Tok.line)
                    HStack(spacing: Tok.space2) {
                        Button("Abbrechen") { m.reset(); allow = false }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 48).disabled(m.busy)
                        GButton("\(n) Änderungen importieren", primary: true) { Task { await m.apply(allow); if !m.done.isEmpty { app.show("Katalog aktualisiert.") } } }
                            .disabled(m.busy || n == 0 || (mass && !allow))
                    }
                    .padding(Tok.space4)
                }
                .background(Tok.surfaceRaised)
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.json, .data]) { r in
            if case .success(let url) = r { allow = false; Task { await m.pick(url) } }
        }
        .task { if m.elements == nil { await m.reload() } }
    }
}

/// Abbreviation list; one row opens the sheet, «+» adds. The whole list is saved on every change (the contract replaces it).
struct AdminKuerzelView: View {
    let app: AppModel
    let model: ElementeAdminModel
    /// Row index of the open sheet, -1 for a new one.
    @State var open: Int?

    var body: some View {
        let m = model
        let rows = m.abbrs ?? []
        List {
            if m.error { ErrorBox("Die Abkürzungen konnten nicht geladen werden.").listRowBackground(Color.clear) }
            Muted("Die Suche ersetzt ein Kürzel durch seine Bedeutung. «sw» allein = seitwärts; «sw» mit Ziffer ist die Schwierigkeit.").listRowBackground(Color.clear)
            ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                Button { open = i } label: { AdminRow(r.abbr, r.expansion) {}.padding(.vertical, Tok.space1) }.buttonStyle(.plain).listRowBackground(Tok.surfaceRaised)
            }
        }
        .adminList()
        .navigationTitle("Abkürzungen").lightBar()
        .toolbar { ToolbarItem(placement: .primaryAction) { Button { open = -1 } label: { Label("Abkürzung", systemImage: "plus") }.foregroundStyle(Tok.petrol).accessibilityLabel("Abkürzung hinzufügen") } }
        .refreshable { await m.reload() }
        .task { if m.abbrs == nil { await m.reload() } }
        .sheet(isPresented: Binding(get: { open != nil && (open == -1 || (0..<rows.count).contains(open!)) }, set: { if !$0 { open = nil } })) {
            if let i = open { AbbrSheet(app: app, model: model, index: i, onClose: { open = nil }).id(i) }
        }
    }
}

struct AbbrSheet: View {
    let app: AppModel
    let model: ElementeAdminModel
    let index: Int
    let onClose: () -> Void
    @State private var abbr: String
    @State private var exp: String
    @State private var saving = Saving()

    init(app: AppModel, model: ElementeAdminModel, index: Int, onClose: @escaping () -> Void) {
        self.app = app; self.model = model; self.index = index; self.onClose = onClose
        let cur = index >= 0 ? model.abbrs?[index] : nil
        _abbr = State(initialValue: cur?.abbr ?? ""); _exp = State(initialValue: cur?.expansion ?? "")
    }

    var body: some View {
        let rows = model.abbrs ?? []
        let cur = index >= 0 ? rows[index] : nil
        FormSheet(title: cur == nil ? "Abkürzung hinzufügen" : "Abkürzung", action: cur == nil ? "Hinzufügen" : "Speichern", enabled: !saving.busy && (cur != nil || rows.count < 200), onAction: {
            let r = Abbreviation(abbr: abbr, expansion: exp)
            let next = cur == nil ? rows + [r] : rows.enumerated().map { $0.offset == index ? r : $0.element }
            let bad = abbrErrors(next)[cur == nil ? next.count - 1 : index]
            if !bad.isEmpty { saving.error = bad } else { commit(next, "Gespeichert.") }
        }, onClose: onClose) {
            if !saving.error.isEmpty { SwiftUI.Section { ErrorBox(saving.error) }.listRowBackground(Color.clear) }
            SwiftUI.Section {
                FormField(label: "Kürzel", text: Binding(get: { abbr }, set: { abbr = String($0.lowercased().prefix(10)) }), kind: .email)
                FormField(label: "Bedeutet", text: Binding(get: { exp }, set: { exp = String($0.prefix(60)) }))
            }
            if cur != nil { SwiftUI.Section { FormButton(title: "Entfernen", danger: true) { commit(rows.enumerated().filter { $0.offset != index }.map(\.element), "Entfernt.") } } }
        }
    }

    private func commit(_ next: [Abbreviation], _ msg: String) {
        let m = model, app = app
        saving.run({ try await m.saveAbbrs(next) }, done: { onClose(); Task { await app.act(reload: { await m.reload() }) { msg } } })
    }
}

struct AdminImporteView: View {
    let model: ElementeAdminModel
    var body: some View {
        List {
            if model.imports?.isEmpty == true { Muted("Noch kein Import.").listRowBackground(Color.clear) }
            ForEach(model.imports ?? [], id: \.id) { i in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(stamp(i.createdAt)) · \(i.person?.name ?? "–")").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                    Muted(sumText(i.summary))
                }
                .padding(.vertical, Tok.space1).listRowBackground(Tok.surfaceRaised).accessibilityElement(children: .combine)
            }
        }
        .adminList()
        .navigationTitle("Frühere Importe").lightBar()
        .task { if model.imports == nil { await model.reload() } }
    }
}
