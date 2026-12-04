import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/PeopleTest.kt.
final class PeopleTests: XCTestCase {
    private func p(_ login: LoginState?, _ has: Bool) -> Person { Person(id: "p", name: "P", roles: [.coach], section: .Tu, hasLogin: has, coachFunction: .leiter, loginState: login) }

    func testMapsTheSelectToRolesAndBack() {
        for r in UiRole.allCases { XCTAssertEqual(r, uiRole(r.roles)) }
        XCTAssertEqual([.coach, .head_coach], UiRole.head_coach.roles)
        XCTAssertEqual(.head_coach, uiRole([.head_coach]))
        XCTAssertEqual(.coach, uiRole([.gymnast]))
    }

    func testKeepsTheFlagsNextToTheRoleAndIgnoresJsCoachForTheRole() {
        XCTAssertEqual([.coach, .js_coach], rolesFor(.coach, gymnast: false, js: true))
        XCTAssertEqual([.coach, .head_coach, .club_admin, .gymnast, .js_coach], rolesFor(.club_admin, gymnast: true, js: true))
        XCTAssertEqual([.coach, .head_coach], rolesFor(.head_coach, gymnast: false, js: false))
        XCTAssertEqual(.coach, uiRole([.coach, .js_coach]))
        XCTAssertEqual([.leiter: "Leitung", .hilfsleiter: "Hilfsleitung"], FUNCTION_LABEL)
    }

    func testDerivesTheLoginStateFallingBackToHasLogin() {
        XCTAssertEqual(.locked, loginState(p(.locked, true)))
        XCTAssertEqual(.active, loginState(p(nil, true)))
        XCTAssertEqual(.none, loginState(p(nil, false)))
    }

    func testRoundsLockMinutesUp() {
        XCTAssertEqual(1, lockMinutes(1))
        XCTAssertEqual(2, lockMinutes(61))
        XCTAssertEqual(15, lockMinutes(900))
    }

    func testInviteLineJoinsOnlyTheKnownParts() {
        let f = { (s: String) in "<\(s)>" }
        XCTAssertEqual("Gesendet an a@b.ch am <T1> · Link gültig bis <T2>", inviteLine(("a@b.ch", "T1"), "T2", f))
        XCTAssertEqual("Link gültig bis <T2>", inviteLine(nil, "T2", f))
        XCTAssertEqual("", inviteLine(nil, nil, f))
    }
}
