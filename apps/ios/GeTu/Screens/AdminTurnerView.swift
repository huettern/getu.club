import SwiftUI

private let FILTER_KEY = "admin_gymnast_filter"

/// PATCH /gymnasts/{id}: `groupId` is required and may be an explicit null (removes the role gymnast of a person who also coaches), which the generated client cannot send.
/// shortcut: a J+S number cannot be cleared here (empty is left out), clear it on the web.
func patchGymnast(_ id: String, name: String? = nil, groupId: String?, archived: Bool? = nil, jsNumber: String? = nil) async throws {
    var b: [String: Any] = ["groupId": groupId as Any? ?? NSNull()]
    if let name { b["name"] = name }
    if let archived { b["archived"] = archived }
    if let jsNumber { b["jsNumber"] = jsNumber }
    _ = try await Api.patchJSON("gymnasts/\(id)", JSONSerialization.data(withJSONObject: b))
}

/// Gymnast list by group with name search; add, move and archive. The state lives here so snapshots can set it.
@Observable @MainActor
final class TurnerModel {
    var gymnasts: [Gymnast]?
    var groups: [GroupRef] = []
    var people: [Person]?
    var error = false
    /// Remembered per viewer; «Alle» when none or the group is gone.
    var filter: String?
    var q = ""
    var archived = false
    var pickGroup = false
    /// Gymnast id, or "new".
    var open: String?

    init(gymnasts: [Gymnast]? = nil, groups: [GroupRef] = [], people: [Person]? = nil, error: Bool = false, filter: String? = nil, archived: Bool = false, open: String? = nil) {
        self.gymnasts = gymnasts; self.groups = groups; self.people = people; self.error = error; self.archived = archived; self.open = open
        self.filter = filter ?? UserDefaults.standard.string(forKey: FILTER_KEY)
    }

    var sel: String { initialFilter(filter, groups.map(\.id)) }
    func pick(_ v: String) { filter = v; UserDefaults.standard.set(v, forKey: FILTER_KEY) }
    func count(_ id: String?) -> Int { visible(gymnasts ?? [], id, archived).count }

    func reload() async {
        do {
            let trainings = try await Api.call { try await Api.client.listTrainings().ok.body.json }
            gymnasts = try await Api.call { try await Api.client.listGymnasts(query: .init(archived: true)).ok.body.json }
            groups = groupRefs(trainings, trainingTimes); error = false
        } catch { self.error = true }
    }

    func loadPeople() async { people = try? await Api.call { try await Api.client.listPeople().ok.body.json } }

    /// Either a new person (`name`) or an existing one (`personId`), never both.
    func create(name: String?, personId: String?, groupId: String) async throws -> Gymnast {
        try await Api.call { try await Api.client.createGymnast(body: .json(.init(name: personId == nil ? name : nil, personId: personId, groupId: groupId))).created.body.json }
    }
}

struct AdminTurnerView: View {
    let app: AppModel
    let onOpen: (AdminDest, String?) -> Void
    @State private var model: TurnerModel
    init(app: AppModel, group: String? = nil, model: TurnerModel? = nil, onOpen: @escaping (AdminDest, String?) -> Void = { _, _ in }) {
        self.app = app; self.onOpen = onOpen
        let m = model ?? TurnerModel()
        if let group { m.filter = group }
        _model = State(initialValue: m)
    }

    private var roles: [Components.Schemas.Role] { app.me?.roles ?? [] }

