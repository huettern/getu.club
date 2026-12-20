import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/RoutineCheckTest.kt; they need the real catalogue (seed/stv-elements/elements.json) and are skipped without it.
final class RoutineCheckTests: XCTestCase {
    private let all = testCatalogue().map { Dictionary(uniqueKeysWithValues: $0.map { ($0.id, $0) }) }
    private func run(_ app: String, _ cat: String, _ ids: [Int]) throws -> RoutineCheck { try checkRoutine(app, cat, ids, XCTUnwrap(all, "seed/stv-elements/elements.json missing")) }
    private func find(_ r: RoutineCheck, _ re: String) -> Check { r.checks.first { $0.label.range(of: re, options: .regularExpression) != nil }! }
    override func setUpWithError() throws { try XCTSkipIf(all == nil, "catalogue missing") }

    func testBodenK5IsAllMet() throws {
        let r = try run("BO", "K5", [2, 16, 38, 5, 12, 70])
        XCTAssertEqual([], r.checks.filter { $0.status != .ok && $0.status != .check })
        XCTAssertEqual(0.0, r.totalDeduction, accuracy: 0)
    }

    func testBodenK6WithABasiselement() throws {
        let r = try run("BO", "K6", [2, 16, 38, 5, 12, 70, 123])
        let b = find(r, "Basiselement")
        XCTAssertEqual(.miss, b.status); XCTAssertEqual(1.2, b.deduction!, accuracy: 1e-9); XCTAssertEqual("3.1.1", b.section)
        let k = find(r, "4× SW5–7")
        XCTAssertEqual(.miss, k.status); XCTAssertEqual(0.6, k.deduction!, accuracy: 1e-9)
    }

    func testBodenK4CountsPflichtAndWahl() throws {
        let r = try run("BO", "K4", [85, 16, 38, 15, 67, 70])
        let p = find(r, "Pflichtelemente")
        XCTAssertEqual(.miss, p.status); XCTAssertEqual("Pflichtelemente: 0 von 2", p.label); XCTAssertEqual(2.4, p.deduction!, accuracy: 1e-9)
        XCTAssertEqual(.ok, find(r, "Wahlelemente").status)
    }

    func testBarrenK5HasHalteelementAndAbgang() throws {
        let r = try run("BA", "K5", [611, 612, 614, 735, 765, 657])
        XCTAssertEqual(.ok, find(r, "Halteelement").status)
        XCTAssertEqual(.ok, find(r, "Abgang").status)
    }

    func testSprungK6WithTheSameJumpTwice() throws {
        let r = try run("SP", "K6", [379, 379])
        XCTAssertEqual(.miss, find(r, "doppelt").status) // repeated element, STV Weisungen 2.11.1.3
        let g = find(r, "Beide Sprünge gleich")
        XCTAssertEqual(.miss, g.status); XCTAssertEqual(3.0, g.deduction!, accuracy: 1e-9)
        XCTAssertEqual(3.0, r.totalDeduction, accuracy: 1e-9)
    }

    func testRingeK2IsOnlyAPflichtuebungSsbIsNotRegulated() throws {
        let r = try run("SR", "K2", [])
        XCTAssertEqual("Pflichtübung", r.format)
        XCTAssertEqual(1, r.checks.count)
        XCTAssertEqual("Nicht geregelt", try run("SSB", "K5", []).format)
        XCTAssertTrue(try run("SSB", "K5", []).checks[0].label.contains("nicht geregelt"))
    }
}
