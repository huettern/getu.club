import SwiftUI

typealias PatchTraining = Operations.patchTraining.Input.Body.jsonPayload
typealias PatchTime = Operations.patchTrainingTime.Input.Body.jsonPayload
typealias PatchHall = Operations.patchHall.Input.Body.jsonPayload
typealias Hall = Components.Schemas.Hall

private let CODES: [DisciplineCode] = [.Ba, .Re, .Bo, .SSB, .SR, .Sp]
private let COLORS: [(TrainingColor, String)] = [(.petrol, "Petrol"), (.slate, "Schiefer"), (.plum, "Pflaume")]
private let WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
private func weekdayName(_ n: Int) -> String { WEEKDAYS[n - 1] }
private func discName(_ c: DisciplineCode) -> String { apparatusName(c.rawValue) ?? abbr(c) }
private extension Components.Schemas.HallResources {
    func of(_ c: DisciplineCode) -> Int {
        let n: Int? = switch c { case .Ba: Ba; case .Re: Re; case .Bo: Bo; case .SSB: SSB; case .SR: SR; case .Sp: Sp }
        return n ?? 0
    }
}
private func hallLine(_ h: Hall) -> String { CODES.map { "\(abbr($0)) \(h.resources.value1.of($0))" }.joined(separator: " · ") }
private func sortedTimes(_ t: Training) -> [Components.Schemas.TrainingTime] { t.times.sorted { ($0.weekday, $0.startTime) < ($1.weekday, $1.startTime) } }
private func trim(_ s: String) -> String { s.trimmingCharacters(in: .whitespaces) }

/// Trainings, Zeiten, Hallen and Gruppen of the rules; the state lives here so snapshots can set it.
@Observable @MainActor
final class PlanAdminModel {
    var trainings: [Training]?
    var halls: [Hall]?
    var coaches: [Person] = []
    var error = false
    /// Training id of the open dialog, group id, time id or "new", hall id of the open sheets.
    var open: String?
    var group: String?
    var time: String?
    var hall: String?
    let live: Bool

    init(trainings: [Training]? = nil, halls: [Hall]? = nil, coaches: [Person] = [], error: Bool = false, open: String? = nil, group: String? = nil, time: String? = nil, hall: String? = nil, live: Bool = true) {
        self.trainings = trainings; self.halls = halls; self.coaches = coaches; self.error = error; self.open = open; self.group = group; self.time = time; self.hall = hall; self.live = live
    }

    func reload() async {
        guard live else { return }
        do {
            trainings = try await Api.call { try await Api.client.listTrainings().ok.body.json }
            halls = try await Api.call { try await Api.client.listHalls().ok.body.json }
            error = false
        } catch { self.error = true }
    }

    func loadCoaches() async {
        guard live else { return }
        if let p = try? await Api.call({ try await Api.client.listPeople().ok.body.json }) { coaches = p.filter { $0.roles.contains(.coach) } }
    }

    func createTraining() async throws -> Training { try await Api.call { try await Api.client.createTraining(body: .json(.init(name: "Neues Training"))).created.body.json } }
    func patchTraining(_ id: String, _ b: PatchTraining) async throws { _ = try await Api.call { try await Api.client.patchTraining(path: .init(id: id), body: .json(b)).ok } }
    func createTime(_ t: String, weekday: Int, start: String, end: String, hall: String) async throws {
        _ = try await Api.call { try await Api.client.createTrainingTime(path: .init(id: t), body: .json(.init(weekday: weekday, startTime: start, endTime: end, hallId: hall))).created }
    }
    func patchTime(_ id: String, _ b: PatchTime) async throws { _ = try await Api.call { try await Api.client.patchTrainingTime(path: .init(id: id), body: .json(b)).ok } }
    func deleteTime(_ id: String) async throws { _ = try await Api.call { try await Api.client.deleteTrainingTime(path: .init(id: id)).noContent } }
    func createGroup(_ t: String, _ n: Int) async throws -> Components.Schemas.Group { try await Api.call { try await Api.client.createGroup(path: .init(id: t), body: .json(.init(name: "Gruppe \(n)", level: "", coachesNeeded: 1))).created.body.json } }
    func patchGroup(_ id: String, _ b: GroupPatch) async throws { _ = try await Api.call { try await Api.client.patchGroup(path: .init(id: id), body: .json(b)).ok } }
    func setCoaches(_ id: String, _ c: [(timeId: String, personId: String)]) async throws {
        _ = try await Api.call { try await Api.client.setRegularCoaches(path: .init(id: id), body: .json(c.map { .init(timeId: $0.timeId, personId: $0.personId) })).ok }
    }
    func createHall() async throws -> Hall { try await Api.call { try await Api.client.createHall(body: .json(.init(name: "Neue Halle"))).created.body.json } }
    func patchHall(_ id: String, _ b: PatchHall) async throws { _ = try await Api.call { try await Api.client.patchHall(path: .init(id: id), body: .json(b)).ok } }
}

