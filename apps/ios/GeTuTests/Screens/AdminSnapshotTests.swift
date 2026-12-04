import SwiftUI
import XCTest
@testable import GeTu

/// The Admin overview, Kalender, Gruppen, Turner:innen and Personen und Logins with injected sample data (invented first names, «TV Musterdorf»), the clock pinned to Thursday 2026-11-26.
@MainActor
final class AdminSnapshotTests: XCTestCase {
    override func setUp() { fixedNow = ISO8601DateFormatter().date(from: "2026-11-26T15:30:00Z") }
    override func tearDown() { fixedNow = nil }

    private func app(_ roles: [Schemas.Role] = [.coach, .head_coach, .club_admin, .js_coach]) -> AppModel {
        let me = Schemas.Me(id: u(99), name: "Lea Muster", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: roles, section: .Tu, platformAdmin: false)
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: Schemas.Feature.allCases, status: .active)
        return AppModel(ready: true, me: me, club: club)
    }

    private func at(_ s: String) -> Date { ISO8601DateFormatter().date(from: s)! }

    // MARK: Data

    private func grp(_ id: Int, _ t: Int, _ name: String, _ level: String, _ n: Int, archived: Bool = false) -> Schemas.Group {
        .init(value1: .init(id: u(id), trainingId: u(t), name: name, level: level, coachesNeeded: 1, rotation: [], perSession: 0, pos: id, archived: archived, gymnastCount: n), value2: .init(regularCoaches: []))
    }
    private func time(_ t: Int, _ weekday: Int, _ start: String, _ end: String) -> Schemas.TrainingTime {
        .init(id: u(400 + t * 10 + weekday), trainingId: u(t), weekday: weekday, startTime: start, endTime: end, hall: .init(id: u(500), name: "Turnhalle Dorf"))
    }
    private var trainings: [Training] { [
        Training(id: u(1), name: "Montag Gruppentraining", color: .petrol, pos: 0, archived: false, times: [time(1, 1, "18:00", "20:00")], groups: [grp(11, 1, "Tu 1", "Rookies – K1", 6), grp(12, 1, "Tu 2", "K2", 5)]),
        Training(id: u(2), name: "Donnerstag Geräteturnen", color: .slate, pos: 1, archived: false, times: [time(2, 4, "18:30", "20:30")], groups: [grp(13, 2, "Tu 3", "K3", 4), grp(14, 2, "Tu 4", "K4", 0), grp(15, 2, "Alt", "K5", 0, archived: true)]),
    ] }
    private func gym(_ n: Int, _ name: String, _ group: Int?, archived: Bool = false, roles: [Schemas.Role] = [.gymnast], js: String? = nil) -> Gymnast {
        Gymnast(id: u(200 + n), name: name, roles: roles, groupId: group.map(u), archived: archived, hasLogin: roles.contains(.coach), jsNumber: js)
    }
    private var gymnasts: [Gymnast] { [
        gym(1, "Anna Muster", 11), gym(2, "Ben Muster", 11), gym(3, "Chiara Muster", 12), gym(4, "Dario Muster", 13, js: "123456"), gym(5, "Elin Muster", 13),
        gym(6, "Finn Muster", nil, archived: true), gym(7, "Marco Muster", 12, roles: [.coach, .gymnast]), gym(8, "Gian Muster", 13),
    ] }
    private var groups: [GroupRef] { groupRefs(trainings, trainingTimes) }
    private func person(_ n: Int, _ name: String, _ roles: [Schemas.Role], email: String?, state: LoginState, group: Int? = nil, fn: Schemas.CoachFunction = .leiter, js: String? = nil, expires: Date? = nil) -> Person {
        Person(id: u(300 + n), name: name, roles: roles, section: .Tu, hasLogin: state == .active || state == .locked, gymnastGroupId: group.map(u), jsNumber: js, coachFunction: fn, email: email, emailState: email == nil ? .missing : .verified, loginState: state, inviteExpiresAt: expires)
    }
    private var people: [Person] { [
        person(1, "Lea Muster", [.coach, .head_coach, .club_admin], email: "lea@example.org", state: .active),
        person(2, "Marco Muster", [.coach, .head_coach, .js_coach], email: "marco@example.org", state: .invited, group: 12, js: "123456", expires: at("2026-12-01T10:00:00Z")),
        person(3, "Nina Muster", [.coach], email: "nina@example.org", state: .locked, fn: .hilfsleiter),
        person(4, "Pascal Muster", [.coach], email: nil, state: .none),
        person(5, "Rahel Muster", [.coach], email: "rahel@example.org", state: .none),
    ] }
    private var halls: [Schemas.Hall] {
        try! JSONDecoder().decode([Schemas.Hall].self, from: Data(#"[{"id":"\#(u(500))","name":"Turnhalle Dorf","resources":{"Ba":2,"Re":2,"Bo":1,"SSB":0,"SR":0,"Sp":1},"archived":false},{"id":"\#(u(501))","name":"Mehrzweckhalle","resources":{"Ba":0,"Re":0,"Bo":1,"SSB":0,"SR":0,"Sp":0},"archived":false}]"#.utf8))
    }
    private func entry(_ n: Int, _ label: String, _ from: String, _ to: String, _ kind: CalendarKind, no: Bool, t: Int? = nil, h: Int? = nil) -> CalendarEntry {
        CalendarEntry(id: u(600 + n), from: from, to: to, label: label, noTraining: no, trainingId: t.map(u), hallId: h.map(u), kind: kind)
    }
    private var entries: [CalendarEntry] { [
        entry(1, "Herbstferien", "2026-10-10", "2026-10-25", .school_holidays, no: true),
        entry(2, "Wettkampf Musterdorf", "2026-11-28", "2026-11-29", .competition, no: false, t: 2),
        entry(3, "Hallenreinigung", "2026-12-05", "2026-12-05", .hall_closed, no: true, h: 501),
        entry(4, "Weihnachtsferien", "2026-12-21", "2027-01-03", .school_holidays, no: true),
        entry(5, "Vereinsabend", "2026-12-12", "2026-12-12", .event, no: false),
    ] }
    private var affected: [Affected] { [
        .init(date: "2026-12-24", training: .init(id: u(1), name: "Montag Gruppentraining"), entry: .init(id: u(604), label: "Weihnachtsferien")),
        .init(date: "2026-12-28", training: .init(id: u(1), name: "Montag Gruppentraining"), entry: .init(id: u(604), label: "Weihnachtsferien")),
    ] }
    private var imports: [ElementImport] {
        try! JSONDecoder.api.decode([ElementImport].self, from: Data(#"[{"id":"\#(u(700))","createdAt":"2026-09-12T10:00:00.000Z","fileSha256":"x","summary":{"created":1,"changed":0,"withdrawn":0,"restored":0,"unchanged":0}}]"#.utf8))
    }
    private var courses: [JsCourse] { [JsCourse(id: u(800), name: "Kurs Herbst", from: "2026-09-01", to: "2026-12-20", groupIds: [u(11)], archived: false, people: 8, missingNumbers: 2)] }

    private func nav<V: View>(_ v: V) -> some View { NavigationStack { v } }

    // MARK: Übersicht

    private func adminModel() -> AdminModel { AdminModel(trainings: trainings, gymnasts: gymnasts, people: people, imports: imports, courses: courses, live: false) }
    private func overview(_ app: AppModel) -> some View { nav(AdminOverview(app: app, m: adminModel())) }

    func testOverview() { shoot(overview(app()), "admin", tall: 1000) }
    func testOverviewHeadCoach() { shoot(overview(app([.coach, .head_coach])), "admin-hauptleitung") }
    func testOverviewLargestDynamicType() { shoot(overview(app()), "admin", a11y: true) }

    // MARK: Kalender

    private func kalender(_ m: KalenderModel, _ a: AppModel? = nil) -> some View { nav(AdminKalenderView(app: a ?? app(), model: m)) }
    private func kalenderModel(_ entries: [CalendarEntry]? = nil, affected: [Affected]? = nil, error: Bool = false) -> KalenderModel {
        KalenderModel(entries: entries ?? self.entries, affected: affected ?? self.affected, trainings: trainings, halls: halls, error: error)
    }

    func testKalender() { shoot(kalender(kalenderModel()), "kalender", tall: 1000) }
    func testKalenderEmptyAndError() {
        shoot(kalender(kalenderModel([], affected: [])), "kalender-leer")
        shoot(kalender(kalenderModel([], affected: [], error: true)), "kalender-fehler")
    }
    func testKalenderAll() { let m = kalenderModel(); m.period = .all; m.kind = .school_holidays; shoot(kalender(m), "kalender-gefiltert") }
    func testKalenderDialog() {
        let scopes = [Opt(id: "all", label: "Alle Trainings")] + trainings.map { Opt(id: "t:\($0.id)", label: "Training: \($0.name)", color: $0.color) } + halls.map { Opt(id: "h:\($0.id)", label: "Halle: \($0.name)") }
        shoot(EntryDialog(entry: entries[2], scopes: scopes, onSave: { _ in }, onDelete: {}, onClose: {}), "kalender-eintrag", tall: 900)
        shoot(EntryDialog(entry: nil, scopes: scopes, onSave: { _ in }, onDelete: {}, onClose: {}), "kalender-neu", tall: 900)
    }
    func testKalenderLargestDynamicType() { shoot(kalender(kalenderModel()), "kalender", a11y: true) }

    // MARK: Gruppen

    private func gruppen(_ m: GruppenModel) -> some View { nav(AdminGruppenView(app: app(), model: m)) }

    func testGruppen() { shoot(gruppen(GruppenModel(trainings: trainings, gymnasts: gymnasts)), "gruppen") }
    func testGruppenError() { shoot(gruppen(GruppenModel(error: true)), "gruppen-fehler") }
    func testGruppenDialog() {
        let t = trainings
        shoot(GroupDialog(training: t[0], g: t[0].groups[1].value1, regular: true, trainings: t, members: gymnasts.filter { $0.groupId == u(12) }, onSave: { _ in }, onGymnasts: {}, onClose: {}), "gruppen-dialog", tall: 900)
        shoot(GroupDialog(training: t[1], g: t[1].groups[1].value1, regular: false, trainings: t, members: [], onSave: { _ in }, onGymnasts: {}, onClose: {}), "gruppen-dialog-leer", tall: 900)
    }
    func testGruppenLargestDynamicType() { shoot(gruppen(GruppenModel(trainings: trainings, gymnasts: gymnasts)), "gruppen", a11y: true) }

    // MARK: Turner:innen

    private func turner(_ m: TurnerModel, _ a: AppModel? = nil) -> some View { nav(AdminTurnerView(app: a ?? app(), model: m)) }
    private func turnerModel(filter: String = "all", archived: Bool = false) -> TurnerModel { TurnerModel(gymnasts: gymnasts, groups: groups, people: people, filter: filter, archived: archived) }

    func testTurner() { shoot(turner(turnerModel()), "turner", tall: 1000) }
    func testTurnerGroupAndArchived() { shoot(turner(turnerModel(filter: u(13), archived: true)), "turner-gruppe") }
    func testTurnerEmptyAndError() {
        shoot(turner(TurnerModel(gymnasts: [], groups: groups, filter: "all")), "turner-leer")
        shoot(turner(TurnerModel(groups: [], error: true, filter: "all")), "turner-fehler")
    }
    func testTurnerDialogs() {
        let g = gymnasts
        shoot(GymnastDialog(g: g[3], groups: groups, showLeitung: false, jsCoach: true, onSave: { _, _, _ in }, onArchive: {}, onPeople: {}, onClose: {}), "turner-dialog", tall: 800)
        shoot(GymnastDialog(g: g[6], groups: groups, showLeitung: true, jsCoach: false, onSave: { _, _, _ in }, onArchive: {}, onPeople: {}, onClose: {}), "turner-dialog-leitung", tall: 800)
        shoot(AddDialog(groups: groups, current: u(12), people: people.filter { $0.gymnastGroupId == nil }, onAdd: { _, _, _ in }, onClose: {}), "turner-hinzufuegen", tall: 700)
    }
    func testTurnerLargestDynamicType() { shoot(turner(turnerModel()), "turner", a11y: true) }

    // MARK: Personen

    private func personen(_ m: PersonenModel) -> some View { nav(AdminPersonenView(app: app(), model: m)) }
    private func personenModel(rights: Bool = false, error: Bool = false) -> PersonenModel { PersonenModel(people: people, groups: groups, canSend: true, error: error, missing: [u(302)], rights: rights) }

    func testPersonen() { shoot(personen(personenModel()), "personen", tall: 1000) }
    func testPersonenRights() { shoot(personen(personenModel(rights: true)), "personen-rechte", tall: 1500) }
    func testPersonenError() { shoot(personen(PersonenModel(error: true)), "personen-fehler") }
    func testPersonenDialogs() {
        let sent = InviteView(link: .init(url: "https://musterdorf.getu.club/einladung/abc", expiresAt: at("2026-12-01T10:00:00Z"), mailQueued: true), sent: ("marco@example.org", "2026-11-26T15:30:00.000Z"))
        let invited = PersonenModel(people: people, groups: groups, canSend: true, invites: [u(302): sent])
        shoot(PersonDialog(p: people[1], groups: groups, myJs: true, vm: invited, onDone: { _ in }, onClose: {}), "personen-dialog-eingeladen", tall: 1900)
        shoot(PersonDialog(p: people[2], groups: groups, myJs: false, vm: PersonenModel(people: people, groups: groups), onDone: { _ in }, onClose: {}), "personen-dialog-gesperrt", tall: 1600)
        shoot(PersonDialog(p: nil, groups: groups, myJs: false, vm: PersonenModel(people: people, groups: groups), onDone: { _ in }, onClose: {}), "personen-neu", tall: 800)
    }
    func testPersonenLargestDynamicType() { shoot(personen(personenModel()), "personen", a11y: true) }
}
