import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/ListEditTest.kt.
final class ListEditTests: XCTestCase {
    private func it(_ id: Int) -> ListItem { ListItem(element: CatElement(id: id, title: "", apparatus: nil, difficulty: nil, levels: [], groups: [], criteria: [], pictogram: nil, withdrawn: false)) }
    private func at(_ d: Int, _ h: Int, _ m: Int) -> Date {
        var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Europe/Zurich")!
        return c.date(from: DateComponents(year: 2026, month: 11, day: d, hour: h, minute: m))!
    }

    func testMovesAndStaysPutAtTheEdges() {
        XCTAssertEqual([2, 1, 3], move([1, 2, 3], 1, -1))
        XCTAssertEqual([1, 3, 2], move([1, 2, 3], 1, 1))
        // Arrays are values in Swift, so the check compares contents, not instances.
        XCTAssertEqual([1, 2], move([1, 2], 0, -1))
        XCTAssertEqual([1, 2], move([1, 2], 1, 1))
    }

    func testMarksTheSecondOccurrenceOnly() { XCTAssertEqual([2, 3], duplicates([it(5), it(7), it(5), it(5)]).sorted()) }

    func testValidates() {
        XCTAssertTrue(validate("routine", "x", nil, 0)!.contains("Gerät"))
        XCTAssertTrue(validate("list", " ", nil, 0)!.contains("Namen"))
        XCTAssertTrue(validate("list", "x", nil, 61)!.contains("60"))
        XCTAssertNil(validate("list", "x", nil, 0))
    }

    func testFormatsTime() {
        let now = at(16, 20, 0)
        XCTAssertEqual("heute 19:12", whenText(at(16, 19, 12), now: now))
        XCTAssertEqual("gestern 08:05", whenText(at(15, 8, 5), now: now))
        XCTAssertEqual("01.08.2026 08:05", whenText(ISO8601DateFormatter().date(from: "2026-08-01T08:05:00+02:00")!, now: now))
        XCTAssertEqual("Samstag, 1. August", formatHeading("2026-08-01"))
        XCTAssertEqual("03.11.2026 19:12", whenText(at(3, 19, 12), now: now))
    }
}
