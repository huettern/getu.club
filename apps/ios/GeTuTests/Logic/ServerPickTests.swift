import XCTest
@testable import GeTu

final class ServerPickTests: XCTestCase {
    /// No push registration and a separate device unlock slot only where the test app is switched to production.
    func testProdOnlyWhereTheAppCanSwitch() {
        XCTAssertTrue(Api.isProd(prod: "https://p", useProd: true))
        XCTAssertFalse(Api.isProd(prod: "https://p", useProd: false))
        XCTAssertFalse(Api.isProd(prod: "", useProd: true))
    }

    func testDeviceUnlockSlotPerServer() {
        XCTAssertEqual(DeviceKey.service(onProd: false), "device-unlock")
        XCTAssertEqual(DeviceKey.service(onProd: true), "device-unlock.prod")
    }

    func testPick() {
        XCTAssertEqual(Api.pick(api: "https://t", prod: "https://p", useProd: true).host, "p")
        XCTAssertEqual(Api.pick(api: "https://t", prod: "https://p", useProd: false).host, "t")
        XCTAssertEqual(Api.pick(api: "https://t", prod: "", useProd: true).host, "t")
    }
}