    var body: some View {
        @Bindable var m = model
        let sel = m.sel
        let query = m.q.trimmingCharacters(in: .whitespaces)
        let list = visible(m.gymnasts ?? [], sel == "all" ? nil : sel, m.archived).filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
        let byId = Dictionary(m.groups.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let selLabel = sel == "all" ? "Alle (\(m.count(nil)))" : byId[sel].map { "\(groupLabel($0.name, $0.level)) (\(m.count($0.id)))" } ?? ""
        let reload = { await model.reload() }
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: Tok.space2) {
                GChip(label: "Gruppe: \(selLabel)", selected: sel != "all", dropdown: true) { m.pickGroup = true }
                Toggle("Archivierte anzeigen", isOn: $m.archived).tok("body").foregroundStyle(Tok.ink).tint(Tok.petrol).frame(minHeight: 44)
            }
            .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2)
            Divider().overlay(Tok.line)
            List {
                if m.error { ErrorBox("Die Turner:innen konnten nicht geladen werden.").listRowBackground(Color.clear) }
                if m.gymnasts != nil && list.isEmpty { Muted("Keine Turner:innen in dieser Ansicht.").listRowBackground(Color.clear) }
                ForEach(list, id: \.id) { g in
                    Button { m.open = g.id } label: {
                        AdminRow(g.name, [g.groupId.flatMap { byId[$0] }.map { groupLabel($0.name, $0.level) } ?? "Keine Gruppe", g.archived ? "Archiviert" : "", also(g)].filter { !$0.isEmpty }.joined(separator: " · ")) { Initial(name: g.name) }.padding(.vertical, Tok.space1)
                    }
                    .buttonStyle(.plain).listRowBackground(Tok.surfaceRaised)
                    .swipeActions {
                        Button(g.archived ? "Wiederherstellen" : "Archivieren") { archive(g) }.tint(g.archived ? Tok.petrol : Tok.absent)
                    }
                }
                Muted("Turner:innen haben kein Login. Wer hier angelegt und einer Gruppe zugeteilt ist, erscheint in der Anwesenheitsliste.").listRowBackground(Color.clear)
            }
            .adminList()
        }
        .background(Tok.surface)
        .navigationTitle("Turner:innen").lightBar()
        .searchable(text: $m.q, placement: .navigationBarDrawer(displayMode: .always), prompt: "Suchen")
        .toolbar { ToolbarItem(placement: .primaryAction) { Button { m.open = "new"; Task { await m.loadPeople() } } label: { Label("Turner:in", systemImage: "plus") }.foregroundStyle(Tok.petrol).accessibilityLabel("Turner:in hinzufügen") } }
        .refreshable { await reload() }
        .task { if m.gymnasts == nil && !m.error { await reload() } }
        .sheet(isPresented: $m.pickGroup) {
            PickerSheet(title: "Gruppe", options: [Opt(id: "all", label: "Alle · \(m.count(nil))")] + m.groups.map { Opt(id: $0.id, label: "\(groupLabel($0.name, $0.level)) · \(m.count($0.id))") }, selected: sel, onPick: { m.pick($0); m.pickGroup = false }, onClose: { m.pickGroup = false })
        }
        .sheet(isPresented: Binding(get: { m.open != nil && (m.open == "new" || m.gymnasts?.contains { $0.id == m.open } == true) }, set: { if !$0 { m.open = nil } })) {
            if m.open == "new" {
                AddDialog(groups: m.groups, current: sel, people: (m.people ?? []).filter { $0.gymnastGroupId == nil }, onAdd: { name, pid, gid in
                    m.open = nil
                    Task {
                        await app.act(reload: reload) {
                            let created = try await m.create(name: name, personId: pid, groupId: gid)
                            m.pick(gid)
                            return "\(created.name) zu \(byId[gid]?.name ?? "") hinzugefügt"
                        }
                    }
                }, onClose: { m.open = nil })
            } else if let g = m.gymnasts?.first(where: { $0.id == m.open }) {
                GymnastDialog(g: g, groups: m.groups, showLeitung: roles.contains(.club_admin) && !also(g).isEmpty, jsCoach: roles.contains(.js_coach), onSave: { name, gid, js in
                    m.open = nil
                    let to = m.groups.first { $0.id == gid }
                    let back: (() async throws -> Void)? = gid != g.groupId ? { try await patchGymnast(g.id, groupId: g.groupId) } : nil
                    Task {
                        await app.act(reload: reload, undo: back) {
                            try await patchGymnast(g.id, name: name != g.name ? name : nil, groupId: gid, jsNumber: roles.contains(.js_coach) && !js.isEmpty && js != g.jsNumber ? js : nil)
                            return gid != g.groupId && to != nil ? movedText(name, to!.name) : "Gespeichert."
                        }
                    }
                }, onArchive: { m.open = nil; archive(g) }, onPeople: { m.open = nil; onOpen(.personen, nil) }, onClose: { m.open = nil }).id(g.id)
            }
        }
    }

    private func archive(_ g: Gymnast) {
        let m = model
        Task {
            await app.act(reload: { await m.reload() }, undo: { try await patchGymnast(g.id, groupId: g.groupId, archived: g.archived) }) {
                try await patchGymnast(g.id, groupId: g.groupId, archived: !g.archived)
                return g.archived ? "\(g.name) wiederhergestellt." : "\(g.name) archiviert."
            }
        }
    }
}

struct GymnastDialog: View {
    let g: Gymnast
    let groups: [GroupRef]
    let showLeitung: Bool
    let jsCoach: Bool
    let onSave: (String, String?, String) -> Void
    let onArchive: () -> Void
    let onPeople: () -> Void
    let onClose: () -> Void
    @State private var name: String
    @State private var gid: String?
    @State private var js: String
    @State private var pick = false

    init(g: Gymnast, groups: [GroupRef], showLeitung: Bool, jsCoach: Bool, onSave: @escaping (String, String?, String) -> Void, onArchive: @escaping () -> Void, onPeople: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.g = g; self.groups = groups; self.showLeitung = showLeitung; self.jsCoach = jsCoach; self.onSave = onSave; self.onArchive = onArchive; self.onPeople = onPeople; self.onClose = onClose
        _name = State(initialValue: g.name); _gid = State(initialValue: g.groupId); _js = State(initialValue: g.jsNumber ?? "")
    }

