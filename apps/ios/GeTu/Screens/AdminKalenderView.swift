import SwiftUI

typealias Affected = Operations.listAffectedSessions.Output.Ok.Body.jsonPayloadPayload

struct CalendarForm { let label: String; let kind: CalendarKind; let from: String; let to: String; let scope: String; let noTraining: Bool }

private let FAR = ("2000-01-01", "2100-12-31") // same window as the web
private let PERIODS: [(Period, String)] = [(.upcoming, "Ab heute"), (.past, "Vergangene"), (.all, "Alle")]
private func range(_ e: CalendarEntry) -> String { e.from == e.to ? formatDate(e.from) : "\(formatDate(e.from)) – \(formatDate(e.to))" }

/// Ferien, Feiertage und Hallensperrungen; the state lives here so snapshots can set it.
@Observable @MainActor
final class KalenderModel {
    var entries: [CalendarEntry]?
    var affected: [Affected] = []
    var trainings: [Training] = []
    var halls: [Components.Schemas.Hall] = []
    var error = false
    var period = Period.upcoming
    var kind: CalendarKind?
    var pickKind = false
    /// Entry id, or "new".
    var editing: String?
    var remove: CalendarEntry?

    init(entries: [CalendarEntry]? = nil, affected: [Affected] = [], trainings: [Training] = [], halls: [Components.Schemas.Hall] = [], error: Bool = false, editing: String? = nil) {
        self.entries = entries; self.affected = affected; self.trainings = trainings; self.halls = halls; self.error = error; self.editing = editing
    }

    func reload() async {
        do {
            entries = try await Api.call { try await Api.client.listCalendar(query: .init(from: FAR.0, to: FAR.1)).ok.body.json }
            affected = try await Api.call { try await Api.client.listAffectedSessions().ok.body.json }
            trainings = try await Api.call { try await Api.client.listTrainings().ok.body.json }.filter { !$0.archived }
            halls = try await Api.call { try await Api.client.listHalls().ok.body.json }.filter { !$0.archived }
            error = false
        } catch { self.error = true }
    }

    /// Throws ApiError. The change states `trainingId` and `hallId` as explicit nulls, which clears the old scope in place (the generated client would leave a nil out).
    func save(_ old: CalendarEntry?, _ f: CalendarForm) async throws {
        let (t, h) = scopeBody(f.scope)
        if let old {
            let body: [String: Any] = ["from": f.from, "to": f.to, "label": f.label, "noTraining": f.noTraining, "kind": f.kind.rawValue, "trainingId": t as Any? ?? NSNull(), "hallId": h as Any? ?? NSNull()]
            _ = try await Api.patchJSON("calendar/\(old.id)", JSONSerialization.data(withJSONObject: body))
        } else {
            _ = try await Api.call { try await Api.client.createCalendarEntry(body: .json(.init(from: f.from, to: f.to, label: f.label, noTraining: f.noTraining, trainingId: t, hallId: h, kind: f.kind))).created }
        }
    }

    func delete(_ id: String) async throws { _ = try await Api.call { try await Api.client.deleteCalendarEntry(path: .init(id: id)).noContent } }
}

struct AdminKalenderView: View {
    let app: AppModel
    let onOpen: (AdminDest, String?) -> Void
    @State private var model: KalenderModel
    init(app: AppModel, model: KalenderModel = KalenderModel(), onOpen: @escaping (AdminDest, String?) -> Void = { _, _ in }) { self.app = app; self.onOpen = onOpen; _model = State(initialValue: model) }

    private var scopes: [Opt] {
        [Opt(id: "all", label: "Alle Trainings")] + model.trainings.map { Opt(id: "t:\($0.id)", label: "Training: \($0.name)", color: $0.color) } + model.halls.map { Opt(id: "h:\($0.id)", label: "Halle: \($0.name)") }
    }

