import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/PlanTableTest.kt (apps/web/src/planTable.test.ts). Its string ids become UUIDs via `u()`.
final class PlanTableTests: XCTestCase {
    private let me = u(99)

    private func g(_ id: Int, _ disciplines: [String], _ slotPerson: String? = nil, status: TrainingStatus = V.planned) -> GroupSession {
        mkGroup(id, disciplines, slots: [mkSlot(200 + id, 100 + id, person: slotPerson.map { mkPerson($0, "p") })], status: status)
    }
    private func sess(_ t: Int, _ groups: [GroupSession], status: TrainingStatus = V.planned, start: String = "18:00", end: String = "20:00") -> Session {
        mkSession(t, groups, status: status, start: start, end: end)
    }

    private lazy var days = [
        mkDay("2026-11-09", [sess(1, [g(1, ["BO", "SR"], me), g(2, [])]), sess(2, [g(3, ["SR"], nil, status: V.cancelled)])]),
        mkDay("2026-11-10", [], calendar: [mkNote("Ferien", true)]),
        mkDay("2026-11-11", [], calendar: [mkNote("Hinweis", false)]),
        mkDay("2026-11-16", [sess(1, [g(1, ["SR"])], status: V.cancelled)]),
    ]

    func testBuildTableColumnsCellsClosedDaysWeeks() {
        let t = buildTable(days, "2026-11-12")
        XCTAssertEqual(["T1", "T2"], t.trainings.map(\.name))
        XCTAssertEqual([["Tu 1", "Tu 2"], ["Tu 3"]], t.trainings.map { $0.groups.map(\.name) })
        XCTAssertEqual(["KW 46 · 9.–15. Nov. 2026", "KW 47 · 16.–22. Nov. 2026"], t.weeks.map(\.label))
        XCTAssertEqual(2, t.weeks[0].rows.count) // the note-only day has no row
        let (mon, tue) = (t.weeks[0].rows[0], t.weeks[0].rows[1])
        XCTAssertEqual(PlanCell.ok(["BO", "SR"]), mon.cells[u(1)])
        XCTAssertEqual(PlanCell.cancelled, mon.cells[u(3)])
        XCTAssertEqual("Ferien", tue.closed)
        XCTAssertEqual(PlanCell.cancelled, t.weeks[1].rows[0].cells[u(1)])
    }

    func testCalendarTextNoGroups() {
        XCTAssertEqual("Ferien", calendarText("Ferien", true, []))
        XCTAssertEqual("Hinweis", calendarText("Hinweis", false, []))
    }

    func testCalendarTextClosureWithGroups() { XCTAssertEqual("Ferien: kein Training für A, B", calendarText("Ferien", true, ["A", "B"])) }

    func testCalendarTextHintWithGroups() { XCTAssertEqual("Test (A, B)", calendarText("Test", false, ["A", "B"])) }

    func testNotesOnADayWithSessionsListClosuresOfSingleGroups() {
        var closure = mkNote("Lager", true)
        closure.groups = [.init(id: u(2), name: "Tu 2")]
        let day = mkDay("2026-11-09", [sess(1, [g(1, ["BO"])])], calendar: [closure, mkNote("Ferien", true), mkNote("Hinweis", false)])
        XCTAssertEqual(["Lager: kein Training für Tu 2", "Hinweis"], buildTable([day], "2026-11-12").weeks[0].rows[0].notes)
        let closed = buildTable([mkDay("2026-11-10", [], calendar: [closure])], "2026-11-12").weeks[0].rows[0]
        XCTAssertEqual("Lager: kein Training für Tu 2", closed.closed)
        XCTAssertEqual([], closed.notes)
    }

    func testClosedDayPrefersTheWholeDayEntry() {
        var group = mkNote("Lager", true)
        group.groups = [.init(id: u(2), name: "Tu 2")]
        let day = mkDay("2026-11-10", [], calendar: [group, mkNote("Schulferien", true)])
        XCTAssertEqual("Schulferien", buildTable([day], "2026-11-12").weeks[0].rows[0].closed)
    }

    func testFilterDaysByTrainingAndByOwnSlot() {
        XCTAssertEqual([u(2)], filterDays(days, u(2), me)[0].sessions.map(\.training.id))
        let mine = filterDays(days, "mine", me)
        XCTAssertEqual([u(1)], mine[0].sessions[0].groups.map(\.group.id))
        XCTAssertEqual(1, mine[0].sessions.count)
    }

    func testDayToggleTakesTheSessionsNotOverAndNeedsTwo() {
        let day = mkDay("2026-11-09", [sess(1, [], end: "12:00"), sess(2, [], status: V.cancelled), sess(3, [])])
        let t = dayToggle(day, now: "2026-11-09T13:00:00")
        XCTAssertEqual(V.cancelled, t?.status)
        XCTAssertEqual([u(303)], t?.sessions.map(\.id))
        let off = dayToggle(mkDay("2026-11-09", [sess(1, [], status: V.cancelled), sess(2, [], status: V.cancelled)]), now: "2026-11-09T13:00:00")
        XCTAssertEqual(V.planned, off?.status)
        XCTAssertEqual(2, off?.sessions.count)
        XCTAssertNil(dayToggle(day, now: "2026-11-09T20:00:00"))
        XCTAssertNil(dayToggle(mkDay("2026-11-09", [sess(1, [])]), now: "2026-11-09T13:00:00"))
    }

    func testBuildTableOrdersTrainingsByStartTimeThenName() {
        let late = sess(2, [g(3, ["SR"])])
        let early = sess(1, [g(1, ["BO"])], start: "17:15")
        XCTAssertEqual(["T1", "T2"], buildTable([mkDay("2026-11-09", [late, early])], "2026-11-12").trainings.map(\.name))
    }

