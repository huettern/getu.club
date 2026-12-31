import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/StartLogicTest.kt (apps/web/src/startLogic.test.ts).
final class StartLogicTests: XCTestCase {
    private let me = u(99)
    private func slot(_ p: String? = nil) -> CoachSlot { mkSlot(1, 2, person: p.map { mkPerson($0, $0 == me ? "me" : "Marco") }) }
    private func g(_ id: Int, _ slots: CoachSlot...) -> GroupSession { mkGroup(id, [], slots: slots) }

    func testPhaseOfStartRunsEndIsOverOtherDays() {
        func p(_ d: String, _ t: String) -> Phase { phaseOf("2026-11-12", "18:00", "20:00", d, t) }
        XCTAssertEqual(.upcoming, p("2026-11-12", "17:59"))
        XCTAssertEqual(.running, p("2026-11-12", "18:00"))
        XCTAssertEqual(.running, p("2026-11-12", "19:59"))
        XCTAssertEqual(.over, p("2026-11-12", "20:00"))
        XCTAssertEqual(.upcoming, p("2026-11-11", "23:00"))
        XCTAssertEqual(.over, p("2026-11-13", "00:00"))
    }

    func testNextLabelByPhase() {
        XCTAssertEqual("Nächstes Training · heute", nextLabel(.upcoming, true, true))
        XCTAssertEqual("Nächstes Training", nextLabel(.upcoming, false, true))
        XCTAssertEqual("Läuft gerade", nextLabel(.running, true, true))
        XCTAssertEqual("Vorbei – Anwesenheit erfassen", nextLabel(.over, true, true))
        XCTAssertEqual("Vorbei", nextLabel(.over, true, false))
    }

    func testGroupGapsMineFirstWithinADateOnlyMineFilters() {
        func t(_ date: String, _ id: Int, _ mine: Bool?) -> Gap { Gap(mine: mine, date: date, group: mkPerson(u(id), "\(id)"), training: mkPerson(u(7), "t")) }
        let gaps = [t("2026-11-17", 2, false), t("2026-11-17", 1, true), t("2026-11-16", 2, nil)]
        let all = groupGaps(gaps, false)
        XCTAssertEqual(["2026-11-17", "2026-11-16"], all.map(\.0))
        XCTAssertEqual([[u(1), u(2)], [u(2)]], all.map { $0.1.map(\.group.id) })
        XCTAssertEqual([1], groupGaps(gaps, true).map { $0.1.count })
        XCTAssertEqual(["2026-11-17"], groupGaps(gaps, true).map(\.0))
    }

    func testTheLineOfAnOpenDay() {
        func day(_ planned: Int, _ open: Int) -> CalDay { CalDay(date: "2026-11-17", planned: planned, open: open, recorded: planned - open) }
        XCTAssertEqual("Liegt in den Weihnachtsferien", openNote("Weihnachtsferien", day(5, 5)))
        XCTAssertEqual("Berchtoldstag", openNote("Berchtoldstag", nil))
        XCTAssertEqual("4 andere Gruppen sind erfasst", openNote(nil, day(5, 1)))
        XCTAssertEqual("1 andere Gruppe ist erfasst", openNote(nil, day(2, 1)))
        XCTAssertNil(openNote(nil, day(2, 2)))
        XCTAssertNil(openNote(nil, nil))
        let w = dateWindows(["2026-03-05", "2026-01-01", "2026-03-03", "2026-03-04"])
        XCTAssertEqual(["2026-01-01", "2026-03-04"], w.map(\.from))
        XCTAssertEqual(["2026-03-03", "2026-05-04"], w.map(\.to))
    }

    func testHolidayLabelNeedsAKeinTrainingEntryForAllListedGroups() {
        let list = [1, 2].map { Gap(mine: nil, date: "2026-12-21", sessionId: u($0), startTime: "18:00", group: mkPerson(u($0), "G"), training: mkPerson(u(7), "Do")) }
        func label(noTraining: Bool = true, trainingId: String? = nil, facilityId: String? = nil, groups: [String] = []) -> String? {
            let c = Day.calendarPayloadPayload(id: u(9), label: "Ferien", noTraining: noTraining, trainingId: trainingId, facilityId: facilityId, groups: groups.map { .init(id: $0, name: "G") })
            return holidayLabel(mkDay("2026-12-21", [], calendar: [c]), list)
        }
        XCTAssertEqual("Ferien", label())
        XCTAssertEqual("Ferien", label(trainingId: u(7)))
        XCTAssertNil(holidayLabel(mkDay("2026-12-20", []), list))
        XCTAssertNil(label(noTraining: false))
        XCTAssertNil(label(groups: [u(1)]))
        XCTAssertNil(label(trainingId: u(8)))
        XCTAssertNil(label(facilityId: u(3)))
    }

    func testGapLineShowsTheStartTime() {
        let t = Gap(mine: nil, date: "2026-11-17", sessionId: u(9), startTime: "18:30", group: mkPerson(u(1), "G"), training: mkPerson(u(7), "Do"))
        XCTAssertEqual("Do · 18:30 · nicht erfasst", gapLine(t))
    }

    func testCoachPartsDuNamesOpenCountNone() {
        XCTAssertEqual(CoachParts(names: ["Du", "Marco"], open: 1), coachParts(g(1, slot(me), slot(u(5)), slot()), me))
        XCTAssertEqual(CoachParts(names: [], open: 0), coachParts(g(1), me))
    }

    func testStartGroupLabelNameAndLevel() {
        XCTAssertEqual("Tu 1 – K5", startGroupLabel("Tu 1", "K5"))
        XCTAssertEqual("Tu 1", startGroupLabel("Tu 1", ""))
    }

    func testSlotGroupsOneEntryPerConsecutiveTimeSlot() {
        let out = slotGroups([("18:00–20:00", "a"), ("18:00–20:00", "b"), ("20:00–21:00", "c")]) { $0.0 }
        XCTAssertEqual(["18:00–20:00", "20:00–21:00"], out.map(\.0))
        XCTAssertEqual([["a", "b"], ["c"]], out.map { $0.1.map(\.1) })
    }

    func testCanUndoOnlyMoreThan48HBeforeTheStart() {
        let now = "2026-11-10T18:00:00"
        XCTAssertTrue(canUndo("2026-11-12", "18:01", now: now))
        XCTAssertFalse(canUndo("2026-11-12", "18:00", now: now))
        XCTAssertFalse(canUndo("2026-11-11", "10:00", now: now))
    }
}