    var body: some View {
        @Bindable var m = model
        let rows = filterEntries(m.entries ?? [], m.period, m.kind, today())
        let scopes = scopes
        let reload = { await model.reload() }
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Picker("Zeitraum", selection: $m.period) { ForEach(PERIODS, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented)
                GChip(label: "Art: " + (CALENDAR_KINDS.first { $0.0 == m.kind }?.1 ?? "Alle"), selected: m.kind != nil, dropdown: true) { m.pickKind = true }
            }
            .padding(Tok.space4).frame(maxWidth: .infinity, alignment: .leading)
            Divider().overlay(Tok.line)
            List {
                if m.error { ErrorBox("Der Kalender konnte nicht geladen werden.").listRowBackground(Color.clear) }
                if m.entries != nil && rows.isEmpty { Muted("Keine Einträge.").listRowBackground(Color.clear) }
                ForEach(rows, id: \.id) { e in
                    Button { m.editing = e.id } label: {
                        AdminRow(e.label, "\(CALENDAR_KINDS.first { $0.0 == e.kind }!.1) · \(range(e))", third: "\(scopes.first { $0.id == scopeValue(e.trainingId, e.hallId) }?.label ?? "Archiviert") · \(e.noTraining ? "Kein Training" : "Nur Hinweis")") {}
                            .padding(.vertical, Tok.space1)
                    }
                    .buttonStyle(.plain).listRowBackground(Tok.surfaceRaised)
                    .swipeActions { Button("Entfernen", role: .destructive) { m.remove = e } }
                }
                if !m.affected.isEmpty {
                    GCard {
                        VStack(alignment: .leading, spacing: Tok.space2) {
                            Text("Auswirkung auf den Plan").tok("heading").foregroundStyle(Tok.ink)
                            Muted("Der Kalender ändert bestehende Termine nie. Diese geplanten Termine liegen in einem Eintrag mit «Kein Training»:")
                            ForEach(Array(m.affected.enumerated()), id: \.offset) { _, a in Text("\(formatDay(a.date)) · \(a.training.name) · \(a.entry.label)").tok("body").foregroundStyle(Tok.ink) }
                            GButton("Zur Vorschau") { onOpen(.vorschau, nil) }
                        }
                        .padding(Tok.space4)
                    }
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
            }
            .adminList()
        }
        .background(Tok.surface)
        .navigationTitle("Kalender").lightBar()
        .toolbar { ToolbarItem(placement: .primaryAction) { Button { m.editing = "new" } label: { Label("Eintrag", systemImage: "plus") }.foregroundStyle(Tok.petrol).accessibilityLabel("Eintrag hinzufügen") } }
        .refreshable { await reload() }
        .task { if m.entries == nil && !m.error { await reload() } }
        .sheet(isPresented: $m.pickKind) {
            PickerSheet(title: "Art", options: [Opt(id: "", label: "Alle Arten")] + CALENDAR_KINDS.map { Opt(id: $0.0.rawValue, label: $0.1) }, selected: m.kind?.rawValue ?? "", onPick: { v in m.kind = CALENDAR_KINDS.first { $0.0.rawValue == v }?.0; m.pickKind = false }, onClose: { m.pickKind = false })
        }
        .sheet(isPresented: Binding(get: { m.editing != nil && (m.editing == "new" || m.entries?.contains { $0.id == m.editing } == true) }, set: { if !$0 { m.editing = nil } })) {
            let entry = m.entries?.first { $0.id == m.editing }
            EntryDialog(entry: entry, scopes: scopes, onSave: { f in
                try await m.save(entry, f); await reload(); m.editing = nil; app.show("Gespeichert.")
            }, onDelete: { m.editing = nil; if let entry { delete(entry) } }, onClose: { m.editing = nil }).id(m.editing)
        }
        .alert("Eintrag «\(m.remove?.label ?? "")» entfernen?", isPresented: Binding(get: { m.remove != nil }, set: { if !$0 { m.remove = nil } })) {
            Button("Entfernen", role: .destructive) { if let e = m.remove { delete(e) }; m.remove = nil }
            Button("Abbrechen", role: .cancel) { m.remove = nil }
        } message: { Text("Bestehende Termine ändern sich dadurch nicht.") }
    }

    private func delete(_ e: CalendarEntry) {
        let m = model
        Task { await app.act(reload: { await m.reload() }) { try await m.delete(e.id); return "Entfernt." } }
    }
}

