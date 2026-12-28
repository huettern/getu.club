import XCTest
@testable import GeTu

// Same cases as apps/web/src/feedback.test.ts and the «sealed feedback» ones of apps/web/src/crypto/support.test.ts (the viewport width is already an Int).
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

    func testBuildBodyTrimsAndAddsThePageOnlyWhenTickedAndAvailable() throws {
        let page = Schemas.FeedbackPage(path: "/", title: "Start")
        let d = FeedbackDraft(text: " Es geht nicht ")
        let b = try buildBody(d, page, client)
        XCTAssertEqual(b.kind, V.bug)
        XCTAssertEqual(b.text, "Es geht nicht")
        XCTAssertEqual(b.page, page)
        XCTAssertEqual(b.client, client)
        var off = d; off.withPage = false
        XCTAssertNil(try buildBody(off, page, client).page)
        XCTAssertNil(try buildBody(d, nil, client).page)
    }

    /// `feedback` of crypto/vectors/v1/support.json: text, screenshot, wrong key.
    private func vectors() throws -> [[String: Any]] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "support", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try XCTUnwrap(root["feedback"] as? [[String: Any]])
    }

    private func hex(_ c: [String: Any], _ k: String) throws -> Bytes { try XCTUnwrap(Bytes(hex: XCTUnwrap(c[k] as? String))) }

    /// The reader of the spec, which the app does not have: nil for an unknown suite or another key.
    private func open(_ box: Bytes, _ c: [String: Any]) throws -> Bytes? {
        guard box.first == 1 else { return nil }
        return Keys.sodium.box.open(anonymousCipherText: Bytes(box.dropFirst()), recipientPublicKey: try hex(c, "feedback_x_pk"), recipientSecretKey: try hex(c, "feedback_x_sk"))
    }

    func testOpensTheVectorBoxesAndRefusesAnotherKeyOrSuite() throws {
        let v = try vectors()
        XCTAssertEqual(v.count, 3)
        for c in v {
            XCTAssertEqual(try open(try hex(c, "sealed"), c), c["fails"] as? Bool == true ? nil : try hex(c, "plaintext"), c["name"] as! String)
        }
        var other = try hex(v[0], "sealed"); other[0] = 2
        XCTAssertNil(try open(other, v[0]))
    }

    func testSendsNoPlaintextWhenTheKeyIsSet() throws {
        let v = try vectors()
        let text = try XCTUnwrap(v[0]["text"] as? String), pk = try XCTUnwrap(v[0]["feedback_x_pk"] as? String)
        let jpeg = Data("jpeg-bytes".utf8)
        let b = try buildBody(FeedbackDraft(text: text), nil, client, jpeg: jpeg, pk: pk)
        XCTAssertNil(b.text)
        XCTAssertNil(b.screenshot)
        XCTAssertEqual(try open(try XCTUnwrap(Bytes(b64u: XCTUnwrap(b.textSealed))), v[0]), Bytes(text.utf8))
        XCTAssertEqual(b.screenshotSealed?._type, "image/jpeg")
        XCTAssertEqual(try open(try XCTUnwrap(Bytes(b64u: XCTUnwrap(b.screenshotSealed?.data))), v[0]), Bytes(jpeg))
        XCTAssertNil(try buildBody(FeedbackDraft(text: text), nil, client, pk: pk).screenshotSealed)

        let plain = try buildBody(FeedbackDraft(text: text), nil, client, jpeg: jpeg)
        XCTAssertEqual(plain.text, text)
        XCTAssertEqual(plain.screenshot?.data, jpeg.base64EncodedString())
        XCTAssertNil(plain.textSealed)
        XCTAssertNil(plain.screenshotSealed)

        XCTAssertThrowsError(try buildBody(FeedbackDraft(text: text), nil, client, pk: "abc"))
    }

    /// The screenshot is opt-in, per sheet.
    @MainActor func testScreenshotIsOffByDefault() { XCTAssertFalse(FeedbackModel().withShot) }

    func testSendError429IsCalmAndRoundsUpToMinutes() { XCTAssertTrue(sendError(ApiError(status: 429, code: "rate_limited", retryAfter: 90)).contains("2 Min.")) }

    func testOtherErrorsKeepTheDraft() { XCTAssertTrue(sendError(NSError(domain: "x", code: 1)).contains("bleibt erhalten")) }
}
