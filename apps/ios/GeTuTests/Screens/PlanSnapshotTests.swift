import SwiftUI
import XCTest
@testable import GeTu

/// Start and Trainingsplan with injected sample data (invented first names, «TV Musterdorf»), the clock pinned to Thursday 2026-11-26, 16:30.
@MainActor
final class PlanSnapshotTests: XCTestCase {
    override func setUp() { fixedNow = ISO8601DateFormatter().date(from: "2026-11-26T15:30:00Z") }
    override func tearDown() { fixedNow = nil }

    private let lea = u(99)
    private func person(_ id: Int, _ name: String) -> Schemas.PersonRef { mkPerson(id == 99 ? lea : u(id), name) }
    private func slot(_ n: Int, _ gs: Int, _ p: Schemas.PersonRef? = nil, until: String? = nil) -> CoachSlot { mkSlot(n, gs, person: p, until: until) }

    private func me(_ roles: [Schemas.Role] = [V.coach, V.head_coach]) -> Schemas.Me {
        .init(id: lea, accountId: u(900), name: "Lea Muster", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: roles, platformAdmin: false)
    }
    private func app(_ roles: [Schemas.Role] = [V.coach, V.head_coach]) -> AppModel {
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists"], status: "active")
        return AppModel(ready: true, me: me(roles), club: club)
    }

    private func montag(_ date: String, _ groups: [GroupSession], status: TrainingStatus = V.planned) -> Session {
        mkSession(1, groups, status: status, date: date, start: "18:00", end: "20:00", name: "Montag Gruppentraining", hall: "Turnhalle Dorf")
    }
    private func donnerstag(_ date: String, _ groups: [GroupSession]) -> Session {
        mkSession(2, groups, date: date, start: "18:30", end: "20:30", name: "Donnerstag Geräteturnen", hall: "Turnhalle Dorf")
    }
    private func g(_ id: Int, _ name: String, _ level: String, _ ds: [String], _ slots: [CoachSlot], status: TrainingStatus = V.planned) -> GroupSession {
        mkGroup(id, ds, slots: slots, status: status, name: name, level: level)
    }

    /// Two weeks from Monday 2026-11-23: the sample coach holds Monday A and Thursday D; Thursday 26.11. is «heute».
    private var days: [Day] {
        let marco = person(5, "Marco"), nina = person(6, "Nina"), leaP = person(99, "Lea Muster")
        var absent = mkDay("2026-11-30", [montag("2026-11-30", [
            g(1, "Gruppe A", "K3", ["BO", "RE"], [slot(11, 101, leaP)]),
            g(2, "Gruppe B", "K4", ["BA"], [slot(12, 102)]),
            g(3, "Gruppe C", "K5", ["BO"], [slot(13, 103, marco)], status: V.cancelled),
        ])])
        absent.absences = [.init(person: marco, kind: V.A), .init(person: nina, kind: V.E)]
        return [
            mkDay("2026-11-23", [montag("2026-11-23", [
                g(1, "Gruppe A", "K3", ["BO", "RE"], [slot(1, 101, leaP)]),
                g(2, "Gruppe B", "K4", ["BA"], [slot(2, 102, marco), slot(3, 102, nil)]),
                g(3, "Gruppe C", "K5", [], [slot(4, 103, nina)]),
            ])]),
            mkDay("2026-11-25", [], calendar: [mkNote("Schulferien", true)]),
            mkDay("2026-11-26", [donnerstag("2026-11-26", [
                g(4, "Gruppe D", "K6", ["SP", "SR"], [slot(5, 104, leaP, until: "19:45")]),
                g(5, "Gruppe E", "K1", ["BO"], [slot(6, 105)]),
            ])]),
            absent,
            mkDay("2026-12-03", [donnerstag("2026-12-03", [
                g(4, "Gruppe D", "K6", ["SP"], [slot(21, 104, marco)]),
                g(5, "Gruppe E", "K1", ["BO", "SSB"], [slot(22, 105)]),
            ])]),
        ]
    }


    private var board: [BoardEntry] {
        let d = days
        return [(d[2], 0, 1), (d[3], 0, 1), (d[4], 0, 1)].map { day, si, gi in
            let s = day.sessions[si], gs = s.groups[gi], open = gs.slots.first { $0.person == nil } ?? gs.slots[0]
            return BoardEntry(slot: open, session: s.value1, groupSession: gs)
        }
    }

