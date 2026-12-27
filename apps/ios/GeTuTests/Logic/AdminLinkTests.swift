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

    func testSwitcherShowsForHeldAdminAndHeadCoachOnly() {
        for r in [V.club_admin, V.head_coach] { XCTAssertTrue(showsSwitcher([V.coach, r]), r) }
        XCTAssertFalse(showsSwitcher([V.coach, V.js_coach]))
        XCTAssertFalse(showsSwitcher([]))
    }
}
