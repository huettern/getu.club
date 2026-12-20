import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/EmailStepTest.kt.
final class EmailStepTests: XCTestCase {
    private let until = "2026-12-27"
    private func needs(_ d: Dismissal?, _ today: String, verified: Bool = false, u: String? = "2026-12-27") -> Bool {
        needsEmailStep(emailVerified: verified, usernameLoginUntil: u, dismissed: d, today: today)
    }

    func testNeverForAVerifiedEmail() { XCTAssertFalse(needs(nil, "2026-11-16", verified: true)) }

    func testAsksAnUnverifiedPersonUntilDismissed() {
        XCTAssertTrue(needs(nil, "2026-11-16"))
        XCTAssertFalse(needs(.later, "2026-11-16"))
    }

    func testLaterEndsWithTheDeadlineAndTheLastDayStillCounts() {
        XCTAssertFalse(needs(.later, "2026-12-27"))
        XCTAssertTrue(needs(.later, "2026-12-28"))
        XCTAssertTrue(needs(.later, "2026-11-16", u: nil))
    }

    func testSentAlwaysLetsThePersonOn() { XCTAssertFalse(needs(.sent, "2027-03-01")) }

    func testDeadlineOpen() {
        XCTAssertFalse(deadlineOpen(nil, "2026-11-16"))
        XCTAssertTrue(deadlineOpen("2026-11-16", "2026-11-16"))
    }

    func testResendCountsDownAndStopsAtZero() {
        XCTAssertEqual(60, resendLeft(0, 0))
        XCTAssertEqual(60, resendLeft(0, 1))
        XCTAssertEqual(59, resendLeft(0, 1001))
        XCTAssertEqual(0, resendLeft(0, 60000))
        XCTAssertEqual(0, resendLeft(0, 90000))
        XCTAssertEqual(60, resendLeft(5000, 0)) // clock skew never exceeds the cooldown
    }

    func testLabels() {
        XCTAssertEqual("Erneut senden in 42 s", resendLabel(42))
        XCTAssertEqual("Erneut senden", resendLabel(0))
    }

    func testRateLimitText() {
        XCTAssertTrue(waitText(30).contains("30 Sekunden"))
        XCTAssertTrue(waitText().contains("60 Sekunden"))
    }

    func testBannerNamesTheFirstDayWithoutUsernameLogin() {
        XCTAssertEqual("Ab 28.12.2026 ist die Anmeldung nur noch mit E-Mail möglich.", bannerText("2026-12-27", "2026-11-16"))
    }

    func testBannerAfterTheDeadline() {
        XCTAssertEqual("Die Anmeldung ist nur noch mit E-Mail möglich.", bannerText("2026-11-01", "2026-11-16"))
    }
}
