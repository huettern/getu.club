import SwiftUI

typealias CoursePerson = Components.Schemas.JsCoursePerson
typealias ExportPreview = Components.Schemas.JsExportPreview
typealias GroupBase = Components.Schemas.GroupBase

private func names(_ groups: [GroupBase], _ ids: [String]) -> String { groups.filter { ids.contains($0.id) }.map(\.name).joined(separator: ", ") }

/// Admin › J+S (board `Admin-JS-Android`): the courses, the season, the NDS import; the state lives here so snapshots can set it.
@Observable @MainActor
final class JsModel {
    var active: [JsCourse]?
    var old: [JsCourse]?
    var groups: [GroupBase] = []
    var season: Season?
    var archived = false
    /// "new" or "import" while that sheet is open.
    var sheet = ""
    let live: Bool

    init(active: [JsCourse]? = nil, old: [JsCourse]? = nil, groups: [GroupBase] = [], season: Season? = nil, archived: Bool = false, sheet: String = "", live: Bool = true) {
        self.active = active; self.old = old; self.groups = groups; self.season = season; self.archived = archived; self.sheet = sheet; self.live = live
    }

    func reload() async {
        guard live else { return }
        active = try? await Api.call { try await Api.client.listJsCourses(query: .init(archived: false)).ok.body.json }
        old = try? await Api.call { try await Api.client.listJsCourses(query: .init(archived: true)).ok.body.json }
        season = try? await Api.call { try await Api.client.getSeason().ok.body.json }
        groups = (try? await Api.call { try await Api.client.listGroups().ok.body.json }) ?? []
    }

    func create(_ f: CourseForm) async throws {
        _ = try await Api.call { try await Api.client.createJsCourse(body: .json(.init(name: f.name, ndsNumber: f.nds.isEmpty ? nil : f.nds, from: f.from, to: f.to, groupIds: f.groupIds))).created }
    }

    /// The NDS number is stated as an explicit null when cleared, which the generated client would leave out.
    func update(_ id: String, _ f: CourseForm) async throws {
        let body: [String: Any] = ["name": f.name, "ndsNumber": f.nds.isEmpty ? NSNull() : f.nds as Any, "from": f.from, "to": f.to, "groupIds": f.groupIds]
        _ = try await Api.patchJSON("js/courses/\(id)", JSONSerialization.data(withJSONObject: body))
    }

    func setArchived(_ id: String, _ a: Bool) async throws { _ = try await Api.call { try await Api.client.updateJsCourse(path: .init(id: id), body: .json(.init(archived: a))).ok } }
}

struct CourseForm { let name: String; let nds: String; let from: String; let to: String; let groupIds: [String] }

