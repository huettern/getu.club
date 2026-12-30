import SwiftUI

/// What «Turner:in abmelden» opens with: the date and group of the card; from a chip also the person and the stored answer.
struct AbsenceTarget: Identifiable {
    var date: String
    var groupId: String
    var groupName: String
    var personId: String?
    var personName: String?
    var kind: String = V.A
    var id: String { "\(date)|\(groupId)|\(personId ?? "")" }
}

/// A participant's planned absence for a date range (docs/adr/0029-planning-absences.md); «Kommt» clears the range.
struct AbsenceSheet: View {
    let app: AppModel
    let target: AbsenceTarget
    let onClose: () -> Void
    let reload: () async -> Void
    @State private var members: [Components.Schemas.Participant]?
    @State private var personId: String?
    @State private var kind: String
    @State private var from: String
    @State private var to: String
    @State private var picking = false
    @State private var error = ""
    @State private var busy = false

    init(app: AppModel, target: AbsenceTarget, members: [Components.Schemas.Participant]? = nil, onClose: @escaping () -> Void, reload: @escaping () async -> Void) {
        self.app = app; self.target = target; self.onClose = onClose; self.reload = reload
        _members = State(initialValue: members)
        _personId = State(initialValue: target.personId)
        // «Kommt» is no stored kind, so an unknown kind starts as «Abwesend».
        _kind = State(initialValue: target.kind == V.E ? V.E : V.A)
        _from = State(initialValue: target.date); _to = State(initialValue: target.date)
    }

    private static let comes = "K"

    var body: some View {
        let name = members?.first { $0.id == personId }?.name ?? (personId == target.personId ? target.personName : nil)
        NavigationStack {
            Form {
                if !error.isEmpty { Section { ErrorBox(error).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) } }
                Section {
                    Button { picking = true } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 0) {
                                Text("Turner:in").tok("caption").foregroundStyle(Tok.inkMuted)
                                Text(name ?? "Wählen").tok("body").foregroundStyle(Tok.ink)
                            }
                            Spacer()
                            Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Tok.inkMuted)
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).disabled(members == nil)
                    Picker("Antwort", selection: $kind) { Text("Abwesend").tag(V.A); Text("Eventuell").tag(V.E); Text("Kommt").tag(Self.comes) }.pickerStyle(.segmented)
                    DateField(title: "Von", date: Binding(get: { from }, set: { from = $0; if to < $0 { to = $0 } }))
                    DateField(title: "Bis", date: $to, min: from)
                } header: { Text(target.groupName) } footer: {
                    Text(kind == Self.comes ? "Entfernt die Abmeldung in diesem Zeitraum." : "Nur ein Hinweis für die Leitung. Die Anwesenheit wird am Training erfasst.")
                }
                Section {
                    GButton("Speichern", primary: true) { save() }.disabled(busy || personId == nil).listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                }
            }
            .scrollContentBackground(.hidden).background(Tok.surface)
            .navigationTitle("Turner:in abmelden").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onClose).foregroundStyle(Tok.petrol) } }
            .task { if members == nil { await load() } }
            .sheet(isPresented: $picking) {
                PickerSheet(title: "Turner:in", options: (members ?? []).map { Opt(id: $0.id, label: $0.name) }, selected: personId ?? "", search: true,
                            onPick: { personId = $0; picking = false }, onClose: { picking = false })
            }
        }
        .presentationDetents([.large]).presentationDragIndicator(.visible)
    }

    private func load() async {
        let names = await peopleNames()
        do {
            let all = try await Api.call { try await Api.client.listParticipants().ok.body.json }
            members = renamed(all, names).filter { $0.groupIds.contains(target.groupId) }
        } catch { self.error = errText(error) }
    }

    private func save() {
        guard let id = personId else { return }
        if let e = rangeError(from, to) { error = e; return }
        let (from, to, kind) = (from, to, kind)
        busy = true
        Task {
            do {
                try await Api.call {
                    if kind == Self.comes { _ = try await Api.client.clearParticipantAbsences(path: .init(id: id), query: .init(from: from, to: to)).noContent }
                    else { _ = try await Api.client.setParticipantAbsences(path: .init(id: id), body: .json(.init(from: from, to: to, kind: kind))).ok }
                }
                await reload()
                app.show("Gespeichert.")
                onClose()
            } catch { self.error = errText(error) }
            busy = false
        }
    }
}
