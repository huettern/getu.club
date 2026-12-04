import XCTest
@testable import GeTu

// Same cases as apps/android/.../logic/FeaturesTest.kt.
final class FeaturesTests: XCTestCase {
    private typealias F = Components.Schemas.Feature
    private let all = F.allCases

    func testEverythingIsOnWhenAllFourAreSwitchedOn() { all.forEach { XCTAssertTrue(isOn(all, $0), "\($0)") } }

    func testASwitchedOffFeatureIsOff() {
        XCTAssertFalse(isOn([.trainingsplan, .attendance, .elements], .lists))
        XCTAssertTrue(isOn([.trainingsplan, .attendance, .elements], .elements))
    }

    func testAttendanceNeedsTheTrainingsplan() {
        XCTAssertFalse(isOn([.attendance, .elements, .lists], .attendance))
        XCTAssertTrue(isOn([.attendance, .trainingsplan], .attendance))
    }

    func testListsNeedTheElements() {
        XCTAssertFalse(isOn([.trainingsplan, .lists], .lists))
        XCTAssertTrue(isOn([.elements, .lists], .lists))
    }

    func testNothingIsOnWithoutFeatures() { all.forEach { XCTAssertFalse(isOn([], $0), "\($0)") } }
}