    var body: some View {
        let cur = groups.first { $0.id == gid }
        FormSheet(title: g.name, enabled: !name.trimmingCharacters(in: .whitespaces).isEmpty, onAction: { onSave(name.trimmingCharacters(in: .whitespaces), gid, js.trimmingCharacters(in: .whitespaces)) }, onClose: onClose) {
            SwiftUI.Section {
                FormField(label: "Name", text: $name)
                if jsCoach { FormField(label: "J+S-Nummer", text: $js, kind: .number) }
                FormPick(label: "Gruppe", value: cur.map { groupLabel($0.name, $0.level) } ?? "– keine –") { pick = true }
            } footer: {
                VStack(alignment: .leading, spacing: Tok.space1) {
                    if jsCoach { FormNote("J+S-Nummer: 4 bis 10 Ziffern, für den NDS-Export.") }
                    FormNote("Wechsel verschiebt die Person in die andere Gruppe; bisherige Anwesenheiten bleiben.")
                }
            }
            if showLeitung {
                SwiftUI.Section {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) { Text("Auch Leitung mit Login").fontWeight(.semibold).foregroundStyle(Tok.ink); Muted("Gleiche Person unter «Personen und Logins»") }
                        Spacer(minLength: Tok.space2)
                        Button("Öffnen", action: onPeople).fontWeight(.semibold).foregroundStyle(Tok.petrol).buttonStyle(.borderless)
                    }
                    .frame(minHeight: 56)
                }
            }
            SwiftUI.Section {
                FormButton(title: g.archived ? "Wiederherstellen" : "Archivieren", danger: !g.archived, action: onArchive)
            } footer: { FormNote("Archivieren nimmt die Person aus der Anwesenheitsliste; die bisherigen Anwesenheiten bleiben erhalten.") }
        }
        .sheet(isPresented: $pick) {
            PickerSheet(title: "Gruppe", options: groups.map { Opt(id: $0.id, label: groupLabel($0.name, $0.level)) }, selected: gid ?? "", onPick: { gid = $0; pick = false }, onClose: { pick = false })
        }
    }
}

struct AddDialog: View {
    let groups: [GroupRef]
    let people: [Person]
    let onAdd: (String?, String?, String) -> Void
    let onClose: () -> Void
    @State private var name = ""
    @State private var pid = ""
    @State private var existing = false // two-step choice: a new person or an existing one
    @State private var gid: String
    @State private var pick = ""

    init(groups: [GroupRef], current: String, people: [Person], onAdd: @escaping (String?, String?, String) -> Void, onClose: @escaping () -> Void) {
        self.groups = groups; self.people = people; self.onAdd = onAdd; self.onClose = onClose
        _gid = State(initialValue: groups.first { $0.id == current }?.id ?? groups.first?.id ?? "")
    }

    var body: some View {
        let person = people.first { $0.id == pid }
        let group = groups.first { $0.id == gid }
        FormSheet(title: "Turner:in hinzufügen", action: "Hinzufügen", enabled: group != nil && (existing ? person != nil : !name.trimmingCharacters(in: .whitespaces).isEmpty), onAction: {
            onAdd(existing ? nil : name.trimmingCharacters(in: .whitespaces), existing ? person?.id : nil, group!.id)
        }, onClose: onClose) {
            SwiftUI.Section {
                Picker("Person", selection: $existing) { Text("Neue Person").tag(false); Text("Bestehende Person").tag(true) }.pickerStyle(.segmented)
                    .onChange(of: existing) { _, _ in name = ""; pid = "" }
                if existing { FormPick(label: "Bestehende Person", value: person?.name ?? "Person wählen …") { pick = "person" } }
                else { FormField(label: "Vor- und Nachname", text: $name) }
            } footer: { FormNote("Wer schon unter «Personen und Logins» steht, wird hier nur einer Gruppe zugeteilt.") }
            SwiftUI.Section { FormPick(label: "Gruppe", value: group.map { groupLabel($0.name, $0.level) } ?? "Gruppe wählen …") { pick = "group" } }
        }
        .sheet(isPresented: Binding(get: { !pick.isEmpty }, set: { if !$0 { pick = "" } })) {
            if pick == "person" {
                PickerSheet(title: "Bestehende Person", options: people.map { Opt(id: $0.id, label: $0.roles.contains(.coach) ? "\($0.name) · \(uiRole($0.roles).label)" : $0.name) }, selected: pid, search: true, onPick: { pid = $0; pick = "" }, onClose: { pick = "" })
            } else {
                PickerSheet(title: "Gruppe", options: groups.map { Opt(id: $0.id, label: groupLabel($0.name, $0.level)) }, selected: gid, onPick: { gid = $0; pick = "" }, onClose: { pick = "" })
            }
        }
    }
}
