import SwiftUI
import UniformTypeIdentifiers

typealias Settings = Components.Schemas.Settings
typealias AuditEntry = Components.Schemas.AuditEntry

private let AREAS: [(AuditEntry.areaPayload, String)] = [
    (.plan, "Trainingsplan"), (.calendar, "Kalender"), (.people, "Personen und Logins"), (.system, "System"), (.auth, "Anmeldungen"), (.mail, "E-Mail"), (.elements, "Elemente"),
]

struct AuditFilter: Equatable { var area = ""; var person = ""; var from = ""; var to = "" }

/// The club settings, the logins and the change log (one state for the pages); the state lives here so snapshots can set it.
@Observable @MainActor
final class SystemModel {
    var settings: Settings?
    var people: [Person] = []
    var audit: [AuditEntry]?
    var cursor: String?
    var filter = AuditFilter()
    var error = false
    let live: Bool

    init(settings: Settings? = nil, people: [Person] = [], audit: [AuditEntry]? = nil, cursor: String? = nil, filter: AuditFilter = AuditFilter(), error: Bool = false, live: Bool = true) {
        self.settings = settings; self.people = people; self.audit = audit; self.cursor = cursor; self.filter = filter; self.error = error; self.live = live
    }

    func loadSettings() async {
        guard live else { return }
        do { settings = try await Api.call { try await Api.client.getSettings().ok.body.json }; error = false } catch { self.error = true }
    }

    func loadPeople() async {
        guard live else { return }
        if let p = try? await Api.call({ try await Api.client.listPeople().ok.body.json }) { people = p.filter(\.hasLogin) }
    }

    func updateName(_ name: String) async throws { settings = try await Api.call { try await Api.client.updateSettings(body: .json(.init(clubName: name))).ok.body.json } }
    func logoutAll() async throws -> Int { try await Api.call { try await Api.client.logoutAll().ok.body.json.removed } }

    func uploadLogo(_ url: URL) async throws {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
        guard let data = try? Data(contentsOf: url) else { throw ApiError(status: 0, code: "network") }
        if !logoProblem(type, data.count).isEmpty { throw ApiError(status: 0, code: "validation") }
        _ = try await Api.sendRaw("PUT", "club/logo", body: data, type: type)
    }

    func removeLogo() async throws { _ = try await Api.call { try await Api.client.deleteClubLogo().noContent } }

    func loadAudit(more: Bool = false) async {
        guard live else { return }
        let f = filter, cursor = more ? cursor : nil
        do {
            let r = try await Api.call {
                try await Api.client.listAudit(query: .init(area: .init(rawValue: f.area), personId: f.person.isEmpty ? nil : f.person, from: f.from.isEmpty ? nil : f.from, to: f.to.isEmpty ? nil : f.to, cursor: cursor)).ok.body.json
            }
            audit = (more ? audit ?? [] : []) + r.items; self.cursor = r.nextCursor; error = false
        } catch { self.error = true }
    }

    func setFilter(_ f: AuditFilter) async { filter = f; audit = nil; await loadAudit() }

    func csv() async throws -> Data {
        var q: [String: String] = [:]
        for (k, v) in [("area", filter.area), ("personId", filter.person), ("from", filter.from), ("to", filter.to)] where !v.isEmpty { q[k] = v }
        return try await Api.sendRaw("GET", "audit.csv", query: q).0
    }
}

/// Admin › Verein: the club's own sub-pages (board `Admin-System-Android`). Platform work (status, backups, login rules) lives in the web's GeTu.club Plattform.
struct AdminSystemView: View {
    let app: AppModel
    @State private var model: SystemModel
    init(app: AppModel, model: SystemModel = SystemModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        let m = model
        List {
            if app.me?.platformAdmin == true { Muted("Sicherungen und Anmelderegeln: GeTu.club Plattform › System (im Web)").listRowBackground(Color.clear) }
            NavigationLink { AdminZugriffView(app: app, model: model) } label: { AdminRow("Zugriff und Sitzungen", "Sitzungen", chevron: false) {}.padding(.vertical, Tok.space1) }.listRowBackground(Tok.surfaceRaised)
            NavigationLink { AdminVereinView(app: app, model: model) } label: { AdminRow("Verein", m.settings?.clubName ?? "", chevron: false) {}.padding(.vertical, Tok.space1) }.listRowBackground(Tok.surfaceRaised)
            NavigationLink { AdminProtokollView(app: app, model: model) } label: { AdminRow("Protokoll", "Wer hat was geändert", chevron: false) {}.padding(.vertical, Tok.space1) }.listRowBackground(Tok.surfaceRaised)
        }
        .adminList()
        .navigationTitle("Verein").lightBar()
        .task { await m.loadSettings() }
    }
}

struct AdminZugriffView: View {
    let app: AppModel
    let model: SystemModel
    @State private var confirm = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                Muted("Die Plattform ist öffentlich erreichbar. Ohne Login ist nur die Anmeldeseite sichtbar.")
                GButton("Alle Sitzungen abmelden") { confirm = true }
            }
            .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .background(Tok.surface).navigationTitle("Zugriff und Sitzungen").lightBar()
        .alert("Alle Sitzungen abmelden?", isPresented: $confirm) {
            Button("Alle abmelden", role: .destructive) { let m = model; Task { await app.act(reload: {}) { "\(try await m.logoutAll()) Sitzungen abgemeldet." } } }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("Alle anderen Personen werden auf allen Geräten abgemeldet. Deine eigene Sitzung bleibt bestehen.") }
    }
}

/// Club name and logo (club_admin).
struct AdminVereinView: View {
    let app: AppModel
    let model: SystemModel
    @State private var name = ""
    @State private var loaded = false
    @State private var picking = false

