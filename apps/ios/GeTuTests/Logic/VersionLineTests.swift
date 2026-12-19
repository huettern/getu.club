import XCTest
@testable import GeTu

final class VersionLineTests: XCTestCase {
    func testBothKnown() { XCTAssertEqual(versionLine(app: "1.2", server: "0.9.1"), "App 1.2 · Server 0.9.1 · API v2") }
    func testServerUnknownShowsDash() { XCTAssertEqual(versionLine(app: "1.2", server: nil), "App 1.2 · Server – · API v2") }
}
