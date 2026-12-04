import XCTest
@testable import GeTu

// Same cases as apps/android/.../logic/MailTest.kt.
final class MailTests: XCTestCase {
    func testLinksOnlyPlainRelativePaths() {
        for p in ["/", "/ok?x=1", "/admin/verein"] { XCTAssertTrue(safePath(p), p) }
        for p in ["//evil.example", "javascript:x", "/a:b", "/a\\b", "https://x.ch/", "", nil, "/a\nb"] { XCTAssertFalse(safePath(p), p ?? "nil") }
    }

    func testShortensLongTextOnly() {
        XCTAssertEqual("kurz", shorten("kurz", 10))
        XCTAssertEqual("abcdefghij", shorten("abcdefghij", 10))
        XCTAssertEqual("abcdefghi…", shorten("abcdefghijk", 10))
    }

    private func fb(_ s: Components.Schemas.Feedback.statusPayload) -> Components.Schemas.Feedback {
        .init(id: UUID().uuidString, at: Date(timeIntervalSince1970: 1_767_225_600), kind: .bug, text: "x", client: .init(version: "1", userAgent: "ua", viewportWidth: 360), status: s, hasScreenshot: false)
    }

    func testCountsNewItems() {
        XCTAssertEqual(2, newCount([fb(.new), fb(.done), fb(.new)]))
        XCTAssertEqual(0, newCount([]))
    }

    private let fmt = { (d: Date) -> String in
        var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!
        return "<\(c.component(.year, from: d))>"
    }

    func testMailRowsShowDashesWhenNothingIsKnown() {
        let r = mailRows(.init(state: .off, sentToday: 0, dailyLimit: 300), fmt)
        XCTAssertEqual(["Anbieter", "Absender", "Heute versendet", "Letzter Fehler"], r.map(\.0))
        XCTAssertEqual(["–", "–", "0 von 300", "–"], r.map(\.1))
    }

    func testMailRowsShowHostAndLastError() {
        let r = mailRows(.init(state: .error, host: "smtp.x", from: "a@b.ch", sentToday: 12, dailyLimit: 300, lastError: .init(at: Date(timeIntervalSince1970: 1_767_225_600), text: "boom")), fmt)
        XCTAssertEqual("SMTP · smtp.x", r[0].1)
        XCTAssertEqual("<2026> · boom", r[3].1)
    }
}
