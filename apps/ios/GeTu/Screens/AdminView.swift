import SwiftUI

typealias JsCourse = Components.Schemas.JsCourse
typealias ElementImport = Components.Schemas.ElementImport

/// Where Admin can go; `vorschau` is the preview of the plan, opened from the Kalender.
enum AdminDest: String, Hashable { case trainingsplan, kalender, gruppen, turnerinnen, personen, js, entschaedigung, verein, elemente, vorschau }

/// The sections in three groups; `admin` ones show for admins only (web `GROUPS`).
private struct AdminSec: Identifiable {
    let group: String, dest: AdminDest, label: String, icon: String, admin: Bool
    var feature: Components.Schemas.Feature? = nil, js = false
    var id: AdminDest { dest }
}

private let SECTIONS = [
    AdminSec(group: "Training", dest: .trainingsplan, label: "Trainingsplan", icon: "calendar", admin: false, feature: .trainingsplan),
    AdminSec(group: "Training", dest: .kalender, label: "Kalender", icon: "calendar.badge.clock", admin: false, feature: .trainingsplan),
    AdminSec(group: "Training", dest: .gruppen, label: "Gruppen", icon: "rectangle.3.group", admin: false),
    AdminSec(group: "Personen", dest: .turnerinnen, label: "Turner:innen", icon: "figure.gymnastics", admin: false),
    AdminSec(group: "Personen", dest: .personen, label: "Personen und Logins", icon: "person", admin: true),
    AdminSec(group: "Verein", dest: .js, label: "J+S", icon: "rectangle.3.group", admin: false, feature: .attendance, js: true),
    AdminSec(group: "Verein", dest: .entschaedigung, label: "Entschädigung", icon: "checklist", admin: true, feature: .attendance),
    AdminSec(group: "Verein", dest: .verein, label: "Verein", icon: "gearshape", admin: true),
    AdminSec(group: "Verein", dest: .elemente, label: "Elemente-Verwaltung", icon: "checklist", admin: true, feature: .elements),
]

private func plural(_ n: Int, _ one: String, _ many: String) -> String { n == 1 ? "1 \(one)" : "\(n) \(many)" }

/// The status lines of the overview and where the user is; state lives here so snapshots can set it.
@Observable @MainActor
final class AdminModel {
    var trainings: [Training]?
    var gymnasts: [Gymnast]?
    var people: [Person]?
    var imports: [ElementImport]?
    var courses: [JsCourse]?
    /// The section shown (pushed on a phone, the detail column on an iPad).
    var sel: AdminDest?
    /// «Turner:innen» opened from a group preselects it.
    var turnerGroup: String?
    /// The mode the Vorschau opens with: «rebuild» from the Kalender, «fill» from the Trainingsplan.
    var vorschauMode = "fill"

    /// False in snapshots: the injected state stays.
    let live: Bool

    init(trainings: [Training]? = nil, gymnasts: [Gymnast]? = nil, people: [Person]? = nil, imports: [ElementImport]? = nil, courses: [JsCourse]? = nil, sel: AdminDest? = nil, live: Bool = true) {
        self.live = live; self.trainings = trainings; self.gymnasts = gymnasts; self.people = people; self.imports = imports; self.courses = courses; self.sel = sel
    }

    /// Every status line loads on its own; one that fails just shows no line.
    func load(admin: Bool, elements: Bool, js: Bool) async {
        guard live else { return }
        async let t = try? Api.call { try await Api.client.listTrainings().ok.body.json }
        async let g = try? Api.call { try await Api.client.listGymnasts().ok.body.json }
        async let c = js ? try? Api.call { try await Api.client.listJsCourses(query: .init(archived: false)).ok.body.json } : nil
        // A switched-off feature answers 403 feature_off, which the shell would show as a full-page notice.
        async let p = admin ? try? Api.call { try await Api.client.listPeople().ok.body.json } : nil
        async let i = admin && elements ? try? Api.call { try await Api.client.listElementImports().ok.body.json } : nil
        trainings = await t; gymnasts = await g; courses = await c; people = await p; imports = await i
    }

    func line(_ dest: AdminDest) -> String {
        let active = (trainings ?? []).filter { !$0.archived }
        let groups = active.reduce(0) { $0 + $1.groups.filter { !$0.value1.archived }.count }
        switch dest {
        case .trainingsplan: return "Trainings, Zeiten, Hallen · Plan generieren"
        case .kalender: return "Ferien, Feiertage, Hallensperrungen"
        case .turnerinnen: guard let gymnasts, trainings != nil else { return "" }; return "\(gymnasts.count) aktiv · \(plural(groups, "Gruppe", "Gruppen"))"
        case .gruppen: return trainings == nil ? "" : "\(plural(groups, "Gruppe", "Gruppen")) in \(plural(active.count, "Training", "Trainings"))"
        case .personen:
            guard let p = people else { return "" }
            let invited = p.filter { $0.loginState == .invited }.count, locked = p.filter { $0.loginState == .locked }.count
            return [plural(p.count, "Person", "Personen"), invited > 0 ? "\(invited) eingeladen" : nil, locked > 0 ? "\(locked) gesperrt" : nil].compactMap { $0 }.joined(separator: " · ")
        case .js: return courses.map { c in "\(plural(c.count, "Kurs", "Kurse")) · \(c.reduce(0) { $0 + $1.missingNumbers }) Nummern offen" } ?? ""
        case .elemente:
            guard let i = imports else { return "" }
            guard let last = i.map(\.createdAt).max() else { return "Noch kein Katalog importiert" }
            var z = Calendar(identifier: .gregorian); z.timeZone = TimeZone(identifier: "Europe/Zurich")!
            let c = z.dateComponents([.year, .month, .day], from: last)
            return "Katalog Stand " + formatDate(String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!))
        case .entschaedigung: return "Ansätze, Abrechnung nach Saison, CSV"
        case .verein: return "Zugriff, Verein, Protokoll"
        case .vorschau: return ""
        }
    }
}

