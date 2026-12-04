import SwiftUI

typealias PlanSummary = Components.Schemas.PlanSummary

private func modeValue(_ key: String) -> String { String(key.split(separator: "|").last ?? "") }
private func previewKey(_ from: String, _ to: String, _ mode: String) -> String { "\(from)|\(to)|\(mode)" }

/// What was asked and what came back; `key` tells whether the inputs changed since.
struct Loaded { let pv: PlanPreview; let key: String; let from: String; let to: String }

private enum Line: Identifiable {
    case day(Int, String, String)
    case training(Int, PCol)
    case group(Int, PGroup, PCell)
    var id: Int { switch self { case .day(let i, _, _), .training(let i, _), .group(let i, _, _): i } }
}

/// The generation preview of the plan; the state lives here so snapshots can set it.
@Observable @MainActor
final class VorschauModel {
    var loaded: Loaded?
    var busy = false
    var error = ""
    var done: PlanSummary?
    var from: String
    var to: String
    var mode: String
    var onlyChanges = false
    var training = ""
    var allow = false
    var pickDate = ""
    var pickTraining = false
    var confirm = false
    let live: Bool

    init(mode: String = "fill", loaded: Loaded? = nil, done: PlanSummary? = nil, error: String = "", from: String? = nil, to: String? = nil, live: Bool = true) {
        let f = from ?? addDays(mondayOf(today()), 7)
        self.mode = mode; self.loaded = loaded; self.done = done; self.error = error; self.from = f; self.to = to ?? seasonEnd(today(), f); self.live = live
    }

    var end: String { to < from ? from : to }
    var key: String { previewKey(from, end, mode) }

    @discardableResult
    func load(_ from: String, _ to: String, _ mode: String) async -> Bool {
        busy = true
        do {
            let pv = try await Api.call { try await Api.client.previewPlan(body: .json(.init(from: from, to: to, mode: .init(rawValue: mode)))).ok.body.json }
            loaded = Loaded(pv: pv, key: previewKey(from, to, mode), from: from, to: to); busy = false; error = ""; done = nil
            return true
        } catch { busy = false; self.error = errText(error); return false }
    }

    /// Returns the API code of a refusal (`preview_stale` is handled by the screen), nil on success.
    func generate(_ allow: Bool) async -> String? {
        guard let l = loaded else { return nil }
        busy = true
        do {
            let r = try await Api.call { try await Api.client.generatePlan(body: .json(.init(value1: .init(from: l.from, to: l.to, mode: .init(rawValue: modeValue(l.key))), value2: .init(token: l.pv.token, allowClashes: allow)))).ok.body.json }
            loaded = nil; busy = false; error = ""; done = r
            return nil
        } catch let e as ApiError { busy = false; error = e.code == "preview_stale" ? "" : errText(e); return e.code }
        catch { busy = false; return "network" }
    }
}

private func lines(_ t: PreviewTable, _ onlyChanges: Bool, _ training: String) -> [Line] {
    var out: [Line] = []
    func add(_ make: (Int) -> Line) { out.append(make(out.count)) }
    for r in t.rows {
        var mine: [(PCol, [(PGroup, PCell)])] = []
        for c in t.columns where training.isEmpty || c.name == training {
            let cells = c.groups.compactMap { g in r.cells[g.key].map { (g, $0) } }.filter { !onlyChanges || [.create, .update, .remove].contains($0.1.action) }
            if !cells.isEmpty { mine.append((c, cells)) }
        }
        if onlyChanges && mine.isEmpty { continue }
        let note = r.labels.joined(separator: ", ")
        add { .day($0, r.date, note.isEmpty ? "" : "– Kein Training · \(note)") }
        for (c, cells) in mine { add { .training($0, c) }; for (g, cell) in cells { add { .group($0, g, cell) } } }
    }
    return out
}

