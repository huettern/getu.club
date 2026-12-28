import XCTest
@testable import GeTu

/// SEC-10: the session cookie at rest, and the move of a login made by an earlier build.
final class SessionStoreTests: XCTestCase {
    private func jar() -> HTTPCookieStorage { URLSessionConfiguration.ephemeral.httpCookieStorage! }
    private func cookie(_ value: String) -> HTTPCookie {
        HTTPCookie(properties: [.name: "session", .value: value, .path: "/", .domain: "example.invalid", .secure: "TRUE", .expires: Date(timeIntervalSinceNow: 3600)])!
    }

    override func setUp() { UserDefaults.standard.set(true, forKey: SessionStore.marker); SessionStore.clear() }
    override func tearDown() { SessionStore.clear() }

    func testAnExistingLoginMovesToTheKeychainAndSurvivesTheNextStart() throws {
        let old = jar(), first = jar()
        old.setCookie(cookie("abc"))
        SessionStore.load(into: first, from: old)
        XCTAssertEqual(first.cookies?.map(\.value), ["abc"])
        XCTAssertEqual(old.cookies?.count ?? 0, 0, "gone from the shared storage")
        let next = jar()
        SessionStore.load(into: next, from: old)
        XCTAssertEqual(next.cookies?.map(\.value), ["abc"])
        XCTAssertEqual(next.cookies?.first?.isSecure, true)
        XCTAssertNotNil(next.cookies?.first?.expiresDate)
        var out: CFTypeRef?
        let q: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "getu.session", kSecReturnAttributes: true]
        XCTAssertEqual(SecItemCopyMatching(q as CFDictionary, &out), errSecSuccess)
        XCTAssertEqual((out as? [String: Any])?[kSecAttrAccessible as String] as? String, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
    }

    func testAnEmptyStorageNeverDeletesAndAFreshInstallStartsLoggedOut() {
        let a = jar(); a.setCookie(cookie("abc")); SessionStore.save(a)
        SessionStore.save(jar())
        let b = jar(); SessionStore.load(into: b, from: jar())
        XCTAssertEqual(b.cookies?.count, 1)
        UserDefaults.standard.removeObject(forKey: SessionStore.marker) // the app was deleted and installed again
        let c = jar(); SessionStore.load(into: c, from: jar())
        XCTAssertEqual(c.cookies?.count ?? 0, 0)
    }
}