struct AdminJsView: View {
    let app: AppModel
    @State private var model: JsModel
    init(app: AppModel, model: JsModel = JsModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        let shown = (m.archived ? m.old : m.active) ?? []
        let reload = { await model.reload() }
        List {
            SwiftUI.Section {
                Picker("Kurse", selection: $m.archived) { Text("Aktiv (\(m.active?.count ?? 0))").tag(false); Text("Archiviert (\(m.old?.count ?? 0))").tag(true) }.pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                ForEach(shown, id: \.id) { c in
                    NavigationLink { AdminJsCourseView(app: app, model: model, id: c.id) } label: {
                        AdminRow(primary: c.name, secondary: [c.ndsNumber, "\(c.groupIds.count) Gruppen", "\(c.people) Personen"].compactMap { $0 }.joined(separator: " · "), third: "\(formatLong(c.from)) – \(formatLong(c.to))", chevron: false, lead: {}, trail: {
                            Text(courseStatus(c.missingNumbers)).tok("label").foregroundStyle(c.missingNumbers > 0 ? Tok.amber : Tok.present)
                        })
                        .padding(.vertical, Tok.space1)
                    }
                    .listRowBackground(Tok.surfaceRaised)
                }
                if shown.isEmpty { Muted(m.archived ? "Keine archivierten Kurse." : "Noch kein Kurs. Lege mit «+ Kurs» den ersten an.").listRowBackground(Color.clear) }
            } header: { Text("Kurse").tok("heading").foregroundStyle(Tok.ink).textCase(nil) }
            SwiftUI.Section {
                SeasonCard(app: app, elsewhere: "Entschädigung", saved: m.season) { m.season = $0 }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                Muted("Ein Kurs bündelt Gruppen für einen Zeitraum, wie in der NDS. «NDS-Import» oben liest J+S-Nummern aus einer NDS-Datei ein.").listRowBackground(Color.clear)
            }
        }
        .adminList()
        .navigationTitle("J+S").lightBar()
        .toolbar {
            ToolbarItem(placement: .secondaryAction) { Button("NDS-Import") { m.sheet = "import" }.foregroundStyle(Tok.petrol) }
            ToolbarItem(placement: .primaryAction) { Button { m.sheet = "new" } label: { Label("Kurs", systemImage: "plus") }.foregroundStyle(Tok.petrol).accessibilityLabel("Kurs hinzufügen") }
        }
        .refreshable { await reload() }
        .task { if m.live && m.active == nil { await reload() } }
        .sheet(isPresented: Binding(get: { m.sheet == "new" }, set: { if !$0 { m.sheet = "" } })) {
            CourseSheet(course: nil, groups: m.groups, season: m.season, onSave: { f in
                try await m.create(f); m.sheet = ""; await app.act(reload: reload) { "Kurs angelegt." }
            }, onClose: { m.sheet = "" })
        }
        .sheet(isPresented: Binding(get: { m.sheet == "import" }, set: { if !$0 { m.sheet = ""; Task { await reload() } } })) {
            NdsImportSheet(onClose: { m.sheet = ""; Task { await reload() } })
        }
    }
}

struct NdsImportSheet: View {
    let onClose: () -> Void
    var body: some View {
        FormSheet(title: "J+S-Nummern aus NDS einlesen", action: "Fertig", onAction: onClose, onClose: onClose) {
            NdsImportView().listRowBackground(Color.clear)
        }
    }
}

struct CourseSheet: View {
    let course: JsCourse?
    let groups: [GroupBase]
    let season: Season?
    let onSave: (CourseForm) async throws -> Void
    let onClose: () -> Void
    @State private var name: String
    @State private var nds: String
    @State private var from: String
    @State private var to: String
    @State private var ids: Set<String>
    @State private var error = ""
    @State private var busy = false

    init(course: JsCourse?, groups: [GroupBase], season: Season?, onSave: @escaping (CourseForm) async throws -> Void, onClose: @escaping () -> Void) {
        self.course = course; self.groups = groups; self.season = season; self.onSave = onSave; self.onClose = onClose
        let d = newCourseDefaults(season?.startMonth ?? 8, season?.startDay ?? 1, today())
        _name = State(initialValue: course?.name ?? ""); _nds = State(initialValue: course?.ndsNumber ?? ""); _from = State(initialValue: course?.from ?? d.0); _to = State(initialValue: course?.to ?? d.1); _ids = State(initialValue: Set(course?.groupIds ?? []))
    }

    var body: some View {
        FormSheet(title: "Kurs", enabled: !busy && !name.trimmingCharacters(in: .whitespaces).isEmpty && from <= to, onAction: submit, onClose: onClose) {
            if !error.isEmpty { SwiftUI.Section { ErrorBox(error) }.listRowBackground(Color.clear) }
            SwiftUI.Section {
                FormField(label: "Name", text: $name)
                FormField(label: "NDS-Kursnummer", text: $nds, kind: .email)
                FormDate(label: "Von", value: $from)
                FormDate(label: "Bis", value: $to)
            }
            SwiftUI.Section {
                ForEach(groups.filter { !$0.archived || ids.contains($0.id) }, id: \.id) { g in
                    FormSwitch(label: g.name, isOn: Binding(get: { ids.contains(g.id) }, set: { if $0 { ids.insert(g.id) } else { ids.remove(g.id) } }))
                }
            } header: { Text("Gruppen") } footer: { FormNote("Eine Gruppe gehört im selben Zeitraum zu höchstens einem Kurs. Wer in diesen Gruppen turnt oder sie leitet, gehört zum Kurs.") }
        }
    }

