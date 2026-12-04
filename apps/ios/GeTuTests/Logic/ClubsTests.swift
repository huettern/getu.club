import XCTest
@testable import GeTu

// Same cases as apps/android/.../logic/ClubsTest.kt.
final class ClubsTests: XCTestCase {
    func testLabelsRolesInAFixedOrder() {
        XCTAssertEqual("Leitung, Hauptleitung, Vereinsadmin", roleLabels([.club_admin, .coach, .head_coach]))
        XCTAssertEqual("Turner:in", roleLabels([.gymnast]))
        XCTAssertEqual("Leitung, Vereinsadmin, J+S-Coach", roleLabels([.js_coach, .coach, .club_admin]))
    }

    func testMakesInitials() {
        XCTAssertEqual("TM", clubInitials("TV Musterdorf"))
        XCTAssertEqual("B", clubInitials("Beispielberg"))
    }

    func testChecksTheLogoFile() {
        XCTAssertEqual("", logoProblem("image/png", 1000))
        XCTAssertNotEqual("", logoProblem("image/gif", 1000))
        XCTAssertNotEqual("", logoProblem("image/svg+xml", 1024 * 1024 + 1))
    }
}
