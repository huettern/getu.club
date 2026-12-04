import XCTest
@testable import GeTu

// Same cases as apps/web/src/screenshot.test.ts.
final class ScreenshotTests: XCTestCase {
    func testFitsLongestSide() { XCTAssertTrue(fitSize(4000, 3000) == (1600, 1200)) }
    func testSmallImageUnchanged() { XCTAssertTrue(fitSize(1000, 500) == (1000, 500)) }
    func testPortraitFitsHeight() { XCTAssertTrue(fitSize(1200, 4000) == (480, 1600)) }
    func testExactlyMaxUnchanged() { XCTAssertTrue(fitSize(1600, 1600) == (1600, 1600)) }
}