/// Mehr › Admin: the sections as a list, each with a status line; on an iPad the list and the section side by side.
struct AdminView: View {
    let app: AppModel
    @State private var model: AdminModel
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dismiss) private var dismiss
    init(app: AppModel, model: AdminModel = AdminModel()) { self.app = app; _model = State(initialValue: model) }

    private var roles: [Components.Schemas.Role] { app.me?.roles ?? [] }
    private var admin: Bool { roles.contains(.club_admin) }
    private var js: Bool { roles.contains(.js_coach) }

    var body: some View {
        @Bindable var m = model
        let task = { await m.load(admin: admin, elements: app.on(.elements), js: js && app.on(.attendance)) }
        if sizeClass == .regular {
            NavigationSplitView {
                AdminOverview(app: app, m: m, regular: true).toolbar { ToolbarItem(placement: .topBarLeading) { Button { dismiss() } label: { Label("Mehr", systemImage: "chevron.backward") }.foregroundStyle(Tok.petrol) } }
            } detail: {
                NavigationStack {
                    if let s = m.sel { AdminSectionView(app: app, model: m, dest: s).id(s) }
                    else { Muted("Wähle einen Bereich.").frame(maxWidth: .infinity, maxHeight: .infinity).background(Tok.surface) }
                }
            }
            .toolbar(.hidden, for: .navigationBar) // the pushed «Mehr» bar would double the split view's own
            .task { await task() }
        } else {
            AdminOverview(app: app, m: m, regular: false)
                .navigationDestination(item: $m.sel) { AdminSectionView(app: app, model: m, dest: $0) }
                .task { await task() }
        }
    }
}

/// The list of sections with their status lines (a phone pushes the section, on an iPad it fills the detail column).
struct AdminOverview: View {
    let app: AppModel
    let m: AdminModel
    var regular = false

    private var roles: [Components.Schemas.Role] { app.me?.roles ?? [] }
    private var admin: Bool { roles.contains(.club_admin) }
    private var manager: Bool { admin || roles.contains(.head_coach) }
    private var js: Bool { roles.contains(.js_coach) } // a J+S-Coach without an admin role sees the J+S section only

    var body: some View {
        let features = app.features
        let visible = SECTIONS.filter { (js && $0.js || !$0.js && manager && (admin || !$0.admin)) && ($0.feature == nil || isOn(features, $0.feature!)) }
        let groups = visible.reduce(into: [(String, [AdminSec])]()) { r, s in if let i = r.firstIndex(where: { $0.0 == s.group }) { r[i].1.append(s) } else { r.append((s.group, [s])) } }
        return List {
            Text(admin ? "Jeder Bereich öffnet sich als eigene Seite." : "Für die Hauptleitung, Admin und J+S-Coaches. Jeder Bereich öffnet sich als eigene Seite.")
                .tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted).listRowBackground(Color.clear)
            ForEach(groups, id: \.0) { g, sections in
                SwiftUI.Section {
                    ForEach(sections) { s in
                        Button { m.sel = s.dest } label: {
                            AdminRow(s.label, m.line(s.dest)) { Image(systemName: s.icon).font(.body).foregroundStyle(Tok.ink).accessibilityHidden(true) }
                        }
                        .buttonStyle(.plain).accessibilityIdentifier("admin.\(s.dest.rawValue)")
                        .listRowBackground(regular && m.sel == s.dest ? Tok.petrolSoft : Tok.surfaceRaised)
                    }
                } header: { Text(g).tok("heading").foregroundStyle(Tok.ink).textCase(nil) }
            }
            if manager && !admin { Text("Personen und Logins, Elemente und System sehen nur Admins.").tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted).listRowBackground(Color.clear) }
        }
        .adminList()
        .navigationTitle("Admin").lightBar()
    }
}

/// The screen of one section.
struct AdminSectionView: View {
    let app: AppModel
    let model: AdminModel
    let dest: AdminDest

    var body: some View {
        switch dest {
        case .trainingsplan: AdminPlanView(app: app, onPreview: { open(.vorschau) })
        case .vorschau: AdminVorschauView(app: app, model: VorschauModel(mode: model.vorschauMode), onPlan: { open(.trainingsplan) })
        case .kalender: AdminKalenderView(app: app, onOpen: open)
        case .gruppen: AdminGruppenView(app: app, onOpen: open)
        case .turnerinnen: AdminTurnerView(app: app, group: model.turnerGroup, onOpen: open)
        case .personen: AdminPersonenView(app: app)
        case .js: AdminJsView(app: app)
        case .entschaedigung: AdminPayView(app: app)
        case .verein: AdminSystemView(app: app)
        case .elemente: AdminElementeView(app: app)
        }
    }

    /// Cross links of the sections: a group opens its Turner:innen, a Turner:in its Person, the Kalender (changes the plan: «An Regeln anpassen») and the Trainingsplan («Nur fehlende») the Vorschau.
    private func open(_ d: AdminDest, _ group: String? = nil) {
        if d == .vorschau { model.vorschauMode = model.sel == .kalender ? "rebuild" : "fill" }
        model.turnerGroup = group; model.sel = d
    }
}