/// Admin › Trainingsplan: trainings and halls as lists, the entry to «Plan generieren» (board `Admin-Trainingsplan-Android`).
struct AdminPlanView: View {
    let app: AppModel
    let onPreview: () -> Void
    @State private var model: PlanAdminModel
    init(app: AppModel, model: PlanAdminModel = PlanAdminModel(), onPreview: @escaping () -> Void = {}) { self.app = app; self.onPreview = onPreview; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        let trainings = (m.trainings ?? []).filter { !$0.archived }
        let halls = (m.halls ?? []).filter { !$0.archived }
        let reload = { await model.reload() }
        List {
            if m.error { ErrorBox("Die Regeln konnten nicht geladen werden.").listRowBackground(Color.clear) }
            Muted("Trainings, Zeiten, Hallen und Gruppen. Training antippen, um die Regeln zu bearbeiten.").listRowBackground(Color.clear)
            SwiftUI.Section {
                ForEach(trainings, id: \.id) { t in
                    Button { m.open = t.id } label: { AdminRow(t.name, trainingSummary(t)) { ColorSquare(color: t.color) }.padding(.vertical, Tok.space1) }
                        .buttonStyle(.plain).listRowBackground(Tok.surfaceRaised)
                }
            } header: { Text("Trainings").tok("heading").foregroundStyle(Tok.ink).textCase(nil) }
            SwiftUI.Section {
                ForEach(halls, id: \.id) { h in
                    Button { m.hall = h.id } label: { AdminRow(h.name, hallLine(h)) {}.padding(.vertical, Tok.space1) }
                        .buttonStyle(.plain).listRowBackground(Tok.surfaceRaised)
                }
                Button("Halle hinzufügen") { Task { await app.act(reload: reload) { m.hall = try await m.createHall().id; return "" } } }
                    .tok("body").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44).listRowBackground(Tok.surfaceRaised)
            } header: { Text("Hallen").tok("heading").foregroundStyle(Tok.ink).textCase(nil) } footer: {
                FormNote("Eine Halle stellt Geräte bereit. Der Plan prüft, dass nie mehr Gruppen gleichzeitig an einem Gerät sind, als die Halle davon hat.")
            }
            SwiftUI.Section {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Muted("Nichts wird automatisch erzeugt. Die Vorschau zeigt, was sich ändern würde; erst «Plan generieren» schreibt es.")
                    GButton("Vorschau erstellen", primary: true, action: onPreview)
                    Muted(LEGEND)
                }
                .padding(.vertical, Tok.space1).listRowBackground(Tok.surfaceRaised)
            } header: { Text("Plan generieren").tok("heading").foregroundStyle(Tok.ink).textCase(nil) }
        }
        .adminList()
        .navigationTitle("Trainingsplan").lightBar()
        .toolbar { ToolbarItem(placement: .primaryAction) { Button { Task { await app.act(reload: reload) { m.open = try await m.createTraining().id; return "" } } } label: { Label("Training", systemImage: "plus") }.foregroundStyle(Tok.petrol).accessibilityLabel("Training hinzufügen") } }
        .refreshable { await reload() }
        .task { if m.live && m.trainings == nil && !m.error { await reload() }; await m.loadCoaches() }
        .sheet(isPresented: Binding(get: { m.open != nil && trainings.contains { $0.id == m.open } }, set: { if !$0 { m.open = nil } })) {
            if let id = m.open { TrainingDialog(app: app, model: model, id: id).id(id) }
        }
        .sheet(isPresented: Binding(get: { m.hall != nil && halls.contains { $0.id == m.hall } }, set: { if !$0 { m.hall = nil } })) {
            if let h = halls.first(where: { $0.id == m.hall }) { HallSheet(app: app, model: model, h: h).id(h.id) }
        }
    }
}

