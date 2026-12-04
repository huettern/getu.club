import SwiftUI
import XCTest
@testable import GeTu

private func J<T: Decodable>(_ s: String) -> T { try! JSONDecoder.api.decode(T.self, from: Data(s.utf8)) }

/// The second half of Admin (Trainingsplan, Vorschau, Elemente, Verein, J+S, Entschädigung, NDS import) and Meine «Statistik und Verlauf» with injected sample data (invented first names, «TV Musterdorf»), the clock pinned to Thursday 2026-11-26.
@MainActor
final class Admin2SnapshotTests: XCTestCase {
    override func setUp() { fixedNow = ISO8601DateFormatter().date(from: "2026-11-26T15:30:00Z") }
    override func tearDown() { fixedNow = nil }

    private func app(logo: Bool = false) -> AppModel {
        let me = Schemas.Me(id: u(99), name: "Lea Muster", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: [.coach, .head_coach, .club_admin, .js_coach], section: .Tu, platformAdmin: false)
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: logo, features: Schemas.Feature.allCases, status: .active)
        return AppModel(ready: true, me: me, club: club)
    }
    private func nav<V: View>(_ v: V) -> some View { NavigationStack { v } }

    // MARK: Data

    private var halls: [Hall] { J(#"[{"id":"\#(u(500))","name":"Turnhalle Dorf","resources":{"Ba":2,"Re":2,"Bo":1,"SSB":0,"SR":0,"Sp":1},"archived":false},{"id":"\#(u(501))","name":"Mehrzweckhalle","resources":{"Ba":0,"Re":0,"Bo":1,"SSB":0,"SR":0,"Sp":0},"archived":false}]"#) }
    private func time(_ t: Int, _ weekday: Int, _ start: String, _ end: String) -> Schemas.TrainingTime {
        .init(id: u(400 + t * 10 + weekday), trainingId: u(t), weekday: weekday, startTime: start, endTime: end, hall: .init(id: u(500), name: "Turnhalle Dorf"))
    }
    private func grp(_ id: Int, _ t: Int, _ name: String, _ level: String, _ n: Int, rot: [DisciplineCode], per: Int, coaches: [(Int, Schemas.PersonRef)] = []) -> Schemas.Group {
        .init(value1: .init(id: u(id), trainingId: u(t), name: name, level: level, coachesNeeded: 2, rotation: rot, perSession: per, pos: id, archived: false, gymnastCount: n), value2: .init(regularCoaches: coaches.map { .init(timeId: u(400 + t * 10 + $0.0), person: $0.1) }))
    }
    private var trainings: [Training] { [
        Training(id: u(1), name: "Montag Gruppentraining", color: .petrol, pos: 0, archived: false, times: [time(1, 1, "18:00", "20:00"), time(1, 4, "18:00", "20:00")], groups: [
            grp(11, 1, "Tu 1", "Rookies – K1", 6, rot: [.Ba, .Bo, .Sp], per: 2, coaches: [(1, mkPerson(u(301), "Lea Muster")), (4, mkPerson(u(302), "Marco Muster"))]),
            grp(12, 1, "Tu 2", "K2", 0, rot: [.Re, .Bo], per: 2),
        ]),
        Training(id: u(2), name: "Donnerstag Geräteturnen", color: .slate, pos: 1, archived: false, times: [time(2, 4, "18:30", "20:30")], groups: [grp(13, 2, "Tu 3", "K3", 4, rot: [.Ba, .Re, .Bo, .SSB], per: 3)]),
    ] }
    private func person(_ n: Int, _ name: String) -> Person {
        Person(id: u(300 + n), name: name, roles: [.coach], section: .Tu, hasLogin: true, gymnastGroupId: nil, jsNumber: nil, coachFunction: .leiter, email: "\(name.prefix(3).lowercased())@example.org", emailState: .verified, loginState: .active, inviteExpiresAt: nil)
    }
    private var coaches: [Person] { [person(1, "Lea Muster"), person(2, "Marco Muster"), person(3, "Nina Muster"), person(4, "Pascal Muster")] }

    // MARK: Trainingsplan

    private func plan(_ m: PlanAdminModel) -> some View { nav(AdminPlanView(app: app(), model: m)) }
    private func planModel(error: Bool = false) -> PlanAdminModel { PlanAdminModel(trainings: error ? nil : trainings, halls: error ? nil : halls, coaches: coaches, error: error, live: false) }

    func testPlan() { shoot(plan(planModel()), "plan", tall: 1000) }
    func testPlanError() { shoot(plan(planModel(error: true)), "plan-fehler") }
    func testPlanLargestDynamicType() { shoot(plan(planModel()), "plan", a11y: true) }
    func testPlanDialogs() {
        let m = PlanAdminModel(trainings: trainings, halls: halls, coaches: coaches, live: false)
        shoot(TrainingDialog(app: app(), model: m, id: u(1)), "plan-training", tall: 1300)
        shoot(TimeSheet(app: app(), model: m, t: trainings[0], x: trainings[0].times[0]), "plan-zeit", tall: 800)
        shoot(TimeSheet(app: app(), model: m, t: trainings[0], x: nil), "plan-zeit-neu", tall: 800)
        shoot(GroupSheet(app: app(), model: m, t: trainings[0], g: trainings[0].groups[0]), "plan-gruppe", tall: 1300)
        shoot(HallSheet(app: app(), model: m, h: halls[0]), "plan-halle", tall: 900)
    }

    // MARK: Vorschau

    private func item(_ date: String, _ training: String, _ color: String, _ start: String, _ end: String, _ groups: String) -> String {
        #"{"action":"update","date":"\#(date)","training":"\#(training)","color":"\#(color)","startTime":"\#(start)","endTime":"\#(end)","hall":{"id":"\#(u(500))","name":"Turnhalle Dorf"},"groups":[\#(groups)]}"#
    }
    private func pg(_ group: String, _ action: String, _ d: String, before: String? = nil) -> String {
        #"{"group":"\#(group)","action":"\#(action)","disciplines":[\#(d)],"coaches":[{"name":"Lea"}]\#(before.map { #","before":{"disciplines":[\#($0)],"coaches":[{"name":"Anna"}]}"# } ?? "")}"#
    }
    private var preview: PlanPreview {
        J(#"""
        {"skipped":[{"date":"2026-12-24","training":null,"label":"Weihnachtsferien"},{"date":"2026-12-28","training":null,"label":"Weihnachtsferien"}],
         "clashes":[{"date":"2026-12-07","hall":{"id":"\#(u(500))","name":"Turnhalle Dorf"},"discipline":"Bo","from":"18:00","to":"20:00","capacity":1,"groups":[{"training":"Montag Gruppentraining","group":"Tu 1"},{"training":"Montag Gruppentraining","group":"Tu 2"}]}],
         "token":"t","summary":{"create":3,"update":1,"unchanged":2,"remove":1,"kept":1,"conflicts":0,"clashes":1},
         "items":[\#(item("2026-12-07", "Montag Gruppentraining", "petrol", "18:00", "20:00", [pg("Tu 1", "create", #""Bo","Sp""#), pg("Tu 2", "update", #""Ba","Bo""#, before: #""Re","Bo""#)].joined(separator: ","))),
                  \#(item("2026-12-10", "Donnerstag Geräteturnen", "slate", "18:30", "20:30", [pg("Tu 3", "unchanged", #""Ba","Re""#)].joined(separator: ","))),
                  \#(item("2026-12-14", "Montag Gruppentraining", "petrol", "18:00", "20:00", [pg("Tu 1", "remove", #""Bo""#, before: #""Bo""#), pg("Tu 2", "kept", #""Re""#)].joined(separator: ","))),
                  \#(item("2026-12-17", "Donnerstag Geräteturnen", "slate", "18:30", "20:30", [pg("Tu 3", "create", #""Ba","Re","Bo""#)].joined(separator: ",")))]}
        """#)
    }
    private func loaded(_ mode: String = "fill") -> Loaded { Loaded(pv: preview, key: "2026-11-30|2026-12-31|\(mode)", from: "2026-11-30", to: "2026-12-31") }
    private func vorschau(_ m: VorschauModel) -> some View { nav(AdminVorschauView(app: app(), model: m)) }
    private func vorschauModel(mode: String = "fill", loaded l: Loaded? = nil, done: PlanSummary? = nil, error: String = "") -> VorschauModel {
        VorschauModel(mode: mode, loaded: l, done: done, error: error, from: "2026-11-30", to: "2026-12-31", live: false)
    }

    func testVorschau() { shoot(vorschau(vorschauModel(loaded: loaded())), "vorschau", tall: 1900) }
    func testVorschauRebuildOnlyChanges() { let m = vorschauModel(mode: "rebuild", loaded: loaded("rebuild")); m.onlyChanges = true; m.allow = true; shoot(vorschau(m), "vorschau-aenderungen", tall: 1500) }
    func testVorschauStale() { let m = vorschauModel(mode: "rebuild", loaded: loaded("fill")); shoot(vorschau(m), "vorschau-veraltet", tall: 1500) }
    func testVorschauEmptyAndDone() {
        shoot(vorschau(vorschauModel(error: "Das hat nicht geklappt. Versuche es nochmals.")), "vorschau-leer")
        shoot(vorschau(vorschauModel(done: J(#"{"create":3,"update":1,"unchanged":2,"remove":1,"kept":1,"conflicts":0,"clashes":0}"#))), "vorschau-fertig")
    }
    func testVorschauLargestDynamicType() { shoot(vorschau(vorschauModel(loaded: loaded())), "vorschau", a11y: true) }

    // MARK: Elemente

    private var elements: [CatElement] {
        J(#"[{"id":101,"title":"Rolle vorwärts","apparatus":"Bo","difficulty":"SW4","levels":["K1","K2"],"groups":[],"criteria":[],"pictogram":"x","withdrawn":false},{"id":102,"title":"Kippe","apparatus":"Re","difficulty":null,"levels":["K2","K3"],"groups":[],"criteria":[],"pictogram":null,"withdrawn":false},{"id":103,"title":"Felgaufschwung","apparatus":null,"difficulty":null,"levels":["K3"],"groups":[],"criteria":[],"pictogram":null,"withdrawn":false},{"id":104,"title":"Alte Übung","apparatus":"Ba","difficulty":null,"levels":[],"groups":[],"criteria":[],"pictogram":null,"withdrawn":true}]"#)
    }
    private var imports: [ElementImport] {
        J(#"[{"id":"\#(u(700))","createdAt":"2026-09-12T10:00:00.000Z","person":{"id":"\#(u(99))","name":"Lea Muster"},"fileSha256":"x","summary":{"created":3,"changed":1,"withdrawn":0,"restored":1,"unchanged":210}},{"id":"\#(u(701))","createdAt":"2026-03-02T09:30:00.000Z","person":null,"fileSha256":"y","summary":{"created":210,"changed":0,"withdrawn":0,"restored":0,"unchanged":0}}]"#)
    }
    private var abbrs: [Abbreviation] { [Abbreviation(abbr: "kb", expansion: "Kippe Barren"), Abbreviation(abbr: "rw", expansion: "rückwärts"), Abbreviation(abbr: "sw", expansion: "seitwärts")] }
    private var elementsPreview: Schemas.ElementsPreview {
        J(#"{"token":"t","fileSha256":"x","summary":{"created":2,"changed":1,"withdrawn":1,"restored":0,"unchanged":120},"items":[{"action":"create","id":801,"title":"Rolle vorwärts","apparatus":"Bo","changes":[]},{"action":"create","id":802,"title":"Flic-Flac","apparatus":null,"changes":[]},{"action":"update","id":120,"title":"Kippe","apparatus":"Re","changes":[{"field":"levels","from":["K3"],"to":["K2","K3"]},{"field":"difficulty","from":"SW4","to":"SW5"},{"field":"pictogram","from":null,"to":"abc"}]},{"action":"withdraw","id":55,"title":"Alte Übung","apparatus":"Ba"}]}"#)
    }
    private func elemente(_ m: ElementeAdminModel) -> some View { nav(AdminElementeView(app: app(), model: m)) }
    private func elementeModel(_ extra: (ElementeAdminModel) -> Void = { _ in }) -> ElementeAdminModel {
        let m = ElementeAdminModel(elements: elements, imports: imports, abbrs: abbrs, live: false); extra(m); return m
    }

    func testElemente() { shoot(elemente(elementeModel()), "elemente", tall: 1000) }
    func testElementeError() { shoot(elemente(ElementeAdminModel(error: true, live: false)), "elemente-fehler") }
    func testElementeLargestDynamicType() { shoot(elemente(elementeModel()), "elemente", a11y: true) }
    func testImport() {
        shoot(nav(AdminImportView(app: app(), model: elementeModel())), "import")
        shoot(nav(AdminImportView(app: app(), model: elementeModel { $0.file = "elements.json"; $0.size = 3_400_000; $0.pv = self.elementsPreview })), "import-vorschau", tall: 1300)
        shoot(nav(AdminImportView(app: app(), model: elementeModel { $0.file = "elements.json"; $0.size = 3_400_000; $0.pv = self.elementsPreview; $0.forced = true; $0.importError = "Es würden sehr viele Elemente zurückgezogen. Bestätige das unten extra." })), "import-viele", tall: 1500)
        shoot(nav(AdminImportView(app: app(), model: elementeModel { $0.file = "elements.json"; $0.size = 3_400_000; $0.importError = "Die Datei ist ungültig. schemaVersion ist 2, erwartet wird 3." })), "import-fehler")
        shoot(nav(AdminImportView(app: app(), model: elementeModel { $0.file = "elements.json"; $0.size = 3_400_000; $0.done = "Import abgeschlossen: 2 neu, 1 geändert, 1 zurückgezogen, 0 wieder da." })), "import-fertig")
    }
    func testImportLargestDynamicType() { shoot(nav(AdminImportView(app: app(), model: elementeModel { $0.file = "elements.json"; $0.size = 3_400_000; $0.pv = self.elementsPreview })), "import", a11y: true) }
    func testKuerzel() {
        shoot(nav(AdminKuerzelView(app: app(), model: elementeModel())), "kuerzel")
        shoot(AbbrSheet(app: app(), model: elementeModel(), index: 0, onClose: {}), "kuerzel-dialog", tall: 500)
        shoot(AbbrSheet(app: app(), model: elementeModel(), index: -1, onClose: {}), "kuerzel-neu", tall: 500)
    }
    func testImporte() {
        shoot(nav(AdminImporteView(model: elementeModel())), "importe")
        shoot(nav(AdminImporteView(model: ElementeAdminModel(imports: [], live: false))), "importe-leer")
    }

    // MARK: Verein

    private var settings: Settings {
        J(#"{"sessionDays":30,"maxFailedLogins":5,"lockMinutes":15,"passwordMinLength":10,"inviteDays":7,"backupEnabled":true,"backupTime":"03:00","backupKeepDays":14,"clubName":"TV Musterdorf","privacyUrl":"","webmasterEmail":"","resetMinutes":60,"passwordResetEnabled":true,"usernameLoginUntil":null}"#)
    }
    private var audit: [AuditEntry] {
        J(#"[{"id":"\#(u(900))","at":"2026-11-26T14:12:00.000Z","personId":"\#(u(99))","actor":"Lea Muster","area":"plan","action":"plan.generate","text":"Plan vom 30.11.2026 bis 31.12.2026 generiert: 3 neu, 1 überschrieben.","detail":{}},{"id":"\#(u(901))","at":"2026-11-25T09:05:00.000Z","personId":"\#(u(99))","actor":"Lea Muster","area":"people","action":"person.invite","text":"Marco Muster eingeladen.","detail":{}},{"id":"\#(u(902))","at":"2026-11-24T18:40:00.000Z","personId":null,"actor":"System","area":"auth","action":"login.locked","text":"Anmeldung gesperrt nach 5 Fehlversuchen.","detail":{}}]"#)
    }
    private func system(_ m: SystemModel) -> some View { nav(AdminSystemView(app: app(), model: m)) }

    func testVerein() { shoot(system(SystemModel(settings: settings, live: false)), "verein") }
    func testVereinPlatformNote() {
        let a = app(); a.me?.platformAdmin = true
        shoot(nav(AdminSystemView(app: a, model: SystemModel(settings: settings, live: false))), "verein-plattform")
    }
    func testZugriff() { shoot(nav(AdminZugriffView(app: app(), model: SystemModel(settings: settings, live: false))), "zugriff") }
    func testVereinEdit() {
        shoot(nav(AdminVereinView(app: app(), model: SystemModel(settings: settings, live: false))), "verein-name")
        shoot(nav(AdminVereinView(app: app(logo: true), model: SystemModel(settings: settings, live: false))), "verein-logo")
    }
    func testProtokoll() {
        shoot(nav(AdminProtokollView(app: app(), model: SystemModel(people: coaches, audit: audit, cursor: "next", live: false))), "protokoll", tall: 1000)
        var f = AuditFilter(); f.area = "people"; f.from = "2026-11-01"
        shoot(nav(AdminProtokollView(app: app(), model: SystemModel(people: coaches, audit: [], filter: f, live: false))), "protokoll-leer")
        shoot(nav(AdminProtokollView(app: app(), model: SystemModel(error: true, live: false))), "protokoll-fehler")
    }
    func testProtokollLargestDynamicType() { shoot(nav(AdminProtokollView(app: app(), model: SystemModel(people: coaches, audit: audit, live: false))), "protokoll", a11y: true) }
    func testClubMarkPng() {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 240, height: 80)).image { c in
            UIColor(red: 0.06, green: 0.39, blue: 0.4, alpha: 1).setFill(); c.fill(CGRect(x: 0, y: 0, width: 240, height: 80))
        }
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: true, features: [], status: .active)
        shoot(VStack(alignment: .leading, spacing: 16) { ClubMark(club: club, logo: .png(png)); ClubMark(club: club, height: 40, logo: .png(png)); ClubMark(club: Schemas.Club(id: "c2", slug: "c2", name: "TV Musterdorf", hasLogo: false, features: [], status: .active)) }.padding(16).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Tok.surface), "clubmark")
    }

    // MARK: J+S

    private var courses: [JsCourse] {
        J(#"[{"id":"\#(u(800))","name":"Kurs Herbst","ndsNumber":"12345","from":"2026-08-01","to":"2027-07-31","groupIds":["\#(u(11))","\#(u(12))"],"archived":false,"people":8,"missingNumbers":2},{"id":"\#(u(801))","name":"Kurs Sommer","ndsNumber":null,"from":"2026-05-01","to":"2026-07-31","groupIds":["\#(u(13))"],"archived":false,"people":5,"missingNumbers":0}]"#)
    }
    private var groups: [GroupBase] {
        J(#"[{"id":"\#(u(11))","trainingId":"\#(u(1))","name":"Tu 1","level":"K1","coachesNeeded":2,"rotation":[],"perSession":0,"pos":1,"archived":false,"gymnastCount":6},{"id":"\#(u(12))","trainingId":"\#(u(1))","name":"Tu 2","level":"K2","coachesNeeded":2,"rotation":[],"perSession":0,"pos":2,"archived":false,"gymnastCount":0},{"id":"\#(u(13))","trainingId":"\#(u(2))","name":"Tu 3","level":"K3","coachesNeeded":2,"rotation":[],"perSession":0,"pos":3,"archived":false,"gymnastCount":4}]"#)
    }
    private var coursePeople: [CoursePerson] {
        J(#"[{"personId":"\#(u(301))","name":"Anna Muster","inCourseAs":"gymnast","groups":[{"id":"\#(u(11))","name":"Tu 1"}],"jsNumber":null},{"personId":"\#(u(302))","name":"Ben Muster","inCourseAs":"gymnast","groups":[{"id":"\#(u(11))","name":"Tu 1"}],"jsNumber":"123456"},{"personId":"\#(u(303))","name":"Lea Muster","inCourseAs":"leiter","groups":[{"id":"\#(u(11))","name":"Tu 1"},{"id":"\#(u(12))","name":"Tu 2"}],"jsNumber":null}]"#)
    }
    private func js(_ m: JsModel) -> some View { nav(AdminJsView(app: app(), model: m)) }
    private func jsModel(archived: Bool = false) -> JsModel { JsModel(active: courses, old: [], groups: groups, season: Schemas.Season(startMonth: 8, startDay: 1), archived: archived, live: false) }

    func testJs() { shoot(js(jsModel()), "js", tall: 1100) }
    func testJsArchivedEmpty() { shoot(js(jsModel(archived: true)), "js-archiv") }
    func testJsLargestDynamicType() { shoot(js(jsModel()), "js", a11y: true) }
    func testJsCourseSheet() {
        shoot(CourseSheet(course: nil, groups: groups, season: Schemas.Season(startMonth: 8, startDay: 1), onSave: { _ in }, onClose: {}), "js-kurs-neu", tall: 900)
        shoot(CourseSheet(course: courses[0], groups: groups, season: nil, onSave: { _ in }, onClose: {}), "js-kurs", tall: 900)
    }
    func testJsCourse() {
        let m = JsModel(groups: groups, live: false)
        shoot(nav(AdminJsCourseView(app: app(), model: m, id: u(800), course: courses[0], people: coursePeople)), "js-kurs-detail", tall: 1500)
        shoot(nav(AdminJsCourseView(app: app(), model: m, id: u(800), course: courses[0], people: Array(coursePeople.dropFirst().dropLast()))), "js-kurs-vollstaendig", tall: 1200)
    }
    func testJsCourseLargestDynamicType() { shoot(nav(AdminJsCourseView(app: app(), model: JsModel(groups: groups, live: false), id: u(800), course: courses[0], people: coursePeople)), "js-kurs-detail", a11y: true) }
    func testJsExport() {
        let pv: ExportPreview = J(#"{"from":"2026-08-01","to":"2026-11-26","rows":120,"counts":{"days":34,"groups":2,"gymnasts":11,"leaders":3,"trainings":28,"competitions":3,"trainingDays":2,"camps":1},"warnings":[{"kind":"no_number","dates":[],"groupId":null,"groupName":null,"people":[{"id":"\#(u(301))","name":"Anna Muster"},{"id":"\#(u(303))","name":"Lea Muster"}]},{"kind":"no_leader","dates":["2026-11-18"],"groupId":"\#(u(11))","groupName":"Tu 1","people":[]},{"kind":"not_recorded","dates":["2026-11-03","2026-11-06"],"groupId":"\#(u(12))","groupName":"Tu 2","people":[]}]}"#)
        shoot(nav(AdminJsExportView(app: app(), id: u(800), course: courses[0])), "js-export")
        shoot(nav(AdminJsExportView(app: app(), id: u(800), course: courses[0], pv: pv)), "js-export-vorschau", tall: 1500)
    }
    func testNdsImport() {
        let r: JsNumberImport = J(#"{"applied":false,"entries":[{"name":"Anna Muster","jsNumber":"1111","personId":"\#(u(301))","personName":"Anna Muster","current":null,"result":"set"},{"name":"Ben Muster","jsNumber":"2222","personId":"\#(u(302))","personName":"Ben Muster","current":"2223","result":"conflict"},{"name":"Cleo Muster","jsNumber":"3333","personId":null,"personName":null,"current":null,"result":"unmatched"}]}"#)
        shoot(NdsImportSheet(onClose: {}), "nds-import")
        shoot(FormSheet(title: "J+S-Nummern aus NDS einlesen", action: "Fertig", onAction: {}, onClose: {}) { NdsImportView(model: NdsImportModel(imp: ("x", r))).listRowBackground(Color.clear) }, "nds-import-vorschau", tall: 700)
        shoot(FormSheet(title: "J+S-Nummern aus NDS einlesen", action: "Fertig", onAction: {}, onClose: {}) { NdsImportView(model: NdsImportModel(error: "Die Datei braucht die Spalten PERSONENNUMMER, NAME und VORNAME (CSV-Export «Teilnehmende» aus der NDS).")).listRowBackground(Color.clear) }, "nds-import-fehler", tall: 500)
    }

    // MARK: Entschädigung

    private var rates: PayRates { PayRates(leiter: 30, hilfsleiter: 15, fahrt: 20) }
    private var pay: PayOverview {
        J(#"{"from":"2026-08-01","to":"2027-07-31","rates":{"leiter":30,"hilfsleiter":15,"fahrt":20},"rows":[{"person":{"id":"\#(u(301))","name":"Lea Muster"},"leiter":18,"hilfsleiter":3,"fahrten":1,"total":605},{"person":{"id":"\#(u(302))","name":"Marco Muster"},"leiter":0,"hilfsleiter":22,"fahrten":2,"total":370}],"sum":{"leiter":18,"hilfsleiter":25,"fahrten":3,"total":975}}"#)
    }
    private func payView(_ m: PayModel) -> some View { nav(AdminPayView(app: app(), model: m)) }
    private func payModel(error: String = "", custom: Bool = false) -> PayModel {
        let s = DEFAULT_SEASON
        return PayModel(season: s, rates: rates, period: custom ? withKind(initialPeriod(s, today()), .custom, s, today()) : nil, data: error.isEmpty ? pay : nil, error: error, live: false)
    }

    func testPay() { shoot(payView(payModel()), "pay", tall: 1500) }
    func testPayCustomAndError() {
        shoot(payView(payModel(custom: true)), "pay-eigener", tall: 1500)
        shoot(payView(payModel(error: "Das hat nicht geklappt. Versuche es nochmals.")), "pay-fehler", tall: 1200)
    }
    func testPayLargestDynamicType() { shoot(payView(payModel()), "pay", a11y: true) }
    func testPayDialogs() {
        shoot(RatesDialog(rates: rates, onClose: {}, onSave: { _ in }), "pay-ansaetze", tall: 600)
        let p: PayPerson = J(#"{"person":{"id":"\#(u(301))","name":"Lea Muster"},"from":"2026-08-01","to":"2027-07-31","rates":{"leiter":30,"hilfsleiter":15,"fahrt":20},"rows":[\#(einsatzJson("2026-11-24", "Training", "18:00", 120, "leiter", false)),\#(einsatzJson("2026-11-21", "Wettkampf", nil, 180, "leiter", true)),\#(einsatzJson("2026-10-04", "Lagertag", nil, nil, "hilfsleiter", false))],"counts":{"leiter":2,"hilfsleiter":1,"fahrten":1},"total":95}"#)
        shoot(PayPersonDialog(who: mkPerson(u(301), "Lea Muster"), from: "2026-08-01", to: "2027-07-31", label: "Saison 2026/27", onClose: {}, d: p), "pay-person", tall: 800)
    }

    // MARK: Meine «Statistik und Verlauf»

    private func einsatzJson(_ date: String, _ kind: String, _ time: String?, _ dur: Int?, _ fn: String, _ drove: Bool) -> String {
        #"{"date":"\#(date)","kind":"\#(kind)","time":\#(time.map { "\"\($0)\"" } ?? "null"),"durationMin":\#(dur.map(String.init) ?? "null"),"groups":[{"id":"\#(u(11))","name":"Tu 1"}],"function":"\#(fn)","drove":\#(drove)}"#
    }
    private var mine: MyEinsaetze {
        let rows = (0..<14).map { einsatzJson("2026-11-\(String(format: "%02d", 25 - $0))", "Training", "18:00", 120, $0 % 4 == 3 ? "hilfsleiter" : "leiter", $0 % 5 == 0) }.joined(separator: ",")
        return J(#"{"from":"2026-08-01","to":"2027-07-31","rows":[\#(rows)],"counts":{"leiter":11,"hilfsleiter":3,"fahrten":3}}"#)
    }
    private func statistik(_ m: EinsaetzeModel) -> some View { ScrollView { MeineEinsaetzeSection(model: m).padding(16) }.background(Tok.surface) }

    func testStatistik() { shoot(statistik(EinsaetzeModel(season: DEFAULT_SEASON, data: mine, live: false)), "statistik", tall: 1700) }
    func testStatistikAll() { shoot(statistik(EinsaetzeModel(season: DEFAULT_SEASON, data: mine, all: true, help: true, live: false)), "statistik-alle", tall: 2000) }
    func testStatistikEmptyAndError() {
        shoot(statistik(EinsaetzeModel(season: DEFAULT_SEASON, data: J(#"{"from":"2026-08-01","to":"2027-07-31","rows":[],"counts":{"leiter":0,"hilfsleiter":0,"fahrten":0}}"#), live: false)), "statistik-leer", tall: 700)
        shoot(statistik(EinsaetzeModel(season: DEFAULT_SEASON, error: true, live: false)), "statistik-fehler", tall: 700)
    }
    func testStatistikLargestDynamicType() { shoot(statistik(EinsaetzeModel(season: DEFAULT_SEASON, data: mine, live: false)), "statistik", a11y: true) }
}
