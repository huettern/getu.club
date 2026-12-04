import XCTest
@testable import GeTu

// Same cases as apps/android/.../logic/DatesTest.kt (apps/web/src/dates.test.ts), plus PeopleTest's lockMinutes.
final class DatesTests: XCTestCase {
    func testDateHelpers() {
        XCTAssertEqual("2026-10-26", addDays("2026-10-25", 1)) // across the DST change
        XCTAssertEqual("2027-01-01", addDays("2026-12-31", 1))
        XCTAssertEqual("2026-11-09", mondayOf("2026-11-15")) // Sunday
        XCTAssertEqual("2026-11-09", mondayOf("2026-11-09"))
        XCTAssertEqual("Fr, 13. Nov.", formatDay("2026-11-13"))
        XCTAssertEqual("27.12.2026", formatDate("2026-12-27"))
    }

    func testSeasonEndIsTheNext31JulyWithinTheApiLimit() {
        XCTAssertEqual("2027-07-31", seasonEnd("2026-11-28", "2026-11-30"))
        XCTAssertEqual("2027-08-02", seasonEnd("2027-07-31", "2027-08-02")) // never before from
        XCTAssertEqual("2027-07-31", seasonEnd("2027-07-31", "2027-07-26")) // on the day itself
        XCTAssertEqual("2028-07-31", seasonEnd("2027-08-01", "2027-08-02"))
        XCTAssertEqual("2026-07-31", seasonEnd("2026-01-10", "2026-01-12"))
        XCTAssertEqual("2027-07-31", seasonEnd("2026-08-01", "2026-08-03"))
        XCTAssertEqual("2027-01-01", seasonEnd("2026-12-28", "2026-01-01")) // capped to 365 days after from
    }

    func testTrainingDatesKeepsPlannedDaysOnlyCapped() {
        func d(_ date: String, _ st: TrainingStatus...) -> Day { mkDay(date, st.map { mkSession(2, [], status: $0, date: "2026-11-09") }) }
        let days = [d("2026-11-09", .planned), d("2026-11-10"), d("2026-11-11", .cancelled), d("2026-11-13", .cancelled, .planned), d("2026-11-16", .planned)]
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

    // The clock helpers have no Kotlin case (java.time does the work there): Zurich wall time across the summer-time change.
    func testZurichClock() {
        let t = Date(timeIntervalSince1970: 1_793_000_000) // 2026-10-26T07:33:20Z, after the change on 2026-10-25
        XCTAssertEqual("2026-10-26T08:33:20", nowLocal(t))
        XCTAssertEqual("08:33", nowTime(t))
        XCTAssertEqual("2026-10-26", today(now: t))
    }
}