struct TrainingDialog: View {
    let app: AppModel
    let model: PlanAdminModel
    let id: String
    @State private var name: String
    @State private var color: TrainingColor
    @State private var confirm = false

    init(app: AppModel, model: PlanAdminModel, id: String) {
        self.app = app; self.model = model; self.id = id
        let t = model.trainings?.first { $0.id == id }
        _name = State(initialValue: t?.name ?? ""); _color = State(initialValue: t?.color ?? .petrol)
    }

    var body: some View {
        @Bindable var m = model
        if let t = m.trainings?.first(where: { $0.id == id }) {
            let times = sortedTimes(t)
            let groups = t.groups.filter { !$0.value1.archived }
            let reload = { await model.reload() }
            FormSheet(title: t.name, enabled: !trim(name).isEmpty, onAction: {
                m.open = nil
                Task { await app.act(reload: reload) { try await m.patchTraining(t.id, PatchTraining(name: trim(name) != t.name ? trim(name) : nil, archived: nil, color: color != t.color ? color : nil)); return "Gespeichert." } }
            }, onClose: { m.open = nil }) {
                SwiftUI.Section {
                    FormField(label: "Name des Trainings", text: $name)
                    Picker("Farbe", selection: $color) { ForEach(COLORS, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented)
                } header: { Text("Farbe") }
                SwiftUI.Section {
                    ForEach(times, id: \.id) { x in
                        Button { m.time = x.id } label: { AdminRow("\(weekdayName(x.weekday)) \(x.startTime)–\(x.endTime)", x.hall.name) {}.padding(.vertical, Tok.space1) }.buttonStyle(.plain)
                    }
                    FormButton(title: "Trainingszeit hinzufügen") { m.time = "new" }
                } header: { Text("Trainingszeiten") }
                SwiftUI.Section {
                    ForEach(groups, id: \.value1.id) { g in
                        let coaches = times.map { x in "\(weekdayShort(x.weekday)): " + (g.value2.regularCoaches.filter { $0.timeId == x.id }.map(\.person.name).joined(separator: ", ").nonEmpty ?? "–") }.joined(separator: " · ")
                        Button { m.group = g.value1.id } label: {
                            AdminRow(groupLabel(g.value1.name, g.value1.level), "Rotation \(g.value1.rotation.map(abbr).joined(separator: " ").nonEmpty ?? "–") · \(g.value1.perSession) pro Training", third: times.isEmpty ? "" : "Stammleitung \(coaches)") {}.padding(.vertical, Tok.space1)
                        }
                        .buttonStyle(.plain)
                    }
                    FormButton(title: "Gruppe hinzufügen") { Task { await app.act(reload: reload) { m.group = try await m.createGroup(t.id, groups.count + 1).value1.id; return "" } } }
                } header: { Text("Gruppen") } footer: { FormNote("Kommt eine dritte Trainingszeit dazu, erhält jede Gruppe eine dritte Stammleitung.") }
                SwiftUI.Section { FormButton(title: "Training archivieren", danger: true) { confirm = true } }
            }
            .sheet(isPresented: Binding(get: { m.time != nil && (m.time == "new" || times.contains { $0.id == m.time }) }, set: { if !$0 { m.time = nil } })) {
                TimeSheet(app: app, model: model, t: t, x: times.first { $0.id == m.time }).id(m.time)
            }
            .sheet(isPresented: Binding(get: { groups.contains { $0.value1.id == m.group } }, set: { if !$0 { m.group = nil } })) {
                if let g = groups.first(where: { $0.value1.id == m.group }) { GroupSheet(app: app, model: model, t: t, g: g).id(g.value1.id) }
            }
            .alert("Training «\(t.name)» archivieren?", isPresented: $confirm) {
                Button("Archivieren", role: .destructive) { m.open = nil; Task { await app.act(reload: reload) { try await m.patchTraining(t.id, PatchTraining(archived: true)); return "Archiviert." } } }
                Button("Abbrechen", role: .cancel) {}
            } message: { Text("Das Training erscheint nicht mehr im Plan. Bestehende Termine bleiben.") }
        }
    }
}

private extension String { var nonEmpty: String? { isEmpty ? nil : self } }

struct TimeSheet: View {
    let app: AppModel
    let model: PlanAdminModel
    let t: Training
    let x: Components.Schemas.TrainingTime?
    @State private var weekday: Int
    @State private var start: String
    @State private var end: String
    @State private var hallId: String
    @State private var pick = ""
    @State private var confirm = false
    @State private var saving = Saving()

