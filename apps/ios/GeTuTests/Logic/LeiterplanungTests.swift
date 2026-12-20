import XCTest
@testable import GeTu

// The cases of apps/android/app/src/test/java/ch/getu/app/logic/LeiterplanungTest.kt.
final class LeiterplanungTests: XCTestCase {
    func testHasEndedComparesTheEndTime() {
        XCTAssertTrue(hasEnded("2026-11-27", "20:00", now: "2026-11-27T20:00:00"))
        XCTAssertFalse(hasEnded("2026-11-27", "20:00", now: "2026-11-27T19:59:00"))
    }

    func testUntilWarningAndError() {
        XCTAssertEqual("Leitung nur bis 19:15", untilWarning("19:15", "20:00"))
        XCTAssertNil(untilWarning("20:00", "20:00"))
        XCTAssertNil(untilWarning(nil, "20:00"))
        XCTAssertNil(untilError("19:15", "18:00", "20:00"))
        XCTAssertEqual("Zwischen 18:00 und 20:00 Uhr.", untilError("18:00", "18:00", "20:00"))
        XCTAssertEqual("Zwischen 18:00 und 20:00 Uhr.", untilError("20:00", "18:00", "20:00"))
    }

    // No shared case: the time the picker opens on.
    func testUntilInitialIs15MinutesBeforeTheEnd() {
        XCTAssertEqual("19:45", untilInitial(nil, "20:00"))
        XCTAssertEqual("19:15", untilInitial("19:15", "20:00"))
    }
}

// The remaining cases of LeiterplanungTest.kt.
extension LeiterplanungTests {
    func testWeekLabelFollowsTheCalendarWeekNotTheSevenDayWindow() {
        XCTAssertEqual("Diese Woche", weekLabel("2026-11-27", "2026-11-27"))
        XCTAssertEqual("Nächste Woche", weekLabel("2026-11-30", "2026-11-27")) // KW 49
        XCTAssertEqual("KW 50", weekLabel("2026-12-07", "2026-11-27"))
    }

    func testConflictQuestion() { XCTAssertEqual("Du leitest gleichzeitig Ti 4 – trotzdem übernehmen?", conflictQuestion("Ti 4")) }

    func testCoLeadersLineNamesTheOtherLeaders() {
        func slot(_ n: String?) -> CoachSlot { mkSlot(1, 2, person: n.map { mkPerson(u(9), $0) }) }
        XCTAssertEqual("Mit Lea", coLeadersLine([slot("Lea"), slot(nil)]))
        XCTAssertEqual("Mit Lea, Ben", coLeadersLine([slot("Lea"), slot("Ben"), slot(nil)]))
        XCTAssertEqual("Sonst niemand eingeteilt", coLeadersLine([slot(nil)]))
    }

    func testOneDayInRangeIsOpenOnLoadAndAToggleFoldsIt() {
        XCTAssertEqual([true, false, false, true], [isOpen(1, false), isOpen(1, true), isOpen(5, false), isOpen(5, true)])
    }

    func testExpandAllUpToThreeDays() { XCTAssertEqual([true, true, false], [0, 3, 4].map(expandAll)) }
}
