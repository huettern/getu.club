import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/ClubsTest.kt.
final class ClubsTests: XCTestCase {
    func testLabelsRolesInAFixedOrder() {
        XCTAssertEqual("Leitung, Hauptleitung, Vereinsadmin", roleLabels([V.club_admin, V.coach, V.head_coach]))
        XCTAssertEqual("Turner:in", roleLabels([V.participant]))
        XCTAssertEqual("Leitung, Vereinsadmin, J+S-Coach", roleLabels([V.js_coach, V.coach, V.club_admin]))
    }

    func testMakesInitials() {
        XCTAssertEqual("TM", clubInitials("TV Musterdorf"))
        XCTAssertEqual("B", clubInitials("Beispielberg"))
    }
}
