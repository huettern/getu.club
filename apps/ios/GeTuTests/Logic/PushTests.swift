import XCTest
@testable import GeTu

final class PushTests: XCTestCase {
    func testTokenIsLowerCaseHex() { XCTAssertEqual(pushTokenHex(Data([0x00, 0xAB, 0x0f, 0xff])), "00ab0fff") }

    func testAttendanceGapOpensTheDate() {
        XCTAssertEqual(pushTarget(["kind": "attendance_gap", "date": "2026-11-20", "clubId": "x"]), .attendance(date: "2026-11-20"))
    }

    func testBadOrMissingDateIsIgnored() {
        XCTAssertNil(pushTarget(["kind": "attendance_gap"]))
        XCTAssertNil(pushTarget(["kind": "attendance_gap", "date": "20.11.2026"]))
    }

    func testOpenSlotsAndUnknownKinds() {
        XCTAssertEqual(pushTarget(["kind": "open_slots"]), .openSlots)
        XCTAssertNil(pushTarget(["kind": "other"]))
        XCTAssertNil(pushTarget([:]))
    }
}
