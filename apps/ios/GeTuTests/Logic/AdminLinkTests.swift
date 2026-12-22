import XCTest
@testable import GeTu

// Same cases as the Admin row of the web «Mehr» (apps/web/src/App.tsx).
final class AdminLinkTests: XCTestCase {
    func testManagersAndJsCoachSeeAdmin() {
        for r in [V.head_coach, V.club_admin, V.js_coach] { XCTAssertTrue(showsAdmin([V.coach, r]), r) }
    }

    func testOthersDoNot() {
        XCTAssertFalse(showsAdmin([V.coach]))
        XCTAssertFalse(showsAdmin([V.participant]))
        XCTAssertFalse(showsAdmin([]))
    }

    func testUrlIsAdminUnderTheServerBase() {
        XCTAssertEqual("https://example.test/admin", adminURL(URL(string: "https://example.test")!).absoluteString)
        XCTAssertEqual("http://localhost:8080/admin", adminURL(URL(string: "http://localhost:8080/")!).absoluteString)
    }

    // Same cases as lowerRoles in the web (ADR 0022).
    func testLowerRoles() {
        XCTAssertEqual([V.head_coach, V.coach], lowerRoles([V.coach, V.club_admin]))
        XCTAssertEqual([V.coach], lowerRoles([V.head_coach]))
        XCTAssertEqual([], lowerRoles([V.coach, V.js_coach]))
        XCTAssertEqual([], lowerRoles([V.head_coach], acting: V.head_coach))
    }
}
