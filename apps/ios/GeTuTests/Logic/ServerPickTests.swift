import XCTest
@testable import GeTu

final class ServerPickTests: XCTestCase {
    func testPick() {
        XCTAssertEqual(Api.pick(api: "https://t", prod: "https://p", useProd: true).host, "p")
        XCTAssertEqual(Api.pick(api: "https://t", prod: "https://p", useProd: false).host, "t")
        XCTAssertEqual(Api.pick(api: "https://t", prod: "", useProd: true).host, "t")
    }
}
