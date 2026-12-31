import XCTest
@testable import GeTu

// The cases of apps/android/app/src/test/java/ch/getu/app/logic/AvailabilityTest.kt (same as apps/web/src/availability.test.ts).
final class AvailabilityTests: XCTestCase {
    func testNextAnswerTappingTheSelectedOneClears() {
        XCTAssertNil(nextAnswer(V.A, V.A))
        XCTAssertEqual(V.E, nextAnswer(V.A, V.E))
        XCTAssertEqual(V.P, nextAnswer(nil, V.P))
    }

    func testRangeErrorAndMessage() {
        XCTAssertEqual("Wähle Von und Bis.", rangeError("", "2026-12-01"))
        XCTAssertEqual("Bis liegt vor Von.", rangeError("2026-12-02", "2026-12-01"))
        XCTAssertNil(rangeError("2026-12-01", "2026-12-01"))
        XCTAssertNil(rangeError("2026-01-01", "2027-01-01"))
        XCTAssertEqual("Höchstens 366 Tage.", rangeError("2026-01-01", "2027-01-02"))
        XCTAssertEqual("Abwesend gesetzt für 1 Tag. 1 Training freigegeben.", rangeMessage(1, 1))
        XCTAssertEqual("Abwesend gesetzt für 14 Tage. 0 Trainings freigegeben.", rangeMessage(14, 0))
    }

    func testDeadlineTodayMarksAReleaseDeadlineThatFallsOnToday() {
        XCTAssertEqual("heute bis 18:00", deadlineToday("2026-11-30", "18:00", "2026-11-28"))
        XCTAssertNil(deadlineToday("2026-12-01", "18:00", "2026-11-28"))
        XCTAssertNil(deadlineToday("2026-11-29", "18:00", "2026-11-28"))
    }

    func testLedGroupsAssignedInAPlannedGroupSessionOfTheDay() {
        let me = u(1)
        func day(_ st: TrainingStatus, _ gst: TrainingStatus, _ id: String) -> Day {
            mkDay("2026-11-09", [mkSession(7, [mkGroup(3, [], slots: [mkSlot(4, 2, person: mkPerson(id, "p")), mkSlot(5, 2)], status: gst)], status: st)])
        }
        let name = day(V.planned, V.planned, me).sessions[0].groups[0].group.name
        XCTAssertEqual([name], ledGroups(day(V.planned, V.planned, me), me))
        XCTAssertEqual([], ledGroups(day(V.planned, V.planned, u(9)), me))
        XCTAssertEqual([], ledGroups(day(V.cancelled, V.planned, me), me))
        XCTAssertEqual([], ledGroups(day(V.planned, V.cancelled, me), me))
        XCTAssertEqual([], ledGroups(nil, me))
    }

    func testTheWarningBeforeAndTheNoteAfterGivingASlotUp() {
        XCTAssertEqual("Du leitest Tu 1. Der Platz wird frei.", releaseQuestion(["Tu 1"]))
        XCTAssertEqual("Du leitest Tu 1, Tu 2. Die Plätze werden frei.", releaseQuestion(["Tu 1", "Tu 2"]))
        XCTAssertEqual("Tu 1 ist wieder offen", reopenedText(["Tu 1"]))
        XCTAssertEqual("Tu 1, Tu 2 sind wieder offen", reopenedText(["Tu 1", "Tu 2"]))
    }
}
