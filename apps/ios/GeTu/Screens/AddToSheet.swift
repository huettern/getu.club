import SwiftUI

typealias ListSummary = Components.Schemas.ElementListSummary


@Observable @MainActor
final class AddToModel {
    var lists: [ListSummary]?
    var picked: String?
    var err = ""
    var busy = false
    var newName: String?
    var newRoutine = false
    var newApp = ""
    var filter = ""
    var showApps = false
    /// The id of the last «Anlegen» and what it held: a repeat after a lost answer is the same create, not a second list.
    private var attempt: (content: [String], id: String)?

    init(lists: [ListSummary]? = nil) { self.lists = lists }

    func load() async {
        do { let l = try await elementLists(); if !Task.isCancelled { lists = l } }
        catch { if !Task.isCancelled { lists = []; err = errText(error) } }
    }

    var sorted: [ListSummary] { (lists ?? []).filter { filter.isEmpty || norm($0.name).contains(norm(filter)) }.sorted { $0.updatedAt > $1.updatedAt } }

    /// Appends to the picked list, or first creates the list called `create` («Anlegen»); the toast text when it worked.
    func add(_ ids: [Int], create: String? = nil) async -> String? {
        let l = lists?.first { $0.id == picked }
        if create == nil && l == nil { return nil }
        if ids.count + (create != nil ? 0 : l?.itemCount ?? 0) > MAX_ITEMS { err = "Eine Liste hat höchstens \(MAX_ITEMS) Elemente."; return nil }
        busy = true; err = ""
        do {
            let name: String
            if let create {
                // A new list is created with its items in one request: two calls once left an empty list behind when the second one failed.
                let content = [create, newRoutine ? newApp : ""] + ids.map(String.init)
                if attempt?.content != content { attempt = (content, newId()) }
                _ = try await KeyModel.current?.beforeSeal([1, 2])
                let b = try sealedList(listInput(newRoutine ? "routine" : "list", create, newRoutine ? newApp : nil, nil, ids.map { ($0, nil) }, [], []), row: attempt!.id, create: true)
                // `id_taken` for our own new id: the first try arrived.
                do { _ = try await Api.call { try await Api.client.createElementList(body: .json(b)).created } }
                catch let e as ApiError where e.code == "id_taken" {}
                attempt = nil
                name = create
            } else {
                let t = l!
                try await Unsent.once("items \(t.id) \(ids)", ids.count) { made in
                    _ = try await Api.call { try await Api.client.appendElementListItems(path: .init(id: t.id), body: .json(.init(elementIds: ids, ids: made))).ok }
                }
                name = t.name
            }
            return "\(ids.count == 1 ? "1 Element" : "\(ids.count) Elemente") zu «\(name)» hinzugefügt."
        } catch { err = errText(error); busy = false; return nil }
    }
}

/// Add elements to an existing Übung or Liste, or to a new one (the picker of apps/web/src/AddToList.tsx). `onDone` gets the toast text.
struct AddToSheet: View {
    let ids: [Int]
    let onClose: () -> Void
    let onDone: (String) -> Void
    @State private var m: AddToModel
    init(ids: [Int], model: AddToModel = AddToModel(), onClose: @escaping () -> Void, onDone: @escaping (String) -> Void = { _ in }) {
        self.ids = ids; self.onClose = onClose; self.onDone = onDone; _m = State(initialValue: model)
    }

    var body: some View {
        @Bindable var m = m
        let sorted = m.sorted
        let recent = Array(sorted.prefix(5))
        let rest = sorted.dropFirst(5).sorted { deCompare($0.name, $1.name) < 0 }
        NavigationStack {
            List {
                if m.lists == nil { Muted("Lädt …").listRowBackground(Tok.surface) }
                else if sorted.isEmpty && m.err.isEmpty { Muted("Es gibt noch keine Übung oder Liste.").listRowBackground(Tok.surface) }
                if !recent.isEmpty { Section { ForEach(recent, id: \.id) { row($0) } } header: { head("Zuletzt geändert") } }
                if !rest.isEmpty { Section { ForEach(rest, id: \.id) { row($0) } } header: { head("Alle") } }
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(Tok.surface)
            .safeAreaInset(edge: .top, spacing: 0) {
                if !(m.lists ?? []).isEmpty { GField(label: "Übungen und Listen suchen", text: $m.filter).padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { footer }
            .navigationTitle("Zu Übung oder Liste").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onClose).foregroundStyle(Tok.petrol) }
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) { Text("Zu Übung oder Liste").tok("heading"); Text(ids.count == 1 ? "1 Element" : "\(ids.count) Elemente").tok("caption").foregroundStyle(Tok.inkMuted) }
                        .accessibilityElement(children: .combine)
                }
            }
        }
        .presentationDetents([.large]).presentationDragIndicator(.visible)
        .sheet(isPresented: $m.showApps) {
            PickerSheet(title: "Gerät", options: APPARATUS.map { Opt(id: $0.0, label: $0.1) }, selected: m.newApp, onPick: { m.newApp = $0; m.showApps = false }, onClose: { m.showApps = false })
        }
        .task { if m.lists == nil { await m.load() } }
    }

    private func head(_ t: String) -> some View { Text(t).tok("label").foregroundStyle(Tok.inkMuted).textCase(nil) }

    private func row(_ l: ListSummary) -> some View {
        let on = m.picked == l.id
        return Button { m.picked = l.id; m.newName = nil } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(l.name).tok("body").fontWeight(on ? .semibold : .regular).foregroundStyle(Tok.ink)
                    HStack(spacing: Tok.space2) {
                        ElChip(text: l.kind == V.routine ? "Übung" : "Liste", strong: l.kind == V.routine)
                        Muted("\(l.itemCount) \(l.itemCount == 1 ? "Element" : "Elemente")")
                    }
                }
                Spacer(minLength: 0)
                if on { Image(systemName: "checkmark").foregroundStyle(Tok.petrol) }
            }
            .frame(minHeight: 56).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(m.busy).listRowBackground(Tok.surface)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var footer: some View {
        @Bindable var m = m
        return VStack(spacing: Tok.space2) {
            if let n = m.newName {
                GField(label: m.newRoutine ? "Name der neuen Übung" : "Name der neuen Liste", text: Binding(get: { n }, set: { m.newName = String($0.prefix(120)) }))
                if m.newRoutine { PickerField(label: "Gerät", value: APPARATUS.first { $0.0 == m.newApp }?.1 ?? "Wählen …") { m.showApps = true } }
                HStack(spacing: Tok.space2) {
                    GButton("Abbrechen") { m.newName = nil }
                    GButton("Anlegen", primary: true) { run(create: n.trimmingCharacters(in: .whitespaces)) }
                        .disabled(n.trimmingCharacters(in: .whitespaces).isEmpty || m.busy || (m.newRoutine && m.newApp.isEmpty))
                }
            } else {
                HStack(spacing: Tok.space2) {
                    GTextButton("Neue Übung") { m.newName = ""; m.newRoutine = true; m.picked = nil; m.newApp = "" }
                    GTextButton("Neue Liste") { m.newName = ""; m.newRoutine = false; m.picked = nil }
                }
            }
            ErrorBox(m.err)
            if m.newName == nil { GButton("Hinzufügen", primary: true) { run() }.disabled(m.picked == nil || m.busy) }
        }
        .padding(Tok.space4).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
    }

    private func run(create: String? = nil) {
        Task { if let msg = await m.add(ids, create: create) { onDone(msg) } }
    }
}
