import SwiftUI
import XCTest
@testable import GeTu

/// Anwesenheit with injected sample data (invented first names, «TV Musterdorf»), the clock pinned to Thursday 2026-11-26, 16:30.
@MainActor
final class AnwesendSnapshotTests: XCTestCase {
    override func setUp() { fixedNow = ISO8601DateFormatter().date(from: "2026-11-26T15:30:00Z") }
    override func tearDown() { fixedNow = nil }

    private let day = "2026-11-26"
    private func at(_ hhmm: String) -> Date { ISO8601DateFormatter().date(from: "2026-11-26T\(hhmm):00Z")! }
    private let lea = Schemas.PersonRef(id: u(99), name: "Lea Muster"), marco = Schemas.PersonRef(id: u(5), name: "Marco Muster")

    private func app() -> AppModel {
        let me = Schemas.Me(id: lea.id, accountId: u(900), name: lea.name, email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: [V.coach], platformAdmin: false)
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists"], status: "active")
        return AppModel(ready: true, me: me, club: club)
    }

    private func members(_ n: Int, _ names: [String], present: Int, moved: [String] = []) -> [AttGroup.membersPayloadPayload] {
        names.enumerated().map { .init(id: u(n * 1000 + $0.offset), name: $0.element, present: $0.offset < present) }
            + moved.enumerated().map { .init(id: u(n * 1000 + 500 + $0.offset), name: $0.element, present: false, moved: true) }
    }

    private func group(_ n: Int, _ name: String, _ level: String, _ start: String?, _ end: String?, mine: Bool = false, _ names: [String], present: Int, moved: [String] = [],
                       leaders: [Schemas.AttendanceLeader] = [], prefilled: Bool = false, open: Int = 0, by: Schemas.PersonRef? = nil, empty: Bool = false) -> AttGroup {
        AttGroup(
            leaders: leaders, leadersPrefilled: prefilled, openSlots: open, group: .init(id: u(10 + n), name: name, level: level, training: .init(id: u(1), name: "Donnerstag Geräteturnen")),
            startTime: start, endTime: end, mine: mine, recordedBy: by, recordedAt: by == nil ? nil : at("15:10"), empty: empty, members: members(n, names, present: present, moved: moved)
        )
    }

    private var lead: Schemas.AttendanceLeader { .init(id: lea.id, name: lea.name, function: "leiter", until: "19:15") }

    private func groups(recorded: Bool) -> [AttGroup] {
        let by = recorded ? marco : nil
        return [
            group(1, "Gruppe A", "K3", "18:30", "20:30", mine: true, ["Anna", "Ben", "Carla", "David", "Elin", "Finn", "Greta"], present: recorded ? 5 : 0, moved: ["Hanna"],
                  leaders: recorded ? [lead] : [lead], prefilled: !recorded, open: recorded ? 0 : 1, by: by),
            group(2, "Gruppe B", "K4", "18:30", "20:30", ["Ida", "Jonas", "Kim", "Levi", "Mia"], present: 3, leaders: [.init(id: u(6), name: "Nina Muster", function: "leiter")], by: marco),
            group(3, "Gruppe C", "K5", "18:30", "20:30", ["Noel", "Olivia", "Pascal"], present: 0, by: marco, empty: true),
        ]
    }

    private func logEntries() -> [AttLog] {
        [
            .init(at: at("15:10"), by: marco, group: .init(id: u(11), name: "Gruppe A"), text: "x", entryKind: V.group, present: 5, leaderIds: [lea.id]),
            .init(at: at("13:30"), by: lea, group: .init(id: u(13), name: "Gruppe C"), text: "x", entryKind: V.group, present: 0, empty: true),
            .init(at: at("13:00"), by: lea, group: nil, text: "x", entryKind: V.drivers, driverIds: [lea.id]),
        ]
    }

    private func model(recorded: Bool = false, kind: AttendanceKind = V.Training, duration: Int? = nil, drivers: [Schemas.PersonRef] = [], log: [AttLog] = []) -> AnwesendModel {
        let m = AnwesendModel(loaded: AttendanceDay(date: day, kind: kind, durationMin: duration, recorded: recorded, drivers: drivers, groups: groups(recorded: recorded), log: log))
        m.fetchCalendar = false
        m.coaches = []
        m.people = [marco.id: marco.name, lea.id: lea.name]
        return m
    }

    func testLoaded() {
        let m = model(); m.onlyMine = false
        shoot(AnwesendView(app: app(), model: m), "anwesend", tall: 2300)
    }

    func testUnsaved() {
        let m = model(); m.onlyMine = false
        m.toggle(m.loaded!.groups[0], u(1000)); m.toggle(m.loaded!.groups[0], u(1001)); m.setLeaders(m.loaded!.groups[0], [lea.id])
        m.toggle(m.loaded!.groups[1], u(2003)) // Gruppe B: one more
        m.setKind(V.Trainingstag)
        shoot(AnwesendView(app: app(), model: m), "anwesend-ungespeichert", tall: 2500)
    }

    func testRecordedWithLog() {
        let m = model(recorded: true, kind: V.Wettkampf, duration: 90, drivers: [lea], log: logEntries())
        m.showLog = true
        m.notice = "Seit dem Laden geändert: Marco hat Gruppe B erfasst: 3 anwesend (16:12)"
        shoot(AnwesendView(app: app(), model: m), "anwesend-erfasst", tall: 2500)
    }

    func testPlannedAbsences() {
        var g = group(1, "Gruppe A", "K3", "18:30", "20:30", mine: true, ["Anna", "Ben", "Carla", "David"], present: 0)
        g.members[2].absence = V.A; g.members[3].absence = V.E
        let m = AnwesendModel(loaded: AttendanceDay(date: day, kind: V.Training, recorded: false, drivers: [], groups: [g], log: []))
        m.fetchCalendar = false; m.coaches = []
        m.setAll(m.loaded!.groups[0], true)
        XCTAssertEqual(3, m.present.count) // «Alle» leaves out who is announced as absent
        shoot(AnwesendView(app: app(), model: m), "anwesend-abgemeldet", tall: 900)
    }

    func testEmptyDay() {
        let m = AnwesendModel(loaded: AttendanceDay(date: "2026-11-25", kind: V.Training, recorded: false, drivers: [], groups: [], log: []))
        m.fetchCalendar = false
        m.recent = [CalDay(date: "2026-11-24", planned: 3, open: 1, recorded: 2)]
        shoot(AnwesendView(app: app(), model: m), "anwesend-leer")
    }

    func testError() {
        shoot(AnwesendView(app: app(), model: AnwesendModel(date: day, error: true)), "anwesend-fehler")
    }

    func testCalendar() {
        let m = model(); m.onlyMine = false; m.showCal = true
        m.cal = [
            "2026-11-03": CalDay(date: "2026-11-03", planned: 3, open: 0, recorded: 3), "2026-11-10": CalDay(date: "2026-11-10", planned: 3, open: 0, recorded: 3),
            "2026-11-19": CalDay(date: "2026-11-19", planned: 3, open: 2, recorded: 1), "2026-11-26": CalDay(date: "2026-11-26", planned: 3, open: 1, recorded: 2),
            "2026-11-30": CalDay(date: "2026-11-30", planned: 3, open: 3, recorded: 0),
        ]
        shoot(AnwesendView(app: app(), model: m), "anwesend-kalender", tall: 1500)
    }

    func testLargeText() {
        let m = model(); m.onlyMine = false
        shoot(AnwesendView(app: app(), model: m), "anwesend", a11y: true)
    }
}
