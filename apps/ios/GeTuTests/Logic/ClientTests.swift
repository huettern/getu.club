import XCTest
@testable import GeTu

@MainActor
final class ClientTests: XCTestCase {
    func testA426ProblemSetsOutdated() async throws {
        let app = AppModel()
        await app.start()
        XCTAssertFalse(app.outdated)
        _ = Api.problem(status: 426, Data(#"{"code":"client_outdated"}"#.utf8))
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(app.outdated)
    }

    func testClientHeaderNamesTheAppVersion() {
        XCTAssertTrue(Api.clientHeader.hasPrefix("ios/"))
        XCTAssertNotEqual("ios/0", Api.clientHeader)
    }

    func testBundledManifestHasSixResourceCodes() {
        XCTAssertEqual(["BA", "RE", "BO", "SSB", "SR", "SP"], RESOURCE_TYPES.map(\.code))
        XCTAssertEqual("Schaukelringe", resourceName("SR"))
    }
}
