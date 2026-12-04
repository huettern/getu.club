import SwiftUI

private let DESC_ROUTINE = "Eine Übung ist ein Ablauf an einem Gerät, die Reihenfolge ist die Wettkampfübung."
private let DESC_LIST = "Eine Liste sammelt Elemente in beliebiger Reihenfolge, auch von mehreren Geräten."

@Observable @MainActor
final class UebungenModel {
    var lists: [ListSummary]?
    var error = ""
    var filter = ""
    /// The list shown (pushed on a phone, the detail column on an iPad).
    var openId: String?
    /// nil = closed; "kind" asks Übung or Liste, "app" asks the Gerät of a Übung.
    var step: String?
    /// False for injected state (snapshots): the screen then does not load over it.
    let live: Bool

    init(lists: [ListSummary]? = nil, error: String = "") { self.lists = lists; self.error = error; live = lists == nil && error.isEmpty }

    func load() async {
        error = ""
        do { lists = try await Api.call { try await Api.client.listElementLists().ok.body.json } } catch { self.error = errText(error) }
    }

    /// The web's «Neue Übung oder Liste»: an empty one called «Neue Übung» (with its Gerät) or «Neue Liste»; the new id, or nil with the error set.
    func create(app: String?) async -> String? {
        // shortcut: built by hand, the generated client leaves `apparatus` and `category` out when nil, but the contract requires them as null; upgrade when the generator keeps explicit nulls.
        let body: [String: Any] = ["kind": app != nil ? "routine" : "list", "name": app != nil ? "Neue Übung" : "Neue Liste", "apparatus": app ?? NSNull(), "category": NSNull(),
                                   "items": [Any](), "people": [String](), "groups": [String]()]
        do {
            let data = try await Api.postJSON("element-lists", JSONSerialization.data(withJSONObject: body))
            return ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["id"] as? String
        } catch { self.error = errText(error); return nil }
    }

    func shown(_ kind: ListSummary.kindPayload) -> [ListSummary] { (lists ?? []).filter { $0.kind == kind && (filter.isEmpty || norm($0.name).contains(norm(filter))) } }
}

private func assignees(_ l: ListSummary) -> String {
    let n = (l.people + l.groups).map(\.name)
    return n.count > 2 ? "\(n.count) Zuweisungen" : n.joined(separator: ", ")
}

private func meta(_ l: ListSummary) -> String {
    [code(l.apparatus?.rawValue).isEmpty ? "gemischt" : code(l.apparatus?.rawValue), l.category.flatMap { CAT_LABEL[$0.rawValue] }, "\(l.itemCount) Elemente", assignees(l).isEmpty ? nil : assignees(l)]
        .compactMap { $0 }.joined(separator: " · ")
}

/// «Katalog | Übungen und Listen» under the Elemente bar.
struct ElementeTabs: View {
    @Binding var tab: Int
    var body: some View {
        Picker("Ansicht", selection: $tab) { Text("Katalog").tag(0); Text("Übungen und Listen").tag(1) }
            .pickerStyle(.segmented).padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2)
    }
}

/// «Elemente › Übungen und Listen»: the lists grouped as Übungen and Listen, «Neu» creates one.
struct UebungenList: View {
    let app: AppModel
    @Bindable var m: UebungenModel
    @Binding var tab: Int
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        VStack(spacing: 0) {
            ElementeTabs(tab: $tab)
            Divider().overlay(Tok.line)
            if let lists = m.lists {
                if lists.isEmpty {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        ErrorBox(m.error)
                        Muted("Noch keine Übungen oder Listen. Leg die erste an: im Katalog Elemente auswählen und «Hinzufügen».")
                    }
                    .padding(Tok.space4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                } else { list }
            } else {
                VStack(alignment: .leading, spacing: Tok.space2) { if m.error.isEmpty { Muted("Lädt …") } else { ErrorBox(m.error); GButton("Nochmals versuchen") { Task { await m.load() } } } }
                    .padding(Tok.space4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .background(Tok.surface)
        .navigationTitle("Elemente").lightBar()
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { m.step = "kind" } label: { Label("Neu", systemImage: "plus") }.fontWeight(.semibold).foregroundStyle(Tok.petrol).accessibilityLabel("Neue Übung oder Liste").accessibilityIdentifier("uebung.new") } }
        // Back from an editor: the list changed there.
        .onAppear { if m.live { Task { await m.load() } } }
        .sheet(isPresented: Binding(get: { m.step != nil }, set: { if !$0 { m.step = nil } })) { NewSheet(m: m, onCreate: create) }
    }

    private func create(_ app: String?) {
        m.step = nil
        Task { if let id = await m.create(app: app) { m.openId = id } }
    }

    private var list: some View {
        List {
            ErrorBox(m.error).listRowBackground(Tok.surface).listRowSeparator(.hidden)
            GField(label: "Übungen und Listen filtern", text: $m.filter).listRowBackground(Tok.surface).listRowSeparator(.hidden)
            ForEach([(ListSummary.kindPayload.routine, "Übungen", DESC_ROUTINE), (.list, "Listen", DESC_LIST)], id: \.1) { kind, title, desc in
                let g = m.shown(kind)
                if !g.isEmpty {
                    Section {
                        ForEach(g, id: \.id) { l in
                            Button { m.openId = l.id } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(l.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                                    Muted(meta(l))
                                    Muted("Geändert von \(l.updatedBy.name), \(whenText(l.updatedAt))")
                                }
                                .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain).accessibilityIdentifier("uebung.row")
                            .listRowBackground(sizeClass == .regular && m.openId == l.id ? Tok.petrolSoft : Tok.surface).listRowSeparatorTint(Tok.line)
                        }
                    } header: {
                        VStack(alignment: .leading, spacing: 2) { Text(title).tok("label").foregroundStyle(Tok.inkMuted); Muted(desc) }.textCase(nil).padding(.top, Tok.space2)
                    }
                }
            }
            Muted("Eine Liste darf Geräte mischen. Eine Übung gehört zu einem Gerät, die Reihenfolge ist die Wettkampfübung.").listRowBackground(Tok.surface).listRowSeparator(.hidden)
        }
        .listStyle(.plain).scrollContentBackground(.hidden)
    }
}

/// First asks Übung or Liste; a Übung needs its Gerät.
struct NewSheet: View {
    @Bindable var m: UebungenModel
    let onCreate: (String?) -> Void
    @State private var app = ""

    var body: some View {
        NavigationStack {
            List {
                if m.step == "app" {
                    ForEach(APPARATUS, id: \.0) { c, n in
                        Button { app = c } label: {
                            HStack { Text(n).tok("body").fontWeight(app == c ? .semibold : .regular).foregroundStyle(Tok.ink); Spacer(); if app == c { Image(systemName: "checkmark").foregroundStyle(Tok.petrol) } }.frame(minHeight: 44)
                        }
                        .accessibilityAddTraits(app == c ? .isSelected : [])
                    }
                    GButton("Anlegen", primary: true) { onCreate(app) }.disabled(app.isEmpty).listRowSeparator(.hidden)
                } else {
                    row("Übung", DESC_ROUTINE) { m.step = "app" }
                    row("Liste", DESC_LIST) { onCreate(nil) }
                }
            }
            .listStyle(.plain)
            .navigationTitle(m.step == "app" ? "Neue Übung: Gerät" : "Was möchtest du anlegen?").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { m.step = nil }.foregroundStyle(Tok.petrol) } }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }

    private func row(_ label: String, _ text: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            VStack(alignment: .leading, spacing: 2) { Text(label).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink); Muted(text) }
                .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
