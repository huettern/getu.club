import XCTest
@testable import GeTu

/// Start, session end and key loads without a server answer.
@MainActor
final class SessionTests: XCTestCase {
    private var saved: URLSession!
    private var savedKeys: KeyModel?

    override func setUp() {
        saved = Api.session; savedKeys = KeyModel.current
        let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [StubURLProtocol.self]
        Api.session = URLSession(configuration: c)
        StubURLProtocol.log = []; StubURLProtocol.handler = nil
        UserDefaults.standard.set(true, forKey: "getu.preloginSeen")
    }

    override func tearDown() {
        Api.session = saved; KeyModel.current = savedKeys; StubURLProtocol.handler = nil
        UserDefaults.standard.removeObject(forKey: "getu.preloginSeen")
    }

    private var me: Components.Schemas.Me { .init(id: u(98), accountId: u(900), name: "Lea", emailVerified: true, roles: [V.coach], platformAdmin: false) }
    private func club(_ n: Int) -> Components.Schemas.Club { .init(id: u(n), slug: "c", name: "TV Musterdorf", hasLogo: false, features: [], status: "active") }

    func testAStartWithoutAnAnswerIsOfflineNotLoggedOut() async {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 503) }
        let app = AppModel()
        await app.reconnect()
        XCTAssertTrue(app.offline); XCTAssertNil(app.me); XCTAssertFalse(app.expired)
        let body = #"{"id":"\#(u(98))","accountId":"\#(u(900))","name":"Lea","emailVerified":true,"roles":["coach"],"platformAdmin":false}"#
        StubURLProtocol.handler = { @Sendable _, path, _ in path.hasSuffix("/me") ? .init(body: Data(body.utf8)) : .init(status: 503) }
        await app.resume()
        XCTAssertFalse(app.offline); XCTAssertEqual(app.me?.id, u(98))
    }

    func testAnotherClubRegistersTheDeviceAgain() async throws {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 204) }
        var first = me; first.club = club(1)
        var second = me; second.club = club(2)
        let app = AppModel(ready: true, me: first, club: club(1))
        func registrations() -> Int { StubURLProtocol.log.filter { $0.method == "POST" && $0.path.hasSuffix("/me/devices") }.count }
        for (n, s) in [(1, first), (2, second)] {
            app.setMe(s)
            app.pushToken("abc")
            for _ in 0..<200 where registrations() < n { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(registrations(), n)
            try await Task.sleep(for: .milliseconds(100))
        }
    }

    func testAKeyLoadWithoutAnAnswerIsRetried() async {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 500) }
        let keys = KeyModel()
        await keys.restore(me)
        XCTAssertTrue(keys.restoreFailed); XCTAssertFalse(keys.locked)
        let row = #"{"suite":1,"xPk":"AA","sPk":"AA","sig":"AA","sealAmk":"AA","unlocks":[],"createdAt":"2026-01-01T00:00:00Z"}"#
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(body: Data(row.utf8)) }
        await keys.retry(me: me, club: club(1))
        XCTAssertTrue(keys.locked); XCTAssertFalse(keys.restoreFailed); XCTAssertEqual(keys.warning, "")
    }

    func testANewDayStartsAFreshAttendance() async {
        let app = AppModel(ready: true, me: me)
        let before = app.attendance
        await app.resume(now: app.day)
        XCTAssertTrue(app.attendance === before)
        await app.resume(now: "2000-01-01")
        XCTAssertFalse(app.attendance === before)
    }

    func testAnExpiredSessionKeepsUnsavedAttendanceForTheSamePersonAndClub() {
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        app.attendance = AnwesendModel(loaded: AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [], log: []))
        app.attendance.setKind(V.Lagertag)
        let edited = app.attendance
        app.sessionExpired(); app.sessionExpired()
        XCTAssertTrue(app.expired); XCTAssertFalse(app.attendance === edited)
        app.setMe(s)
        XCTAssertFalse(app.expired); XCTAssertTrue(app.attendance === edited)
        app.sessionExpired()
        var other = s; other.id = u(97)
        app.setMe(other)
        XCTAssertFalse(app.attendance === edited)
    }

    func testADraftMadeWhileActingIsNotGivenToThePersonThemselves() {
        var own = me; own.club = club(1)
        var acting = own; acting.actingBy = .init(id: u(99), name: "Nora")
        let app = AppModel(ready: true, me: acting, club: club(1))
        app.attendance = AnwesendModel(loaded: AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [], log: []))
        app.attendance.setKind(V.Lagertag)
        let edited = app.attendance
        app.sessionExpired()
        app.setMe(own)
        XCTAssertFalse(app.attendance === edited)
    }

    func testAColdStartSaysTheSessionEndedOnlyWhereOneWasStored() async {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 401, body: Data(#"{"code":"unauthenticated"}"#.utf8)) }
        Api.forgetSession()
        let first = AppModel()
        await first.reconnect()
        XCTAssertFalse(first.expired); XCTAssertFalse(first.offline)
        HTTPCookieStorage.shared.setCookie(HTTPCookie(properties: [.name: "session", .value: "x", .path: "/", .domain: Api.baseURL.host()!])!)
        defer { Api.forgetSession() }
        let app = AppModel()
        await app.reconnect()
        XCTAssertTrue(app.expired); XCTAssertNil(app.me)
    }

    func testFeedbackIsAboutTheTabLeftForMehr() {
        let app = AppModel(ready: true, me: me)
        app.tab = .plan; app.tab = .mehr
        XCTAssertEqual(app.feedbackFrom?.path, "/plan")
        XCTAssertNotNil(PAGE_TITLES["/plan"])
    }

    func testReturnWithAnEmptyPasswordSendsNothing() {
        let m = LoginModel(); m.login = "lea@example.org"
        m.submit(AppModel(ready: true))
        XCTAssertFalse(m.busy)
    }

    func testNothingIsCachedOnDisk() {
        XCTAssertNil(saved.configuration.urlCache)
        XCTAssertFalse(PrintPage().web.configuration.websiteDataStore.isPersistent)
        XCTAssertEqual(helpURL(URL(string: "https://example.org")!).absoluteString, "https://example.org/hilfe/")
    }
}