    init(app: AppModel, model: PlanAdminModel, t: Training, x: Components.Schemas.TrainingTime?) {
        self.app = app; self.model = model; self.t = t; self.x = x
        _weekday = State(initialValue: x?.weekday ?? 1); _start = State(initialValue: x?.startTime ?? "18:00"); _end = State(initialValue: x?.endTime ?? "20:00")
        _hallId = State(initialValue: x?.hall.id ?? model.halls?.first { !$0.archived }?.id ?? "")
    }

    var body: some View {
        let halls = (model.halls ?? []).filter { !$0.archived }
        let hallOpts = halls.map { Opt(id: $0.id, label: $0.name) }.contains { $0.id == hallId } ? halls.map { Opt(id: $0.id, label: $0.name) } : halls.map { Opt(id: $0.id, label: $0.name) } + [Opt(id: hallId, label: x?.hall.name ?? "")]
        FormSheet(title: x == nil ? "Trainingszeit hinzufügen" : "Trainingszeit", action: x == nil ? "Hinzufügen" : "Speichern", enabled: !saving.busy && !hallId.isEmpty, onAction: submit, onClose: { model.time = nil }) {
            if !saving.error.isEmpty { SwiftUI.Section { ErrorBox(saving.error) }.listRowBackground(Color.clear) }
            SwiftUI.Section {
                FormPick(label: "Tag", value: weekdayName(weekday)) { pick = "day" }
                FormTime(label: "Von", value: $start)
                FormTime(label: "Bis", value: $end)
                FormPick(label: "Halle", value: hallOpts.first { $0.id == hallId }?.label ?? "Halle wählen …") { pick = "hall" }
            }
            if x != nil { SwiftUI.Section { FormButton(title: "Trainingszeit entfernen", danger: true) { confirm = true } } }
        }
        .sheet(isPresented: Binding(get: { !pick.isEmpty }, set: { if !$0 { pick = "" } })) {
            if pick == "day" { PickerSheet(title: "Tag", options: WEEKDAYS.enumerated().map { Opt(id: "\($0.offset + 1)", label: $0.element) }, selected: "\(weekday)", onPick: { weekday = Int($0)!; pick = "" }, onClose: { pick = "" }) }
            else { PickerSheet(title: "Halle", options: hallOpts, selected: hallId, onPick: { hallId = $0; pick = "" }, onClose: { pick = "" }) }
        }
        .alert("Trainingszeit entfernen?", isPresented: $confirm) {
            Button("Entfernen", role: .destructive) { remove() }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text(x.map { "\(weekdayName($0.weekday)) \($0.startTime)–\($0.endTime) entfällt für alle Gruppen dieses Trainings." } ?? "") }
    }

    private func finish(_ text: String) { model.time = nil; let m = model; Task { await app.act(reload: { await m.reload() }) { text } } }

    private func submit() {
        let (m, t, x, weekday, start, end, hallId) = (model, t, x, weekday, start, end, hallId)
        saving.run({
            if let x { try await m.patchTime(x.id, PatchTime(weekday: weekday != x.weekday ? weekday : nil, startTime: start != x.startTime ? start : nil, endTime: end != x.endTime ? end : nil, hallId: hallId != x.hall.id ? hallId : nil)) }
            else { try await m.createTime(t.id, weekday: weekday, start: start, end: end, hall: hallId) }
        }, done: { finish(x == nil ? "Trainingszeit hinzugefügt." : "Gespeichert.") })
    }

