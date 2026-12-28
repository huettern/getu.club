import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/DatesTest.kt (apps/web/src/dates.test.ts), plus the lockMinutes cases of apps/web/src/people.test.ts.
final class DatesTests: XCTestCase {
    func testDateHelpers() {
        XCTAssertEqual("2026-10-26", addDays("2026-10-25", 1)) // across the DST change
        XCTAssertEqual("2027-01-01", addDays("2026-12-31", 1))
        XCTAssertEqual("2026-11-09", mondayOf("2026-11-15")) // Sunday
        XCTAssertEqual("2026-11-09", mondayOf("2026-11-09"))
        XCTAssertEqual("Fr, 13. Nov.", formatDay("2026-11-13"))
        XCTAssertEqual("27.12.2026", formatDate("2026-12-27"))
    }

    func testTrainingDatesKeepsPlannedDaysOnlyCapped() {
        func d(_ date: String, _ st: TrainingStatus...) -> Day { mkDay(date, st.map { mkSession(2, [], status: $0, date: "2026-11-09") }) }
        let days = [d("2026-11-09", V.planned), d("2026-11-10"), d("2026-11-11", V.cancelled), d("2026-11-13", V.cancelled, V.planned), d("2026-11-16", V.planned)]
        XCTAssertEqual(["2026-11-09", "2026-11-13", "2026-11-16"], trainingDates(days, 8))
        XCTAssertEqual(["2026-11-09", "2026-11-13"], trainingDates(days, 2))
        XCTAssertEqual([], trainingDates([], 8))
    }

    func testGroupByDateKeepsOrder() {
        let g = groupByDate(["a", "b", "a"]) { $0 }
        XCTAssertEqual(["a", "b"], g.map(\.0))
        XCTAssertEqual([["a", "a"], ["b"]], g.map(\.1))
    }

    func testIsoWeekAndRange() {
        XCTAssertEqual(46, isoWeek("2026-11-09"))
        XCTAssertEqual(53, isoWeek("2027-01-01"))
        XCTAssertEqual("9.–15. Nov. 2026", formatWeek("2026-11-09"))
        XCTAssertEqual("30. Nov.–6. Dez. 2026", formatWeek("2026-11-30"))
        XCTAssertEqual("28. Dez. 2026–3. Jan. 2027", formatWeek("2026-12-28"))
    }

    func testReleaseDeadlineIs48HoursBeforeTheStart() {
        XCTAssertEqual("Mi, 11. Nov., 18:00", releaseDeadline("2026-11-13", "18:00"))
        XCTAssertTrue(canRelease("2026-11-13", "18:00", now: "2026-11-11T17:59:00"))
        XCTAssertFalse(canRelease("2026-11-13", "18:00", now: "2026-11-11T18:01:00"))
        // The clocks go forward in the night to 28 March 2027: 48 real hours reach one hour further back.
        XCTAssertEqual("Sa, 27. März, 17:00", releaseDeadline("2027-03-29", "18:00"))
        XCTAssertFalse(canRelease("2027-03-29", "18:00", now: "2027-03-27T17:30:00"))
        XCTAssertEqual("heute bis 17:00", deadlineToday("2027-03-29", "18:00", "2027-03-27"))
    }

    func testFoldDates7DaysOpen7FoldedRestLater() {
        let f = foldDates(["2026-11-12", "2026-11-18", "2026-11-19", "2026-11-25", "2026-11-26", "2027-01-05"], "2026-11-12")
        XCTAssertEqual(Folded(open: ["2026-11-12", "2026-11-18"], next: ["2026-11-19", "2026-11-25"], later: ["2026-11-26", "2027-01-05"]), f)
    }

    func testLockMinutesRoundsUpToAtLeastOne() {
        XCTAssertEqual(1, lockMinutes(1))
        XCTAssertEqual(2, lockMinutes(61))
        XCTAssertEqual(15, lockMinutes(900))
    }

    // Checks Zurich wall time after the summer-time change.
    func testZurichClock() {
        let t = Date(timeIntervalSince1970: 1_793_000_000) // 2026-10-26T07:33:20Z, after the change on 2026-10-25
        XCTAssertEqual("2026-10-26T08:33:20", nowLocal(t))
        XCTAssertEqual("08:33", nowTime(t))
        XCTAssertEqual("2026-10-26", today(now: t))
    }
}