    func testGroupsWithoutAnyApparatusPlanStayInTheTable() {
        XCTAssertEqual(["Tu 1", "Tu 2"], buildTable(days, "2026-11-12").trainings[0].groups.map(\.name))
        XCTAssertEqual(["Tu 2"], buildRotated([mkDay("2026-11-09", [sess(1, [g(2, [])])])], "2026-11-12", me).trainings[0].groups.map(\.name))
    }

    func testTableRangeSpansThisAndNextWeek() { XCTAssertEqual("KW 48–49 · 23. Nov.–6. Dez.", tableRange("2026-11-27")) }

    func testNamesCompareNumerically() { XCTAssertTrue(naturalCompare("Ti 2", "Ti 10") < 0) }

    func testBuildRotatedGroupsWithACellPerDateOwnGroupsTimeLabel() {
        let r = buildRotated(days, "2026-11-12", me)
        XCTAssertEqual([RotWeek(label: "KW 46", span: 2), RotWeek(label: "KW 47", span: 1)], r.weeks)
        XCTAssertEqual(["2026-11-09", "2026-11-10", "2026-11-16"], r.dates.map(\.date))
        XCTAssertEqual("Ferien", r.dates[1].closed)
        XCTAssertEqual(["T1", "T2"], r.trainings.map(\.name))
        XCTAssertEqual(["Mo 18:00–20:00", "Mo 18:00–20:00"], r.trainings.map(\.time))
        XCTAssertEqual([["Tu 1", "Tu 2"], ["Tu 3"]], r.trainings.map { $0.groups.map(\.name) })
        let tu1 = r.trainings[0].groups[0].cells
        XCTAssertEqual([PlanCell.ok(["BO", "SR"]), .none, .cancelled], tu1.map(\.cell))
        XCTAssertEqual(u(101), tu1[0].gsId)
        XCTAssertTrue(tu1[0].mine)
        XCTAssertEqual([[u(1)]], buildRotated(days, "2026-11-12", me, onlyMine: true).trainings.map { $0.groups.map(\.id) })
    }

    func testBuildRotatedDifferingWeekdaysShowTheWeekday() {
        let fri = sess(1, [g(1, ["BO"])], start: "17:15", end: "18:45")
        let r = buildRotated([mkDay("2026-11-09", [sess(1, [g(1, ["BO"])])]), mkDay("2026-11-13", [fri])], "2026-11-12", me)
        XCTAssertEqual("Mo 18:00–20:00 · Fr 17:15–18:45", r.trainings[0].time)
    }

    func testNextTrainingFirstOwnPlannedSessionFromToday() {
        let d = [
            mkDay("2026-11-09", [sess(1, [g(1, [], me)])]),
            mkDay("2026-11-16", [sess(1, [g(1, [], me, status: V.cancelled)])]),
            mkDay("2026-11-20", [sess(1, [g(1, [], me)])]),
        ]
        XCTAssertEqual("2026-11-20", nextTraining(d, "2026-11-12", me)?.day.date)
        XCTAssertEqual("2026-11-09", nextTraining(d, "2026-11-09", me)?.day.date)
        XCTAssertNil(nextTraining(d, "2026-11-12", u(97)))
    }

    func testCanTakeOpenSlotNoOwnSlotInAnOverlappingSessionThatDay() {
        let open = sess(1, [g(1, [])])
        let own = sess(2, [g(2, [], me)])
        let later = sess(3, [g(3, [], me)], start: "20:00", end: "21:00") // touches, does not overlap
        let gs = open.groups[0]
        XCTAssertTrue(canTake(mkDay("2026-11-09", [open]), open, gs, me))
        XCTAssertTrue(canTake(mkDay("2026-11-09", [open, later]), open, gs, me))
        XCTAssertFalse(canTake(mkDay("2026-11-09", [open, own]), open, gs, me))
        XCTAssertFalse(canTake(mkDay("2026-11-09", [sess(1, [g(1, [], me)])]), open, gs, me)) // same session
        XCTAssertTrue(canTake(mkDay("2026-11-09", [sess(1, [g(1, [], u(98))])]), open, open.groups[0], me))
        var taken = gs
        taken.slots[0].person = mkPerson(u(98), "x")
        XCTAssertFalse(canTake(mkDay("2026-11-09", [open]), open, taken, me)) // nothing open
    }

    func testNextTrainingDayFirstDateFromTodayWithAPlannedGroupNotCancelledEvenWithoutOwnSlot() {
        XCTAssertNil(nextTrainingDay(days, "2026-11-10")) // 16.11. is cancelled
        let r2 = nextTrainingDay(days, "2026-11-09")!
        XCTAssertEqual("2026-11-09", r2.day.date)
        XCTAssertEqual(["Tu 1", "Tu 2"], r2.rows.map(\.group.group.name))
        XCTAssertNil(nextTrainingDay(days, "2026-11-17"))
    }

    func testMyUpcomingOnlyOwnSessionsFromNowOn() {
        XCTAssertEqual(1, myUpcoming(days, "2026-11-09", me).count)
        XCTAssertEqual(0, myUpcoming(days, "2026-11-10", me).count)
    }

    func testApparatusNameKnowsTheSixCodesInAnyCaseAndNothingElse() {
        XCTAssertEqual(["Barren", "Reck", "Boden", "Schaukelringe", "Sprung", "Schulstufenbarren"], ["BA", "RE", "BO", "SR", "SP", "SSB"].map { apparatusName($0) })
        XCTAssertNil(apparatusName("K1-P"))
    }
}