    var body: some View {
        let m = model
        let hasLogo = app.club?.hasLogo == true
        Form {
            if m.settings == nil && m.error { ErrorBox("Die Einstellungen konnten nicht geladen werden.").listRowBackground(Color.clear) }
            if m.settings != nil {
                SwiftUI.Section { FormField(label: "Vereinsname", text: Binding(get: { name }, set: { name = String($0.prefix(100)) })) }
                SwiftUI.Section {
                    if hasLogo, let club = app.club { ClubMark(club: club, height: 64, rev: app.logoRev).padding(.vertical, Tok.space1) }
                    FormButton(title: hasLogo ? "Logo ersetzen" : "Logo wählen") { picking = true }
                    if hasLogo { FormButton(title: "Logo entfernen", danger: true) { Task { await app.act(reload: {}) { try await m.removeLogo(); app.logoChanged(); return "Logo entfernt." } } } }
                } header: { Text("Vereinslogo") } footer: { FormNote("PNG oder SVG, höchstens 1 MB. Es erscheint auf Start und unter «Mehr».") }
            }
        }
        .listRowBackground(Tok.surfaceRaised).tok("body").tint(Tok.petrol).scrollContentBackground(.hidden).background(Tok.surface)
        .navigationTitle("Verein").lightBar()
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Speichern") { Task { await app.act(reload: { await m.loadSettings() }) { try await m.updateName(name.trimmingCharacters(in: .whitespaces)); app.refreshMe(); return "Gespeichert." } } }
                    .fontWeight(.semibold).foregroundStyle(Tok.petrol).disabled(m.settings == nil || name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.png, .svg]) { r in
            if case .success(let url) = r { Task { await app.act(reload: {}) { try await m.uploadLogo(url); app.logoChanged(); return "Logo gespeichert." } } }
        }
        .task { await m.loadSettings(); if !loaded, let s = m.settings { name = s.clubName; loaded = true } }
        .onChange(of: m.settings?.clubName) { _, n in if !loaded, let n { name = n; loaded = true } }
    }
}

struct AdminProtokollView: View {
    let app: AppModel
    let model: SystemModel
    @State private var pick = ""
    @State private var file: SharedFile?

    var body: some View {
        let m = model
        let f = m.filter
        List {
            if m.error { ErrorBox("Das Protokoll konnte nicht geladen werden.").listRowBackground(Color.clear) }
            SwiftUI.Section {
                Muted("Wer hat was geändert. Einträge lassen sich nicht bearbeiten oder löschen.").listRowBackground(Color.clear)
                FormPick(label: "Bereich", value: AREAS.first { $0.0.rawValue == f.area }?.1 ?? "Alle Bereiche") { pick = "area" }.listRowBackground(Tok.surfaceRaised)
                FormPick(label: "Person", value: m.people.first { $0.id == f.person }?.name ?? "Alle Personen") { pick = "person" }.listRowBackground(Tok.surfaceRaised)
                FormOptDate(label: "Von", value: Binding(get: { f.from }, set: { v in var n = m.filter; n.from = v; Task { await m.setFilter(n) } })).listRowBackground(Tok.surfaceRaised)
                FormOptDate(label: "Bis", value: Binding(get: { f.to }, set: { v in var n = m.filter; n.to = v; Task { await m.setFilter(n) } })).listRowBackground(Tok.surfaceRaised)
                if f != AuditFilter() { GTextButton("Filter zurücksetzen") { Task { await m.setFilter(AuditFilter()) } }.listRowBackground(Color.clear) }
            }
            if m.audit?.isEmpty == true { Muted("Keine Einträge.").listRowBackground(Color.clear) }
            ForEach(m.audit ?? [], id: \.id) { r in
                VStack(alignment: .leading, spacing: 2) {
                    Muted("\(stamp(r.at)) · \(r.actor) · \(AREAS.first { $0.0 == r.area }?.1 ?? "")")
                    Text(r.text).tok("body").foregroundStyle(Tok.ink)
                }
                .padding(.vertical, Tok.space1).listRowBackground(Tok.surfaceRaised).accessibilityElement(children: .combine)
            }
            SwiftUI.Section {
                if m.cursor != nil { GTextButton("Ältere Einträge laden") { Task { await m.loadAudit(more: true) } } }
                GTextButton("Als CSV herunterladen") { Task { await app.act(reload: {}) { file = try SharedFile("protokoll.csv", try await m.csv()); return "" } } }
            }
            .listRowBackground(Color.clear)
        }
        .adminList()
        .navigationTitle("Protokoll").lightBar()
        .refreshable { await m.loadAudit() }
        .task { await m.loadPeople(); if m.audit == nil && !m.error { await m.loadAudit() } }
        .sheet(item: $file) { ActivityView(items: [$0.url]) }
        .sheet(isPresented: Binding(get: { !pick.isEmpty }, set: { if !$0 { pick = "" } })) {
            if pick == "area" {
                PickerSheet(title: "Bereich", options: [Opt(id: "", label: "Alle Bereiche")] + AREAS.map { Opt(id: $0.0.rawValue, label: $0.1) }, selected: f.area, onPick: { v in pick = ""; var n = f; n.area = v; Task { await m.setFilter(n) } }, onClose: { pick = "" })
            } else {
                PickerSheet(title: "Person", options: [Opt(id: "", label: "Alle Personen")] + m.people.map { Opt(id: $0.id, label: $0.name) }, selected: f.person, search: true, onPick: { v in pick = ""; var n = f; n.person = v; Task { await m.setFilter(n) } }, onClose: { pick = "" })
            }
        }
    }
}
