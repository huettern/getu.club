import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/CalendarTest.kt.
final class CalendarTests: XCTestCase {
    private let t = "t1", h = "h2"

    func testScopeEncodingRoundTripsAndClearsTheOtherId() {
        for v in ["all", "t:\(t)", "h:\(h)"] { let b = scopeBody(v); XCTAssertEqual(v, scopeValue(b.0, b.1)) }
        XCTAssertEqual(nil, scopeBody("h:\(h)").0)
        XCTAssertEqual(h, scopeBody("h:\(h)").1)
        XCTAssertEqual(nil, scopeBody("all").0)
        XCTAssertEqual(nil, scopeBody("all").1)
    }

    func testPeriodAndKindFilters() {
        func e(_ to: String, _ kind: CalendarKind) -> CalendarEntry { CalendarEntry(id: t, from: to, to: to, label: "", noTraining: false, trainingId: nil, hallId: nil, kind: kind) }
        let l = [e("2026-01-01", .event), e("2026-06-01", .event), e("2026-06-02", .hall_closed)]
        XCTAssertEqual(2, filterEntries(l, .upcoming, nil, "2026-06-01").count)
        XCTAssertEqual(1, filterEntries(l, .past, nil, "2026-06-01").count)
        XCTAssertEqual(1, filterEntries(l, .all, .hall_closed, "2026-06-01").count)
    }

    func testHolidaysDefaultToNoTraining() {
        XCTAssertTrue(defaultNoTraining(.school_holidays))
        XCTAssertTrue(defaultNoTraining(.public_holiday))
        XCTAssertFalse(defaultNoTraining(.event))
    }
}
