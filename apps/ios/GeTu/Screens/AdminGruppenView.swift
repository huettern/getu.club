import SwiftUI

typealias GroupPatch = Operations.patchGroup.Input.Body.jsonPayload

/// The one group list: active groups of active trainings in plan order; the state lives here so snapshots can set it.
@Observable @MainActor
final class GruppenModel {
    var trainings: [Training]?
    var gymnasts: [Gymnast] = []
    var error = false
    /// Group id of the open dialog.
    var open: String?

    init(trainings: [Training]? = nil, gymnasts: [Gymnast] = [], error: Bool = false, open: String? = nil) { self.trainings = trainings; self.gymnasts = gymnasts; self.error = error; self.open = open }

    func reload() async {
        do {
            trainings = try await Api.call { try await Api.client.listTrainings().ok.body.json }.filter { !$0.archived }
            gymnasts = try await Api.call { try await Api.client.listGymnasts().ok.body.json }
            error = false
        } catch { self.error = true }
    }

    func patch(_ id: String, _ body: GroupPatch) async throws { _ = try await Api.call { try await Api.client.patchGroup(path: .init(id: id), body: .json(body)).ok } }
}

struct AdminGruppenView: View {
    let app: AppModel
    let onOpen: (AdminDest, String?) -> Void
    @State private var model: GruppenModel
    init(app: AppModel, model: GruppenModel = GruppenModel(), onOpen: @escaping (AdminDest, String?) -> Void = { _, _ in }) { self.app = app; self.onOpen = onOpen; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        let rows = (m.trainings ?? []).flatMap { t in t.groups.filter { !$0.value1.archived }.map { (t, $0.value1, $0.value2) } }
        let sel = rows.first { $0.1.id == m.open }
        let reload = { await model.reload() }
        List {
            if m.error { ErrorBox("Die Gruppen konnten nicht geladen werden.").listRowBackground(Color.clear) }
            Muted("Die einzige Gruppenliste: Trainingsplan, Anwesenheit und Turner:innen verwenden genau diese Gruppen. Jede Gruppe gehört zu genau einem Training; Zeit und Halle kommen von dort.").listRowBackground(Color.clear)
            ForEach(rows, id: \.1.id) { t, g, _ in
                Button { m.open = g.id } label: {
                    AdminRow(groupLabel(g.name, g.level), "\(t.name) · \(trainingTimes(t)) · \(g.gymnastCount) Turner:innen") { ColorSquare(color: t.color) }.padding(.vertical, Tok.space1)
                }
                .buttonStyle(.plain).listRowBackground(Tok.surfaceRaised)
            }
            Muted("Die Reihenfolge entspricht dem Trainingsplan. Neue Gruppen legst du im Trainingsplan an.").listRowBackground(Color.clear)
        }
        .adminList()
        .navigationTitle("Gruppen").lightBar()
        .refreshable { await reload() }
        .task { if m.trainings == nil && !m.error { await reload() } }
        .sheet(isPresented: Binding(get: { sel != nil }, set: { if !$0 { m.open = nil } })) {
            if let (t, g, x) = sel {
                GroupDialog(training: t, g: g, regular: !x.regularCoaches.isEmpty, trainings: m.trainings ?? [], members: m.gymnasts.filter { $0.groupId == g.id }, onSave: { body in
                    m.open = nil
                    Task { await app.act(reload: reload) { try await m.patch(g.id, body); return "Gespeichert." } }
                }, onGymnasts: { m.open = nil; onOpen(.turnerinnen, g.id) }, onClose: { m.open = nil }).id(g.id)
            }
        }
    }
}

struct GroupDialog: View {
    let training: Training
    let g: Components.Schemas.GroupBase
    let regular: Bool
    let trainings: [Training]
    let members: [Gymnast]
    let onSave: (GroupPatch) -> Void
    let onGymnasts: () -> Void
    let onClose: () -> Void
    @State private var name: String
    @State private var level: String
    @State private var tid: String
    @State private var pickTraining = false
    @State private var confirm = false

    init(training: Training, g: Components.Schemas.GroupBase, regular: Bool, trainings: [Training], members: [Gymnast], onSave: @escaping (GroupPatch) -> Void, onGymnasts: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.training = training; self.g = g; self.regular = regular; self.trainings = trainings; self.members = members; self.onSave = onSave; self.onGymnasts = onGymnasts; self.onClose = onClose
        _name = State(initialValue: g.name); _level = State(initialValue: g.level); _tid = State(initialValue: training.id)
    }

    var body: some View {
        let t = trainings.first { $0.id == tid } ?? training
        let label = groupLabel(g.name, g.level)
        FormSheet(title: label, enabled: !name.trimmingCharacters(in: .whitespaces).isEmpty, onAction: {
            let n = name.trimmingCharacters(in: .whitespaces), l = level.trimmingCharacters(in: .whitespaces)
            onSave(GroupPatch(name: n != g.name ? n : nil, level: l != g.level ? l : nil, trainingId: t.id != g.trainingId ? t.id : nil))
        }, onClose: onClose) {
            SwiftUI.Section {
                FormField(label: "Kürzel", text: $name)
                FormField(label: "Stufe", text: $level)
                FormPick(label: "Training", value: t.name) { pickTraining = true }
            } footer: {
                VStack(alignment: .leading, spacing: Tok.space1) {
                    FormNote("Zeit und Halle kommen vom Training. Zeit \(trainingTimes(t)). Halle \(hallNames(t).isEmpty ? "–" : hallNames(t)).")
                    if t.id != g.trainingId && regular { FormNote("Beim Wechsel des Trainings entfällt die Stammleitung der Gruppe.") }
                }
            }
            SwiftUI.Section {
                Button(action: onGymnasts) {
                    AdminRow("Turner:innen", members.isEmpty ? "Niemand zugeteilt" : "\(members.prefix(4).map(\.name).joined(separator: ", "))\(members.count > 4 ? " …" : "") · \(members.count)") {
                        Image(systemName: "figure.gymnastics").foregroundStyle(Tok.ink).accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
            }
            SwiftUI.Section {
                FormButton(title: "Gruppe entfernen", danger: true, enabled: g.gymnastCount == 0) { confirm = true }
            } footer: { FormNote("Eine Gruppe lässt sich erst entfernen, wenn niemand mehr zugeteilt ist.") }
        }
        .sheet(isPresented: $pickTraining) {
            PickerSheet(title: "Training", options: trainings.map { Opt(id: $0.id, label: $0.name, color: $0.color) }, selected: tid, onPick: { tid = $0; pickTraining = false }, onClose: { pickTraining = false })
        }
        .alert("Gruppe \(label) entfernen?", isPresented: $confirm) {
            Button("Entfernen", role: .destructive) { onSave(GroupPatch(archived: true)) }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("Niemand ist mehr zugeteilt. Vergangene Termine und Anwesenheiten von \(g.name) bleiben im Verlauf erhalten.") }
    }

    private func hallNames(_ t: Training) -> String {
        var seen: [String] = []
        for x in t.times where !seen.contains(x.hall.name) { seen.append(x.hall.name) }
        return seen.joined(separator: ", ")
    }
}