    private func submit() {
        busy = true; error = ""
        let f = CourseForm(name: name.trimmingCharacters(in: .whitespaces), nds: nds.trimmingCharacters(in: .whitespaces), from: from, to: to, groupIds: groups.filter { ids.contains($0.id) }.map(\.id))
        Task { do { try await onSave(f) } catch let e { error = errText(e); busy = false } }
    }
}

/// One course: its data, the people with inline J+S numbers (board `Kurs: Lücken direkt ergänzen`), archive.
struct AdminJsCourseView: View {
    let app: AppModel
    let model: JsModel
    let id: String
    @State private var course: JsCourse?
    @State private var people: [CoursePerson]
    @State private var error = ""
    @State private var edit = false
    @State private var gaps: Bool?
    @State private var keep: Set<String> = []

    init(app: AppModel, model: JsModel, id: String, course: JsCourse? = nil, people: [CoursePerson] = []) { self.app = app; self.model = model; self.id = id; _course = State(initialValue: course); _people = State(initialValue: people) }

    var body: some View {
        let c = course
        let missing = people.filter { ($0.jsNumber ?? "").isEmpty }.count
        let onlyGaps = gaps ?? (missing > 0)
        let rows = shownPeople(people, onlyGaps, keep, { $0.personId }, { $0.jsNumber })
        List {
            if !error.isEmpty { ErrorBox(error).listRowBackground(Color.clear) }
            if let c {
                SwiftUI.Section {
                    kv("NDS-Kursnummer", c.ndsNumber ?? "–")
                    kv("Zeitraum", "\(formatLong(c.from)) – \(formatLong(c.to))")
                    kv("Gruppen", names(model.groups, c.groupIds).isEmpty ? "–" : names(model.groups, c.groupIds))
                }
                SwiftUI.Section {
                    Muted(peopleHead(people.count, missing)).listRowBackground(Color.clear)
                    Picker("Personen", selection: Binding(get: { onlyGaps }, set: { gaps = $0 })) { Text("Lücken (\(missing))").tag(true); Text("Alle (\(people.count))").tag(false) }.pickerStyle(.segmented).listRowBackground(Color.clear)
                    ForEach(rows, id: \.personId) { p in
                        PersonNumberRow(p: p) { keep.insert($0); Task { await reload() } }
                    }
                    if rows.isEmpty { Muted(!people.isEmpty ? "Alle haben eine J+S-Nummer." : "Noch niemand: Wähle Gruppen für den Kurs.").listRowBackground(Color.clear) }
                } header: { Text("Personen im Kurs").tok("heading").foregroundStyle(Tok.ink).textCase(nil) } footer: {
                    FormNote("Eine Nummer wird gespeichert, sobald du das Feld verlässt. Sie gehört zur Person und gilt überall. Gerade ergänzte Zeilen bleiben bis zum Neuladen sichtbar.")
                }
                SwiftUI.Section {
                    NavigationLink { AdminJsExportView(app: app, id: id, course: c) } label: { Text("NDS-Export").tok("body").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44) }
                }
                SwiftUI.Section {
                    FormButton(title: c.archived ? "Kurs wieder aktivieren" : "Kurs archivieren") {
                        let m = model, a = c.archived
                        Task { await app.act(reload: { await reload(); await m.reload() }) { try await m.setArchived(c.id, !a); return a ? "Kurs wieder aktiv." : "Kurs archiviert." } }
                    }
                } footer: { FormNote("Archivierte Kurse bleiben lesbar und lassen sich weiter exportieren. Ihre Gruppen werden frei für einen neuen Kurs.") }
            }
        }
        .listStyle(.insetGrouped).scrollContentBackground(.hidden).background(Tok.surface)
        .navigationTitle(c?.name ?? "Kurs").lightBar()
        .toolbar { if c != nil { ToolbarItem(placement: .primaryAction) { Button("Bearbeiten") { edit = true }.foregroundStyle(Tok.petrol) } } }
        .task { if model.live && course == nil { await reload() } }
        .sheet(isPresented: $edit) {
            if let c {
                CourseSheet(course: c, groups: model.groups, season: nil, onSave: { f in
                    try await model.update(c.id, f); edit = false; await app.act(reload: { await reload(); await model.reload() }) { "Kurs gespeichert." }
                }, onClose: { edit = false })
            }
        }
    }

    private func kv(_ k: String, _ v: String) -> some View {
        VStack(alignment: .leading, spacing: 2) { Muted(k); Text(v).tok("body").foregroundStyle(Tok.ink) }.padding(.vertical, Tok.space1).accessibilityElement(children: .combine).listRowBackground(Tok.surfaceRaised)
    }

    private func reload() async {
        guard model.live else { return }
        do {
            let all = try await Api.call { try await Api.client.listJsCourses(query: .init(archived: false)).ok.body.json } + (try await Api.call { try await Api.client.listJsCourses(query: .init(archived: true)).ok.body.json })
            course = all.first { $0.id == id }
            people = try await Api.call { try await Api.client.listJsCoursePeople(path: .init(id: id)).ok.body.json }
            model.groups = try await Api.call { try await Api.client.listGroups().ok.body.json }
            error = ""
        } catch let e { error = errText(e) }
    }
}