/// Preview of the plan generation as a list per day (board `Admin-Trainingsplan-Vorschau-Android`).
struct AdminVorschauView: View {
    let app: AppModel
    let onPlan: () -> Void
    @State private var model: VorschauModel
    init(app: AppModel, model: VorschauModel = VorschauModel(), onPlan: @escaping () -> Void = {}) { self.app = app; self.onPlan = onPlan; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        let l = m.loaded
        let stale = l != nil && l!.key != m.key
        let table = l.map { buildPreview($0.pv, $0.from, $0.to) }
        let shown = table.map { lines($0, m.onlyChanges, m.training) } ?? []
        let clashes = l?.pv.clashes ?? []
        let s = l?.pv.summary
        List {
            SwiftUI.Section {
                VStack(alignment: .leading, spacing: Tok.space4) {
                    Muted("Nichts wird automatisch erzeugt. Die Vorschau zeigt, was sich ändern würde; erst «Plan generieren» schreibt es.")
                    if m.mode == "rebuild" {
                        Note("Achtung: Bestehende Termine in diesem Zeitraum werden überschrieben oder entfernt, auch wenn die Regeln sie anders vorsehen. Von Hand geänderte Termine bleiben. Prüfe die Vorschau, bevor du generierst.", Tok.amber)
                    }
                    ErrorBox(m.error)
                    if let d = m.done {
                        GCard { VStack(alignment: .leading, spacing: Tok.space1) { Text("Plan erstellt").tok("heading").foregroundStyle(Tok.ink); Muted("\(d.create) neu, \(d.update) überschrieben, \(d.remove) entfernt.") }.padding(Tok.space4) }
                        GButton("Zum Trainingsplan", action: onPlan)
                    }
                    if stale { Muted("Die Vorschau ist veraltet. Aktualisiere sie, bevor du generierst.") }
                }
                .padding(.vertical, Tok.space1).listRowBackground(Color.clear)
                FormDate(label: "Von", value: $m.from).listRowBackground(Tok.surfaceRaised)
                FormDate(label: "Bis", value: Binding(get: { m.end }, set: { m.to = $0 })).listRowBackground(Tok.surfaceRaised)
                Picker("Modus", selection: $m.mode) { Text("Nur fehlende").tag("fill"); Text("An Regeln anpassen").tag("rebuild") }.pickerStyle(.segmented).listRowBackground(Tok.surfaceRaised)
                GButton("Vorschau aktualisieren") { Task { await m.load(m.from, m.end, m.mode) } }.disabled(m.busy).listRowBackground(Color.clear)
            }
            if let l, let s {
                SwiftUI.Section {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        Text("\(formatDate(l.from)) bis \(formatDate(l.to))").tok("heading").foregroundStyle(Tok.ink)
                        FlowLayout(hSpacing: 6, vSpacing: 6) {
                            Pill(text: "+ Neu · \(s.create)", fill: Tok.color("add-soft"))
                            Pill(text: "≠ Überschrieben · \(s.update)", fill: Tok.color("absent-soft"))
                            Pill(text: "= Bleibt · \(s.unchanged)", fill: Tok.surface)
                            Pill(text: "Von Hand · \(s.kept)", fill: Tok.surface)
                            if s.remove > 0 { Pill(text: "− Entfällt · \(s.remove)", fill: Tok.color("absent-soft")) }
                            Pill(text: "– Kein Training · \(l.pv.skipped.count)", fill: Tok.surface)
                        }
                        HStack(spacing: Tok.space2) {
                            GChip(label: m.training.isEmpty ? "Alle Trainings" : m.training, selected: !m.training.isEmpty, dropdown: true) { m.pickTraining = true }
                            GChip(label: "Nur Änderungen", selected: m.onlyChanges) { m.onlyChanges.toggle() }
                        }
                    }
                    .padding(.vertical, Tok.space1).listRowBackground(Color.clear)
                    ForEach(shown) { line in row(line).opacity(stale ? 0.5 : 1) }
                    if shown.isEmpty { Muted(m.onlyChanges ? "Keine Änderungen in dieser Ansicht." : "Keine Termine im Zeitraum.").listRowBackground(Color.clear) }
                    if !clashes.isEmpty {
                        VStack(alignment: .leading, spacing: Tok.space2) {
                            ErrorBox("\(clashes.count) \(clashes.count == 1 ? "Gerätekonflikt" : "Gerätekonflikte").")
                            ForEach(Array(clashes.prefix(5).enumerated()), id: \.offset) { _, c in
                                Muted("\(String(formatDate(c.date).prefix(6))) · \(c.hall.name) · \(c.from)–\(c.to) · \(apparatusName(c.discipline.rawValue) ?? abbr(c.discipline)): \(c.groups.map(\.group).joined(separator: " und ")), die Halle hat nur \(c.capacity)")
                            }
                            if clashes.count > 5 { Muted("… und \(clashes.count - 5) weitere") }
                            Muted("Rotation oder Hallen-Geräte anpassen, oder trotzdem generieren.")
                            FormSwitch(label: "Konflikte in Kauf nehmen", isOn: $m.allow)
                        }
                        .listRowBackground(Color.clear)
                    }
                }
            }
        }
        .listStyle(.plain).scrollContentBackground(.hidden).background(Tok.surface)
        .navigationTitle("Vorschau").lightBar()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                Divider().overlay(Tok.line)
                HStack(spacing: Tok.space4) {
                    Text(s == nil ? "Noch keine Vorschau" : "\(s!.create) neu · \(s!.update) überschrieben" + (s!.remove > 0 ? " · \(s!.remove) entfällt" : "")).tok("label").foregroundStyle(Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
                    GButton(s != nil && !stale ? generateLabel(s!.create + s!.update) : "Plan generieren", primary: true) { m.confirm = true }
                        .disabled(l == nil || stale || m.busy || !(clashes.isEmpty || m.allow)).frame(maxWidth: 220)
                }
                .padding(Tok.space4)
            }
            .background(Tok.surfaceRaised)
        }
        .task { if m.live && m.loaded == nil && m.done == nil { await m.load(m.from, m.end, m.mode) } }
        .sheet(isPresented: Binding(get: { m.pickTraining }, set: { m.pickTraining = $0 })) {
            PickerSheet(title: "Training", options: [Opt(id: "", label: "Alle Trainings")] + (table?.columns ?? []).map { Opt(id: $0.name, label: $0.name, color: $0.color) }, selected: m.training, onPick: { m.training = $0; m.pickTraining = false }, onClose: { m.pickTraining = false })
        }
        .alert("Plan generieren?", isPresented: $m.confirm) {
            Button("Generieren") { generate() }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            if let l, let s { Text("\(formatDate(l.from)) bis \(formatDate(l.to)) · \(s.create) neu, \(s.update) überschrieben" + (s.remove > 0 ? ", \(s.remove) entfernt" : "") + ". Vorher wird automatisch gesichert. Von Hand geänderte Termine bleiben.") }
        }
    }

    private func generate() {
        let m = model
        guard let l = m.loaded else { return }
        Task {
            let code = await m.generate(m.allow)
            if code == nil {
                m.allow = false
                app.show("Plan generiert: " + (m.done.map { "\($0.create) neu, \($0.update) überschrieben" } ?? ""))
            } else if code == "preview_stale" {
                await m.load(l.from, l.to, modeValue(l.key)); m.allow = false
                app.show(errText(ApiError(status: 409, code: "preview_stale")))
            }
        }
    }

    @ViewBuilder private func row(_ line: Line) -> some View {
        switch line {
        case .day(_, let date, let note):
            VStack(alignment: .leading, spacing: 2) {
                Text(formatDay(date)).tok("heading").foregroundStyle(Tok.ink)
                if !note.isEmpty { Muted(note) }
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, Tok.space1).listRowBackground(Tok.surface).accessibilityAddTraits(.isHeader)
        case .training(_, let c):
            HStack(spacing: Tok.space2) { ColorSquare(color: c.color); Text(c.name).tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink); Muted(c.time) }.listRowBackground(Tok.surfaceRaised)
        case .group(_, let g, let cell):
            let a = cell.action
            HStack(spacing: Tok.space2) {
                Text(g.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
                cellText(cell).tok("body").foregroundStyle(Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
                Pill(text: STATUS[a] ?? "", fill: a == .create ? Tok.color("add-soft") : a == .update || a == .remove ? Tok.color("absent-soft") : Tok.surface)
            }
            .frame(minHeight: 44).listRowBackground(Tok.surfaceRaised)
        }
    }

    private func cellText(_ c: PCell) -> Text {
        if c.action == .update, let before = c.before {
            return Text(before.map(abbr).joined(separator: " ")).strikethrough().foregroundStyle(Tok.inkMuted) + Text("  →  ") + Text(c.now.map(abbr).joined(separator: " ")).bold()
        }
        return subCells(c).enumerated().reduce(Text("")) { acc, e in
            var t = acc + Text(e.offset > 0 ? "  " : "")
            if let o = e.element.old { t = t + Text(abbr(o)).strikethrough().foregroundStyle(Tok.inkMuted) }
            if let x = e.element.text { t = t + Text(abbr(x)) }
            return t
        }
    }
}
