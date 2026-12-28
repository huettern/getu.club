import XCTest
@testable import GeTu

/// Acting as a role or a person (ADR 0025).
@MainActor
final class ActingTests: XCTestCase {
    private var saved: URLSession!
    private var savedKeys: KeyModel?

    override func setUp() {
        saved = Api.session; savedKeys = KeyModel.current
        let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [StubURLProtocol.self]
        Api.session = URLSession(configuration: c)
        StubURLProtocol.log = []; StubURLProtocol.handler = nil
    }

    override func tearDown() { Api.session = saved; KeyModel.current = savedKeys; StubURLProtocol.handler = nil }

    func testRecentPersonsAreTheThreeNewest() {
        XCTAssertEqual(withRecent(["a", "b", "c"], "d"), ["d", "a", "b"])
        XCTAssertEqual(withRecent(["a", "b"], "b"), ["b", "a"])
    }

    func testPersonSubNamesRolesThenGroups() {
        XCTAssertEqual(personSub([V.coach, V.js_coach], ["Ti 3"]), "Leitung, J+S-Coach, Ti 3")
        XCTAssertEqual(personSub([V.coach, V.head_coach], ["Tu 1"]), "Hauptleitung, Tu 1")
    }

    func testEndedTextNamesALostChangeOnlyForAWrite() {
        XCTAssertEqual(endedText(lost: false, me: "Nora"), "Du bist wieder Nora.")
        XCTAssertEqual(endedText(lost: true, me: "Nora"), "Deine letzte Änderung wurde nicht gespeichert. Du bist wieder Nora.")
    }