    private func remove() {
        guard let x else { return }
        let m = model
        saving.run({ try await m.deleteTime(x.id) }, done: { finish("Entfernt.") })
    }
}

private struct Chosen: Hashable { let timeId: String; let personId: String }

struct GroupSheet: View {
    let app: AppModel
    let model: PlanAdminModel
    let t: Training
    let g: Components.Schemas.Group
    @State private var name: String
    @State private var level: String
    @State private var needed: Int
    @State private var per: Int
    @State private var rot: [DisciplineCode]
    @State private var chosen: Set<Chosen>
    @State private var pickTime: String?
    @State private var confirm = false
    @State private var saving = Saving()

    init(app: AppModel, model: PlanAdminModel, t: Training, g: Components.Schemas.Group) {
        self.app = app; self.model = model; self.t = t; self.g = g
        let b = g.value1
        _name = State(initialValue: b.name); _level = State(initialValue: b.level); _needed = State(initialValue: b.coachesNeeded); _per = State(initialValue: b.perSession); _rot = State(initialValue: b.rotation)
        _chosen = State(initialValue: Set(g.value2.regularCoaches.map { Chosen(timeId: $0.timeId, personId: $0.person.id) }))
    }

    var body: some View {
        let b = g.value1
        let times = sortedTimes(t)
        let before = Set(g.value2.regularCoaches.map { Chosen(timeId: $0.timeId, personId: $0.person.id) })
        var byId = Dictionary(model.coaches.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        for r in g.value2.regularCoaches { byId[r.person.id] = r.person.name }
        let free = CODES.filter { !rot.contains($0) }
        return FormSheet(title: "Gruppe", action: "Übernehmen", enabled: !saving.busy && !trim(name).isEmpty, onAction: { submit(b, before) }, onClose: { model.group = nil }) {
            if !saving.error.isEmpty { SwiftUI.Section { ErrorBox(saving.error) }.listRowBackground(Color.clear) }
            SwiftUI.Section {
                FormField(label: "Gruppe", text: $name)
                FormField(label: "Stufe", text: $level)
                FormStepper(label: "Leitungen benötigt", value: $needed, range: 0...10)
            }
            SwiftUI.Section {
                ForEach(rot, id: \.self) { c in
                    HStack(spacing: Tok.space2) {
                        Text(abbr(c)).tok("body").fontWeight(.bold).frame(width: 40, alignment: .leading)
                        Text(discName(c)).tok("body")
                        Spacer(minLength: 0)
                        Button { move(c, -1) } label: { Image(systemName: "chevron.up").frame(width: 36, height: 44) }.buttonStyle(.borderless).disabled(rot.first == c).accessibilityLabel("\(abbr(c)) nach oben")
                        Button { move(c, 1) } label: { Image(systemName: "chevron.down").frame(width: 36, height: 44) }.buttonStyle(.borderless).disabled(rot.last == c).accessibilityLabel("\(abbr(c)) nach unten")
                        Button { rot.removeAll { $0 == c }; per = min(per, rot.count) } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Tok.inkMuted).frame(width: 44, height: 44) }
                            .buttonStyle(.borderless).accessibilityLabel("\(abbr(c)) entfernen")
                    }
                    .foregroundStyle(Tok.ink).frame(minHeight: 44)
                    .accessibilityAction(named: "Nach oben") { move(c, -1) }.accessibilityAction(named: "Nach unten") { move(c, 1) }
                }
                if !free.isEmpty {
                    Menu {
                        ForEach(free, id: \.self) { c in Button("\(abbr(c)) · \(discName(c))") { rot.append(c) } }
                    } label: { Text("Gerät hinzufügen").tok("body").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(maxWidth: .infinity, minHeight: 44) }
                }
            } header: { Text("Geräte-Rotation") }
            SwiftUI.Section {
                FormStepper(label: "Geräte pro Training", value: Binding(get: { min(per, rot.count) }, set: { per = $0 }), range: 0...rot.count)
                ForEach(times, id: \.id) { x in
                    let names = chosen.filter { $0.timeId == x.id }.map { byId[$0.personId] ?? "?" }.sorted()
                    FormPick(label: "Stammleitung \(weekdayName(x.weekday))", value: names.isEmpty ? "–" : names.joined(separator: ", ")) { pickTime = x.id }
                }
            }
            SwiftUI.Section {
                FormButton(title: "Gruppe entfernen", danger: true, enabled: b.gymnastCount == 0) { confirm = true }
            } footer: { if b.gymnastCount > 0 { FormNote("Eine Gruppe lässt sich erst entfernen, wenn niemand mehr zugeteilt ist.") } }
        }
        .sheet(isPresented: Binding(get: { pickTime != nil }, set: { if !$0 { pickTime = nil } })) {
            if let x = times.first(where: { $0.id == pickTime }) {
                PeopleSheet(title: "Stammleitung \(weekdayName(x.weekday))", people: model.coaches.map { ($0.id, $0.name) }, selected: Set(chosen.filter { $0.timeId == x.id }.map(\.personId)), onDone: { ids in
                    chosen = chosen.filter { $0.timeId != x.id }.union(ids.map { Chosen(timeId: x.id, personId: $0) }); pickTime = nil
                }, onClose: { pickTime = nil })
            }
        }
        .alert("Gruppe \(groupLabel(b.name, b.level)) entfernen?", isPresented: $confirm) {
            Button("Entfernen", role: .destructive) { remove() }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("Niemand ist mehr zugeteilt. Vergangene Termine und Anwesenheiten bleiben im Verlauf erhalten.") }
    }