/// Create or edit (board `Admin-Kalender-Android`). `onSave` throws ApiError, shown in the dialog.
struct EntryDialog: View {
    let entry: CalendarEntry?
    let scopes: [Opt]
    let onSave: (CalendarForm) async throws -> Void
    let onDelete: () -> Void
    let onClose: () -> Void
    @State private var label: String
    @State private var kind: CalendarKind
    @State private var from: String
    @State private var to: String
    @State private var scope: String
    @State private var noTraining: Bool
    @State private var pick = ""
    @State private var confirmDelete = false
    @State private var error = ""
    @State private var busy = false

    init(entry: CalendarEntry?, scopes: [Opt], onSave: @escaping (CalendarForm) async throws -> Void, onDelete: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.entry = entry; self.scopes = scopes; self.onSave = onSave; self.onDelete = onDelete; self.onClose = onClose
        _label = State(initialValue: entry?.label ?? ""); _kind = State(initialValue: entry?.kind ?? .event)
        _from = State(initialValue: entry?.from ?? today()); _to = State(initialValue: entry?.to ?? today())
        _scope = State(initialValue: entry.map { scopeValue($0.trainingId, $0.hallId) } ?? "all"); _noTraining = State(initialValue: entry?.noTraining ?? false)
    }

    private var options: [Opt] { scopes.contains { $0.id == scope } ? scopes : scopes + [Opt(id: scope, label: "Archiviert")] }

    var body: some View {
        FormSheet(title: entry == nil ? "Neuer Eintrag" : "Eintrag", enabled: !busy, onAction: submit, onClose: onClose) {
            if !error.isEmpty { SwiftUI.Section { ErrorBox(error) }.listRowBackground(Color.clear) }
            SwiftUI.Section {
                FormField(label: "Bezeichnung", text: $label)
                FormPick(label: "Art", value: CALENDAR_KINDS.first { $0.0 == kind }!.1) { pick = "kind" }
                FormDate(label: "Von", value: $from).onChange(of: from) { _, f in if to < f { to = f } }
                FormDate(label: "Bis", value: $to)
                FormPick(label: "Gilt für", value: options.first { $0.id == scope }!.label) { pick = "scope" }
            } footer: { FormNote("Alle Trainings, ein einzelnes Training oder eine Halle.") }
            SwiftUI.Section {
                Picker("Wirkung", selection: $noTraining) { Text("Kein Training").tag(true); Text("Nur Hinweis").tag(false) }.pickerStyle(.segmented)
            } header: { Text("Wirkung") } footer: { FormNote("«Kein Training» lässt die betroffenen Termine beim Generieren aus; «Nur Hinweis» zeigt den Eintrag im Trainingsplan, das Training findet statt.") }
            if entry != nil { SwiftUI.Section { FormButton(title: "Eintrag entfernen", danger: true) { confirmDelete = true } } }
        }
        .sheet(isPresented: Binding(get: { !pick.isEmpty }, set: { if !$0 { pick = "" } })) {
            if pick == "kind" {
                PickerSheet(title: "Art", options: CALENDAR_KINDS.map { Opt(id: $0.0.rawValue, label: $0.1) }, selected: kind.rawValue, onPick: { v in kind = CALENDAR_KINDS.first { $0.0.rawValue == v }!.0; if defaultNoTraining(kind) { noTraining = true }; pick = "" }, onClose: { pick = "" })
            } else {
                PickerSheet(title: "Gilt für", options: options, selected: scope, onPick: { scope = $0; pick = "" }, onClose: { pick = "" })
            }
        }
        .alert("Eintrag «\(entry?.label ?? "")» entfernen?", isPresented: $confirmDelete) {
            Button("Entfernen", role: .destructive, action: onDelete)
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("Bestehende Termine ändern sich dadurch nicht.") }
    }

    private func submit() {
        error = label.trimmingCharacters(in: .whitespaces).isEmpty ? "Bezeichnung fehlt. Gib dem Eintrag einen Namen." : to < from ? "«Bis» liegt vor «Von». Wähle ein späteres Datum." : ""
        if !error.isEmpty { return }
        busy = true
        Task {
            do { try await onSave(CalendarForm(label: label.trimmingCharacters(in: .whitespaces), kind: kind, from: from, to: to, scope: scope, noTraining: noTraining)) }
            catch let e { error = errText(e); busy = false }
        }
    }
}
