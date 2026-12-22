import SnapshotTesting
import SwiftUI
import XCTest
@testable import GeTu

/// Screen snapshots of the auth flow with injected state; the views themselves, not inside the TabView (it renders blank offscreen).
@MainActor
final class AuthSnapshotTests: XCTestCase {
    private let page = LoginPage(passwordResetEnabled: true, usernameLoginUntil: nil, privacyUrl: "https://example.org/datenschutz", env: "test")
    private func club(_ id: String, _ name: String, _ status: Schemas.ClubStatus = "active") -> Schemas.Club {
        .init(id: id, slug: id, name: name, hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists"], status: status)
    }
    private func me(email: String? = "lea@example.org", until: String? = "2099-12-31", verified: Bool = false) -> Schemas.Me {
        .init(id: "1", accountId: u(900), name: "Lea Muster", email: email, emailVerified: verified, usernameLoginUntil: until, roles: [V.coach], platformAdmin: false)
    }

    func testLogin() { shoot(LoginView(app: AppModel(ready: true, page: page)) {}, "login") }

    func testLoginError() {
        let m = LoginModel(); m.login = "lea@example.org"; m.password = "geheim"; m.error = "Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht."
        shoot(LoginView(app: AppModel(ready: true, page: page), model: m) {}, "login-error")
    }

    func testLoginLargestDynamicType() { shoot(LoginView(app: AppModel(ready: true, page: page)) {}, "login", a11y: true) }

    func testForgot() { shoot(NavigationStack { ForgotView(app: AppModel(ready: true, page: page)) {} }, "forgot") }

    func testForgotSent() {
        let m = ForgotModel(); m.sentTo = "lea@example.org"; m.sentAt = Int64(Date().timeIntervalSince1970 * 1000) - 120_000
        shoot(NavigationStack { ForgotView(app: AppModel(ready: true, page: page), model: m) {} }, "forgot-sent")
    }

    func testUnlock() { shoot(UnlockView(app: AppModel(ready: true, page: page, me: me())), "unlock") }

    func testUnlockSheetError() {
        let m = UnlockModel(); m.useSheet = true; m.error = keyError(KeyFailure.wrongSheet)
        shoot(UnlockView(app: AppModel(ready: true, page: page, me: me()), model: m), "unlock-sheet-error")
    }

    func testRecoverySheet() { shoot(RecoverySheetView(app: AppModel(ready: true, page: page, me: me()), text: "KYR2-QRZT-Q3YR-311J-Z27W-S853-Q1GS-G1CW-WMQJ-ENKY-93WN-8HCD-MNH0-88"), "recovery-sheet") }

    func testEmailStep() { shoot(EmailStepView(app: AppModel(ready: true, me: me(), club: club("c1", "TV Musterdorf"))), "email-step") }

    func testClubSelect() {
        let ms: [Schemas.Membership] = [
            .init(club: club("c1", "TV Musterdorf"), roles: [V.coach, V.head_coach], lastOpened: true),
            .init(club: club("c2", "TV Nachbardorf"), roles: [V.participant], lastOpened: false),
            .init(club: club("c3", "Turnverein Beispielberg", "suspended"), roles: [V.club_admin], lastOpened: false),
        ]
        shoot(ClubSelectView(app: AppModel(ready: true, me: me(verified: true)), model: ClubSelectModel(memberships: ms)), "club-select")
    }
}