    func testParallelFailuresLeaveTheOtherPersonOnceAndKeepTheLostWrite() async throws {
        let me = #"{"id":"\#(u(99))","accountId":"\#(u(900))","name":"Nora","emailVerified":true,"roles":["club_admin"],"platformAdmin":false}"#
        StubURLProtocol.handler = { @Sendable _, path, _ in path.hasSuffix("me/acting-person") ? .init(body: Data(me.utf8)) : .init(status: 500) }
        let app = AppModel(ready: true, me: .init(id: u(98), accountId: u(900), name: "Lea", emailVerified: true, roles: [V.coach], actingBy: .init(id: u(99), name: "Nora"), platformAdmin: false))
        app.actingEnded(write: false)
        app.actingEnded(write: true)
        app.actingEnded(write: false)
        for _ in 0..<200 where app.endingActing { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(StubURLProtocol.log.filter { $0.method == "DELETE" }.count, 1)
        XCTAssertEqual(app.me?.id, u(99))
        XCTAssertEqual(app.ended, ActingEnded(name: "Lea", lost: true))
    }

    func testSwitchingThePersonDropsScreenStateAndUndo() {
        let nora = Components.Schemas.Me(id: u(99), accountId: u(900), name: "Nora", emailVerified: true, roles: [V.club_admin], platformAdmin: false)
        var lea = nora; lea.id = u(98); lea.actingBy = .init(id: u(99), name: "Nora")
        let app = AppModel(ready: true, me: nora)
        let before = app.attendance
        app.show("Gespeichert.", undo: {})
        app.setMe(lea)
        XCTAssertFalse(app.attendance === before)
        XCTAssertNil(app.toastUndo)
    }

    func testOnlyACallThatWouldSaveReportsAWrite() async {
        let seen = XCTNSNotificationExpectation(name: .apiActingEnded)
        seen.handler = { $0.object as? Bool == true }
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 409, body: Data(#"{"code":"acting_ended","title":"x","status":409}"#.utf8)) }
        _ = try? await Api.call { try await Api.client.clearActingPerson().ok }
        await fulfillment(of: [seen], timeout: 2)
        // The test host's own `AppModel` hears it too and calls DELETE, which must not land in the next test's log.
        try? await Task.sleep(for: .milliseconds(500))
    }

    private func grades(_ text: String) -> ContestModel {
        let m = ContestModel(CContest(id: u(70), date: "2027-03-20", status: V.live, disciplines: ["RE"], entries: [
            CEntry(id: u(71), personId: u(72), category: "K3", disciplines: ["RE"], scores: [CScore(id: u(73), discipline: "RE", value: 900)]),
        ]))
        m.edit(u(72), "RE", text)
        return m
    }

    func testASwitchSendsTypedGradesFirst() async {
        let me = #"{"id":"\#(u(99))","accountId":"\#(u(900))","name":"Nora","emailVerified":true,"roles":["club_admin"],"platformAdmin":false}"#
        StubURLProtocol.handler = { @Sendable method, path, _ in path.hasSuffix("me/acting-person") ? .init(body: Data(me.utf8)) : method == "DELETE" ? .init(status: 204) : .init(status: 500) }
        let app = AppModel(ready: true)
        let m = grades("") // empty clears the stored grade, which needs no club key
        app.contests.models[m.contest.id] = m
        await app.switchActing(.end)
        let paths = StubURLProtocol.log.filter { $0.method == "DELETE" }.map(\.path)
        XCTAssertEqual(paths.count, 2)
        XCTAssertTrue(paths.first?.contains("contests") == true, "\(paths)")
        XCTAssertTrue(m.drafts.isEmpty)
    }

    func testEndedActingDropsTypedGradesAndSaysSo() {
        let app = AppModel(ready: true, me: .init(id: u(98), accountId: u(900), name: "Lea", emailVerified: true, roles: [V.coach], actingBy: .init(id: u(99), name: "Nora"), platformAdmin: false))
        let m = grades("9,35")
        app.contests.models[m.contest.id] = m
        app.actingEnded(write: false)
        XCTAssertTrue(m.drafts.isEmpty)
        XCTAssertEqual(app.ended?.lost, true)
    }

    func testAGradeThatDoesNotSaveStopsTheSwitch() async {
        let app = AppModel(ready: true)
        let m = grades("99,99") // no grade, so nothing is sent
        app.contests.models[m.contest.id] = m
        await app.switchActing(.end)
        XCTAssertTrue(StubURLProtocol.log.filter { $0.method == "DELETE" }.isEmpty)
        XCTAssertFalse(m.drafts.isEmpty)
        XCTAssertEqual(app.toast, UNSAVED_GRADE)
        XCTAssertFalse(app.changingView)
    }

    func testNoSecondSwitchWhileOneRuns() async {
        let app = AppModel(ready: true)
        app.switchingView = true
        await app.switchActing(.end)
        XCTAssertTrue(StubURLProtocol.log.filter { $0.method == "DELETE" }.isEmpty)
    }

    func testUnsavedAttendanceIsLostWhenActingEndsOnARead() {
        let app = AppModel(ready: true, me: .init(id: u(98), accountId: u(900), name: "Lea", emailVerified: true, roles: [V.coach], actingBy: .init(id: u(99), name: "Nora"), platformAdmin: false))
        let day = AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [], log: [])
        app.attendance = AnwesendModel(loaded: day)
        app.attendance.setKind(V.Lagertag)
        XCTAssertTrue(app.attendance.edits)
        app.actingEnded(write: false)
        XCTAssertEqual(app.ended?.lost, true)
    }

    private let lea = Components.Schemas.Me(id: u(98), accountId: u(900), name: "Lea", emailVerified: true, roles: [V.coach], actingBy: .init(id: u(99), name: "Nora"), platformAdmin: false)

    private func settle(_ app: AppModel) async throws {
        try await Task.sleep(for: .milliseconds(100))
        for _ in 0..<200 where app.changingView { try await Task.sleep(for: .milliseconds(20)) }
    }

    /// The calls of the acting routes, in order.
    private func actingCalls() -> [String] { StubURLProtocol.log.filter { $0.path.hasSuffix("me/acting-person") }.map(\.method) }

    private func stub(put: Int, delete: Int) {
        let me = #"{"id":"\#(u(99))","accountId":"\#(u(900))","name":"Nora","emailVerified":true,"roles":["club_admin"],"platformAdmin":false}"#
        StubURLProtocol.handler = { @Sendable method, path, _ in
            guard path.hasSuffix("me/acting-person") else { return .init(status: 500) }
            let status = method == "PUT" ? put : delete
            return .init(status: status, body: status == 200 ? Data(me.utf8) : Data())
        }
    }

    func testActingEndedDuringASwitchWaitsForIt() async throws {
        stub(put: 500, delete: 200)
        let app = AppModel(ready: true, me: lea)
        let switching = Task { await app.switchActing(.person(u(97))) }
        while !app.switchingView { await Task.yield() }
        app.actingEnded(write: false)
        XCTAssertFalse(app.endingActing)
        await switching.value
        try await settle(app)
        XCTAssertEqual(actingCalls(), ["PUT", "DELETE"])
        XCTAssertEqual(app.me?.id, u(99))
    }

    func testAFailedWayBackShowsTheNoticeAndResetsTheScreensOnce() async throws {
        stub(put: 500, delete: 500)
        let app = AppModel(ready: true, me: lea)
        let before = app.attendance
        app.actingEnded(write: true)
        try await settle(app)
        XCTAssertTrue(app.endStuck)
        XCTAssertEqual(app.ended, ActingEnded(name: "Lea", lost: true))
        XCTAssertFalse(app.attendance === before)
        let reset = app.attendance
        app.actingEnded(write: false) // the next request
        try await settle(app)
        XCTAssertEqual(actingCalls(), ["DELETE", "DELETE"])
        XCTAssertTrue(app.attendance === reset)
        stub(put: 500, delete: 200)
        await app.switchActing(.end) // «Beenden»
        XCTAssertEqual(app.me?.id, u(99))
        XCTAssertFalse(app.endStuck)
    }

    func testActingEndedHasNoErrorToast() {
        let app = AppModel(ready: true)
        app.show(errText(ApiError(status: 409, code: "acting_ended")))
        XCTAssertNil(app.toast)
    }
}
