import XCTest
@testable import GeTu

// Same cases as apps/web/src/feedback.test.ts (the viewport width is already an Int).
final class FeedbackTests: XCTestCase {
    private let client = Schemas.FeedbackClient(version: "dev", userAgent: "UA", viewportWidth: 390)

    func testValidPathAcceptsRelativeAppPaths() { XCTAssertTrue(validPath("/trainingsplan?woche=48")) }

    func testValidPathRejects() {
        for p in ["//evil.com", "https://x", "/a:b", "/a\\b", "/a\nb", "/a\n", "x", "/" + String(repeating: "a", count: 500)] { XCTAssertFalse(validPath(p), p) }
    }

    func testCapturePageJoinsPathAndQueryAndTidiesTheTitle() {
        XCTAssertEqual(capturePage("/anwesenheit", "?d=1", "  Anwesenheit \n Fr "), .init(path: "/anwesenheit?d=1", title: "Anwesenheit Fr"))
    }

    func testCapturePageTitleMayBeMissingIsCutAt200() {
        XCTAssertEqual(capturePage("/", "", nil), .init(path: "/", title: ""))
        XCTAssertEqual(capturePage("/", "", String(repeating: "x", count: 300))!.title.count, 200)
    }

    func testCapturePageCutsALongPathAt500AndDropsOneTheApiWouldRefuse() {
        XCTAssertEqual(capturePage("/", "?" + String(repeating: "a", count: 600), "")!.path.count, 500)
        XCTAssertNil(capturePage("/", "?u=http://x", ""))
    }

    func testTextErrorCountsTheTrimmedText() {
        XCTAssertNotEqual(textError("  abcd  "), "")
        XCTAssertEqual(textError("  abcde "), "")
        XCTAssertNotEqual(textError(String(repeating: "a", count: 5001)), "")
    }

    func testBuildBodyTrimsAndAddsThePageOnlyWhenTickedAndAvailable() {
        let page = Schemas.FeedbackPage(path: "/", title: "Start")
        let d = FeedbackDraft(text: " Es geht nicht ")
        let b = buildBody(d, page, client)
        XCTAssertEqual(b.kind, V.bug)
        XCTAssertEqual(b.text, "Es geht nicht")
        XCTAssertEqual(b.page, page)
        XCTAssertEqual(b.client, client)
        var off = d; off.withPage = false
        XCTAssertNil(buildBody(off, page, client).page)
        XCTAssertNil(buildBody(d, nil, client).page)
    }

    func testSendError429IsCalmAndRoundsUpToMinutes() { XCTAssertTrue(sendError(ApiError(status: 429, code: "rate_limited", retryAfter: 90)).contains("2 Min.")) }

    func testOtherErrorsKeepTheDraft() { XCTAssertTrue(sendError(NSError(domain: "x", code: 1)).contains("bleibt erhalten")) }
}