private struct PersonNumberRow: View {
    let p: CoursePerson
    let saved: (String) -> Void
    @State private var v: String
    @State private var state = ""
    @State private var err = ""
    @FocusState private var focus: Bool

    init(p: CoursePerson, saved: @escaping (String) -> Void) { self.p = p; self.saved = saved; _v = State(initialValue: p.jsNumber ?? "") }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space1) {
            Text(p.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
            Muted(roleInCourse(p.inCourseAs.rawValue) + " · " + p.groups.map(\.name).joined(separator: ", "))
            LabeledContent("J+S-Nummer") {
                TextField("", text: Binding(get: { v }, set: { v = String($0.filter(\.isNumber).prefix(10)) })).multilineTextAlignment(.trailing).keyboardType(.numberPad).focused($focus)
                    .accessibilityLabel("J+S-Nummer \(p.name)")
            }
            .tok("body").foregroundStyle(Tok.ink)
            if !err.isEmpty { Text(err).tok("label").foregroundStyle(Tok.absent) }
            else if state == "saved" { Text("Gespeichert").tok("label").foregroundStyle(Tok.present) }
            else if (p.jsNumber ?? "").isEmpty { Text("Fehlt").tok("label").foregroundStyle(Tok.amber) }
        }
        .padding(.vertical, Tok.space1).listRowBackground(Tok.surfaceRaised)
        .onChange(of: focus) { _, f in if !f { commit() } }
        .onSubmit { commit() }
    }

    private func commit() {
        let n = v.trimmingCharacters(in: .whitespaces)
        guard n != (p.jsNumber ?? "") else { return }
        let bad = numberError(n)
        if !bad.isEmpty { state = "error"; err = bad; return }
        Task {
            do { try await Api.putNullable("js/people/\(p.personId)/number", "jsNumber", n.isEmpty ? nil : n); state = "saved"; err = ""; saved(p.personId) }
            catch let e { state = "error"; err = errText(e) }
        }
    }
}

/// NDS-Export of one course: period, preview with warnings, the file into the share sheet (board `NDS-Export: Vorschau mit Warnungen`).
struct AdminJsExportView: View {
    let app: AppModel
    let id: String
    let course: JsCourse
    @State private var from: String
    @State private var to: String
    @State private var pv: ExportPreview?
    @State private var error = ""
    @State private var busy = false
    @State private var file: SharedFile?

