import XCTest
@testable import GeTu

final class GroupColorTests: XCTestCase {
    func testKeysUseTheirTokens() {
        for k in ["violet", "olive", "stone", "wood"] {
            XCTAssertEqual(groupColor(k), Tok.hex["group-\(k)"])
        }
    }

    func testFreeColourIsUsedAsIs() {
        XCTAssertEqual(groupColor("#a1b2c3"), 0xa1b2c3)
    }

    func testAnythingElseHasNoColour() {
        for v in [nil, "", "plum", "Violet", "#A1B2C3", "#fff", "#a1b2c3\n", "#a1b2c3\r", "#١٢٣٤٥٦", " #a1b2c3", "#a1b2c", "#a1b2c34", "#g1b2c3", "red; background:url(x)"] as [String?] { XCTAssertNil(groupColor(v), v ?? "nil") }
    }

    func testPlanTableCarriesTheGroupColour() {
        var g = mkGroup(1, [], slots: [])
        g.group.color = "olive"
        let t = buildTable([mkDay("2026-11-09", [mkSession(1, [g])])], "2026-11-09")
        XCTAssertEqual(t.trainings.first?.groups.first?.color, "olive")
    }
}
