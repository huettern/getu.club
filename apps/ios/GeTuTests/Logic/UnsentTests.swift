import XCTest
@testable import GeTu

/// The same id goes out until the request succeeds, so a repeated one creates nothing twice.
@MainActor
final class UnsentTests: XCTestCase {
    func testAnIdIsKeptUntilSuccessAndReplacedWhenTaken() async {
        var seen: [String] = []
        func send(_ error: ApiError?) async {
            _ = try? await Unsent.once("unsent-test", 1) { ids in seen += ids; if let error { throw error } }
        }
        await send(ApiError(status: 0, code: "network")); await send(ApiError(status: 409, code: "id_taken")); await send(nil); await send(nil)
        XCTAssertEqual(seen[0], seen[1])
        XCTAssertNotEqual(seen[1], seen[2])
        XCTAssertNotEqual(seen[2], seen[3])
    }
}