    private func move(_ c: DisciplineCode, _ d: Int) {
        guard let i = rot.firstIndex(of: c), rot.indices.contains(i + d) else { return }
        rot.move(fromOffsets: IndexSet(integer: i), toOffset: d > 0 ? i + 2 : i - 1)
    }

    private func finish(_ text: String) { model.group = nil; let m = model; Task { await app.act(reload: { await m.reload() }) { text } } }

    private func submit(_ b: Components.Schemas.GroupBase, _ before: Set<Chosen>) {
        let (m, g, name, level, needed, rot, chosen) = (model, g, trim(name), trim(level), needed, rot, chosen)
        let per = min(per, rot.count)
        saving.run({
            try await m.patchGroup(g.value1.id, GroupPatch(name: name != b.name ? name : nil, level: level != b.level ? level : nil, coachesNeeded: needed != b.coachesNeeded ? needed : nil, rotation: rot != b.rotation ? rot : nil, perSession: per != b.perSession ? per : nil))
            if chosen != before { try await m.setCoaches(g.value1.id, chosen.map { ($0.timeId, $0.personId) }) }
        }, done: { finish("Gespeichert.") })
    }

    private func remove() {
        let (m, g) = (model, g)
        saving.run({ try await m.patchGroup(g.value1.id, GroupPatch(archived: true)) }, done: { finish("Gruppe entfernt.") })
    }
}

struct HallSheet: View {
    let app: AppModel
    let model: PlanAdminModel
    let h: Hall
    @State private var name: String
    @State private var res: [Int]
    @State private var saving = Saving()

    init(app: AppModel, model: PlanAdminModel, h: Hall) { self.app = app; self.model = model; self.h = h; _name = State(initialValue: h.name); _res = State(initialValue: CODES.map { h.resources.value1.of($0) }) }

    var body: some View {
        FormSheet(title: "Halle bearbeiten", enabled: !saving.busy && !trim(name).isEmpty, onAction: submit, onClose: { model.hall = nil }) {
            if !saving.error.isEmpty { SwiftUI.Section { ErrorBox(saving.error) }.listRowBackground(Color.clear) }
            SwiftUI.Section { FormField(label: "Halle", text: $name) }
            SwiftUI.Section {
                ForEach(Array(CODES.enumerated()), id: \.offset) { i, c in FormStepper(label: "\(abbr(c)) · \(discName(c))", value: $res[i], range: 0...20) }
            } header: { Text("Geräte, die die Halle bereitstellt") }
        }
    }

    private func submit() {
        let (m, h, name, r) = (model, h, trim(name), res)
        saving.run({
            try await m.patchHall(h.id, PatchHall(name: name != h.name ? name : nil, resources: .init(Ba: r[0], Re: r[1], Bo: r[2], SSB: r[3], SR: r[4], Sp: r[5])))
        }, done: { model.hall = nil; let m = model; Task { await app.act(reload: { await m.reload() }) { "Gespeichert." } } })
    }
}
