import XCTest
@testable import GeTu

// Same cases as apps/android/app/src/test/java/ch/getu/app/logic/FeaturesTest.kt.
final class FeaturesTests: XCTestCase {
    private typealias F = String
    private let all = ["trainingsplan", "attendance", "elements", "lists"]

    func testEverythingIsOnWhenAllFourAreSwitchedOn() { all.forEach { XCTAssertTrue(isOn(all, $0), "\($0)") } }

    func testASwitchedOffFeatureIsOff() {
        XCTAssertFalse(isOn([V.trainingsplan, V.attendance, V.elements], V.lists))
        XCTAssertTrue(isOn([V.trainingsplan, V.attendance, V.elements], V.elements))
    }

    func testAttendanceNeedsTheTrainingsplan() {
        XCTAssertFalse(isOn([V.attendance, V.elements, V.lists], V.attendance))
        XCTAssertTrue(isOn([V.attendance, V.trainingsplan], V.attendance))
    }

    func testListsNeedTheElements() {
        XCTAssertFalse(isOn([V.trainingsplan, V.lists], V.lists))
        XCTAssertTrue(isOn([V.elements, V.lists], V.lists))
    }

    func testNothingIsOnWithoutFeatures() { all.forEach { XCTAssertFalse(isOn([], $0), "\($0)") } }
}