    private let gaps: [Gap] = [
        .init(mine: true, date: "2026-11-23", group: mkPerson(u(1), "Gruppe A"), training: mkPerson(u(1), "Montag Gruppentraining")),
        .init(mine: false, date: "2026-11-23", group: mkPerson(u(2), "Gruppe B"), training: mkPerson(u(1), "Montag Gruppentraining")),
    ]

    // MARK: Start

    func testStart() { shoot(StartView(app: app(), model: StartModel(days: days, open: board, gaps: gaps)), "start", tall: 1500) }

    func testStartAllGroups() {
        let m = StartModel(days: days, open: [], gaps: []); m.allGroups = true
        shoot(StartView(app: app([V.coach]), model: m), "start-gruppen", tall: 1500)
    }

    func testStartEmptyAndError() {
        shoot(StartView(app: app([V.coach]), model: StartModel(days: [], open: [])), "start-leer")
        shoot(StartView(app: app([V.coach]), model: StartModel(error: true)), "start-fehler")
    }

    func testStartLargestDynamicType() { shoot(StartView(app: app(), model: StartModel(days: days, open: board, gaps: gaps)), "start", a11y: true) }

    // MARK: Trainingsplan

    private func plan(_ configure: (PlanModel) -> Void = { _ in }) -> PlanModel {
        let m = PlanModel(from: "2026-11-23", all: days)
        configure(m)
        return m
    }

    func testPlanTage() { shoot(PlanView(app: app(), model: plan()), "plan-tage", tall: 1800) }

    func testPlanTabelle() { shoot(PlanView(app: app(), model: plan { $0.table = true }), "plan-tabelle") }

    func testPlanTabelleNurMeine() { shoot(PlanView(app: app(), model: plan { $0.table = true; $0.mine = true }), "plan-tabelle-meine") }

    func testPlanEmptyAndError() {
        shoot(PlanView(app: app(), model: PlanModel(from: "2026-11-23", all: [])), "plan-leer")
        shoot(PlanView(app: app(), model: PlanModel(from: "2026-11-23", error: true)), "plan-fehler")
    }

    func testPlanFilterSheet() {
        let trainings = buildTable(days, "2026-11-23").trainings
        shoot(PickerSheet(title: "Training", options: [Opt(id: "all", label: "Alle Trainings")] + trainings.map { Opt(id: $0.id, label: $0.name, square: true) }, selected: "all", onPick: { _ in }, onClose: {}), "plan-filter")
    }

    func testPlanGroupSheet() {
        let m = plan { $0.selDate = "2026-11-26"; $0.selGs = u(104) }
        shoot(GroupSheetView(app: app([V.coach]), model: m), "plan-gruppe", tall: 900)
    }

    func testPlanGroupSheetHeadCoach() {
        let m = plan { $0.selDate = "2026-11-30"; $0.selGs = u(102) }
        shoot(GroupSheetView(app: app(), model: m), "plan-gruppe-hauptleitung", tall: 900)
    }

    func testPlanAbsences() {
        var d = days
        d[2].participantAbsences = [.init(person: person(7, "Lina"), groupId: u(4), kind: V.A), .init(person: person(8, "Zoe"), groupId: u(4), kind: V.E)]
        shoot(PlanView(app: app(), model: PlanModel(from: "2026-11-23", all: d)), "plan-abmeldungen", tall: 1800)
    }

    func testPlanAbsenceSheet() {
        let target = AbsenceTarget(date: "2026-11-26", groupId: u(4), groupName: "Gruppe D", personId: u(7), personName: "Lina")
        shoot(AbsenceSheet(app: app(), target: target, members: [], onClose: {}, reload: {}), "plan-abmelden")
    }

    func testPlanEditSheet() {
        let people: [Schemas.Person] = []
        let m = plan { $0.selDate = "2026-11-30"; $0.selGs = u(102); $0.editing = true; $0.people = people }
        shoot(EditSheetView(app: app(), model: m, sessionId: u(301), groupId: u(102)), "plan-bearbeiten")
    }
}