    init(app: AppModel, id: String, course: JsCourse, pv: ExportPreview? = nil) {
        self.app = app; self.id = id; self.course = course; _pv = State(initialValue: pv)
        let b = exportBounds(course.from, course.to, today())
        _from = State(initialValue: b.0); _to = State(initialValue: b.1)
    }

    var body: some View {
        let bad = exportRangeError(course.from, course.to, from, to, today())
        List {
            SwiftUI.Section {
                Text(course.name).tok("heading").foregroundStyle(Tok.ink)
                Muted("Exportiert die Anwesenheit dieses Kurses für die NDS. Der Zeitraum liegt innerhalb des Kurses.")
            }
            .listRowBackground(Color.clear)
            SwiftUI.Section {
                FormDate(label: "Von", value: Binding(get: { from }, set: { from = $0; pv = nil }))
                FormDate(label: "Bis", value: Binding(get: { to }, set: { to = $0; pv = nil }))
            }
            .listRowBackground(Tok.surfaceRaised)
            SwiftUI.Section {
                ErrorBox(bad)
                GButton("Vorschau prüfen") { check() }.disabled(!bad.isEmpty)
                ErrorBox(error)
            }
            .listRowBackground(Color.clear)
            if let p = pv {
                SwiftUI.Section {
                    Text("Vorschau · \(formatLong(p.from)) – \(formatLong(p.to))").tok("heading").foregroundStyle(Tok.ink)
                    Text(countsLine(p.counts.days, p.counts.groups, p.counts.gymnasts, p.counts.leaders)).tok("body").foregroundStyle(Tok.ink)
                    Muted(kindTiles(p.counts.trainings, p.counts.competitions, p.counts.trainingDays, p.counts.camps).map { "\($0.1) \($0.0)" }.joined(separator: " · "))
                    if !p.warnings.isEmpty { Text(p.warnings.count == 1 ? "1 Warnung" : "\(p.warnings.count) Warnungen").tok("heading").foregroundStyle(Tok.amber) }
                    ForEach(Array(p.warnings.enumerated()), id: \.offset) { _, w in
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Warnung · " + jsWarningText(w.kind.rawValue, w.dates, w.groupName, w.people.map(\.name))).tok("body").foregroundStyle(Tok.ink)
                            if let d = warningDate(w.kind.rawValue, w.dates) { GTextButton("In der Anwesenheit öffnen") { app.openAttendance(date: d) } }
                        }
                    }
                    Muted("Herunterladen geht auch mit Warnungen; Personen ohne J+S-Nummer fehlen in der Datei.")
                    HStack(spacing: Tok.space2) {
                        GButton("Tabelle") { download("sheet") }.disabled(busy)
                        GButton("NDS-Datei teilen", primary: true) { download("nds") }.disabled(busy)
                    }
                }
                .listRowBackground(Color.clear)
            }
        }
        .listStyle(.insetGrouped).scrollContentBackground(.hidden).background(Tok.surface)
        .navigationTitle("NDS-Export").lightBar()
        .sheet(item: $file) { ActivityView(items: [$0.url]) }
    }

    private func check() {
        let (id, from, to) = (id, from, to)
        Task {
            do { pv = try await Api.call { try await Api.client.previewJsCourseExport(path: .init(id: id), query: .init(from: from, to: to)).ok.body.json }; error = "" }
            catch let e { pv = nil; error = errText(e) }
        }
    }

    private func download(_ format: String) {
        busy = true
        let (id, from, to) = (id, from, to)
        Task {
            do {
                let (data, _) = try await Api.sendRaw("GET", "js/courses/\(id)/export.csv", query: ["format": format, "from": from, "to": to])
                file = try SharedFile((format == "nds" ? "nds-awk" : "anwesenheit") + "-\(from)-\(to).csv", data); error = ""
            } catch let e { error = errText(e) }
            busy = false
        }
    }
}
