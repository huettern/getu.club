import SwiftUI
import XCTest
@testable import GeTu

/// Leiterplanung and Meine Einsätze with injected sample data (invented first names, «TV Musterdorf»), the clock pinned to Thursday 2026-11-26, 16:30.
@MainActor
final class LeitungMeineSnapshotTests: XCTestCase {
    override func setUp() { fixedNow = ISO8601DateFormatter().date(from: "2026-11-26T15:30:00Z") }
    override func tearDown() { fixedNow = nil }

    private let lea = u(99)
    private func me() -> Schemas.Me {
        .init(id: lea, accountId: u(900), name: "Lea Muster", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: [V.coach], platformAdmin: false)
    }
    private func app() -> AppModel {
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists"], status: "active")
        return AppModel(ready: true, me: me(), club: club)
    }

    private func montag(_ date: String, _ groups: [GroupSession]) -> Session {
        mkSession(1, groups, date: date, start: "18:00", end: "20:00", name: "Montag Gruppentraining", hall: "Turnhalle Dorf")
    }
    private func donnerstag(_ date: String, _ groups: [GroupSession]) -> Session {
        mkSession(2, groups, date: date, start: "18:30", end: "20:30", name: "Donnerstag Geräteturnen", hall: "Turnhalle Dorf")
    }
    private func g(_ id: Int, _ name: String, _ level: String, _ ds: [String], _ slots: [CoachSlot]) -> GroupSession {
        mkGroup(id, ds, slots: slots, name: name, level: level)
    }
    private func entry(_ s: Session, _ gs: GroupSession, conflict: String? = nil) -> BoardEntry {
        let open = gs.slots.first { $0.person == nil }!
        return BoardEntry(slot: open, session: s.value1, groupSession: gs, myConflict: conflict.map { .init(groupSession: .init(id: u(777)), group: .init(id: u(778), name: $0)) })
    }

    private let marco = mkPerson(u(5), "Marco"), nina = mkPerson(u(6), "Nina")

    /// Open slots today (already over), on 27.11. and 30.11. (open), in the second week (folded) and in December (later).
    private var board: [BoardEntry] {
        let a = g(2, "Gruppe B", "K4", ["BA"], [mkSlot(12, 102, person: marco), mkSlot(13, 102)])
        let b = g(3, "Gruppe C", "K5", [], [mkSlot(14, 103)])
        let c = g(4, "Gruppe D", "K6", ["SP", "SR"], [mkSlot(15, 104, person: nina), mkSlot(16, 104)])
        let d = g(5, "Gruppe E", "K1", ["BO", "SSB"], [mkSlot(17, 105)])
        let e = g(1, "Gruppe A", "K3", ["BO", "RE"], [mkSlot(18, 101)])
        return [
            entry(montag("2026-11-27", [a]), a), entry(montag("2026-11-27", [b]), b),
            entry(donnerstag("2026-11-30", [c]), c, conflict: "Gruppe A"),
            entry(montag("2026-12-04", [d]), d), entry(montag("2026-12-07", [e]), e),
            entry(donnerstag("2026-12-10", [c]), c), entry(montag("2026-12-14", [a]), a),
        ]
    }

    func testLeitung() { shoot(LeitungView(app: app(), model: LeitungModel(all: board)), "leitung", tall: 1450) }

    func testLeitungExpandedAndFiltered() {
        let m = LeitungModel(all: board); m.possible = true; m.later = true; m.openDays = ["2026-12-04"]
        shoot(LeitungView(app: app(), model: m), "leitung-gefiltert", tall: 1600)
    }

    func testLeitungEmptyAndError() {
        shoot(LeitungView(app: app(), model: LeitungModel(all: [])), "leitung-leer")
        shoot(LeitungView(app: app(), model: LeitungModel(error: true)), "leitung-fehler")
    }

    func testLeitungLargestDynamicType() { shoot(LeitungView(app: app(), model: LeitungModel(all: board)), "leitung", a11y: true) }

    /// The conflict question as the alert shows it is a system view; the text is checked in the logic tests.

    // MARK: Meine

    private var days: [Day] {
        let leaP = mkPerson(lea, "Lea Muster")
        let soon = donnerstag("2026-11-26", [g(4, "Gruppe D", "K6", ["SP", "SR"], [mkSlot(5, 104, person: leaP, until: "19:45")])])
        let fri = montag("2026-11-30", [g(1, "Gruppe A", "K3", ["BO", "RE"], [mkSlot(1, 101, person: leaP)])])
        let later = montag("2026-12-07", [g(1, "Gruppe A", "K3", [], [mkSlot(2, 101, person: leaP)])])
        return [
            mkDay("2026-11-26", [soon]), mkDay("2026-11-28", [], calendar: [mkNote("Schulferien", true)]), mkDay("2026-11-30", [fri]),
            mkDay("2026-12-03", [donnerstag("2026-12-03", [g(5, "Gruppe E", "K1", ["BO"], [mkSlot(6, 105)])])]), mkDay("2026-12-07", [later]),
        ]
    }
    private var absences: [Schemas.Absence] { [.init(date: "2026-12-03", kind: V.A), .init(date: "2026-11-26", kind: V.P)] }
    private let heads: [HeadCoach] = [.init(id: u(50), name: "Marco Haupt", email: "marco@example.org"), .init(id: u(51), name: "Nina Haupt", email: nil)]

    private func meine(_ model: MeineModel) -> some View { NavigationStack { MeineView(app: app(), model: model) } }

    func testMeine() { shoot(meine(MeineModel(days: days, absences: absences, heads: heads)), "meine", tall: 1650) }

    func testMeineEmptyAndError() {
        shoot(meine(MeineModel(days: [])), "meine-leer", tall: 1000)
        shoot(meine(MeineModel(error: true)), "meine-fehler")
    }

    func testMeineLargestDynamicType() { shoot(meine(MeineModel(days: days, absences: absences, heads: heads)), "meine", a11y: true) }
}
