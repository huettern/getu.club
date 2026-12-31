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
        Api.cookies.setCookie(HTTPCookie(properties: [.name: "session", .value: "x", .path: "/", .domain: Api.baseURL.host()!])!)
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
    func testAStaleAttendanceSaveReloadsUnderTheOwnEdits() async throws {
        let day = #"{"date":"2027-03-20","kind":"Training","recorded":false,"drivers":[],"groups":[],"log":[]}"#
        StubURLProtocol.handler = { @Sendable method, path, _ in
            if method == "PUT" { return .init(status: 409, body: Data(#"{"code":"list_stale","title":"x","status":409}"#.utf8)) }
            return path.contains("attendance") ? .init(body: Data(day.utf8)) : .init(status: 500)
        }
        let m = AnwesendModel(loaded: AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [], log: []))
        m.setKind(V.Lagertag)
        let saved = await m.save(meId: u(98))
        XCTAssertNil(saved); XCTAssertTrue(m.stale)
        XCTAssertEqual("Jemand anderes hat diese Anwesenheit inzwischen gespeichert.", m.error)
        await m.reload()
        XCTAssertFalse(m.stale); XCTAssertEqual(m.error, ""); XCTAssertEqual(m.kind, V.Lagertag); XCTAssertTrue(m.edits)
    }

    /// «Kein Training» of the open list: only the listed group is sent, without day fields; a recorded one sends nothing; the undo names the stored row.
    func testNoTrainingRecordsTheListedGroupAndTakesItBack() async throws {
        let group = { (n: Int, extra: String) in #"{"group":{"id":"\#(u(n))","name":"G\#(n)","level":"","training":{"id":"\#(u(9))","name":"T"}},"sessionId":"\#(u(8))","startTime":"18:00","endTime":"20:00","mine":false,"recordedBy":null,"empty":false,"leaders":[],"leadersPrefilled":false,"openSlots":0,"members":[],\#(extra)}"# }
        let day = { (row: String) in #"{"date":"2027-03-19","kind":"Training","durationMin":null,"recorded":false,"drivers":[],"log":[],"groups":[\#(group(5, row)),\#(group(6, #""recordedAt":null"#))]}"# }
        let open = day(#""recordedAt":null"#), recorded = day(#""rowId":"\#(u(40))","recordedAt":"2027-03-19T19:00:00.123Z""#)
        let gap = Gap(mine: nil, date: "2027-03-19", sessionId: u(8), startTime: "18:00", group: mkPerson(u(5), "G5"), training: mkPerson(u(9), "T"))
        nonisolated(unsafe) var sent: [String] = []
        StubURLProtocol.handler = { @Sendable method, _, body in
            if method != "PUT" { return .init(body: Data(open.utf8)) }
            sent.append(String(decoding: body, as: UTF8.self))
            return .init(body: Data(recorded.utf8))
        }
        let m = AnwesendModel()
        let undo = try await m.noTraining("2027-03-19", [gap])
        try await m.undoNoTraining("2027-03-19", undo)
        let bodies = try sent.map { try XCTUnwrap(JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any]) }
        XCTAssertEqual(2, bodies.count)
        XCTAssertEqual([["groups"], ["groups"]], bodies.map { Array($0.keys) })
        let entries = bodies.compactMap { ($0["groups"] as? [[String: Any]])?.first }
        XCTAssertEqual(bodies.map { ($0["groups"] as? [Any])?.count }, [1, 1])
        XCTAssertEqual(true, entries[0]["empty"] as? Bool); XCTAssertNil(entries[0]["presentCount"])
        XCTAssertEqual(0, entries[1]["presentCount"] as? Int); XCTAssertNil(entries[1]["empty"])
        XCTAssertEqual(u(40), entries[1]["rowId"] as? String)
        XCTAssertEqual("2027-03-19T19:00:00.123Z", entries[1]["recordedAt"] as? String)

        StubURLProtocol.handler = { @Sendable method, _, _ in method == "PUT" ? .init(status: 500) : .init(body: Data(recorded.utf8)) }
        do { _ = try await m.noTraining("2027-03-19", [gap]); XCTFail("a recorded group must not be overwritten") } catch let e as ApiError { XCTAssertEqual("list_stale", e.code) }
    }

    private func typeGrade(_ app: AppModel) -> ContestModel {
        let m = app.contests.model(u(70))
        m.contest = CContest(id: u(70), date: "2027-03-20", status: V.live, disciplines: ["RE"], entries: [
            CEntry(id: u(71), personId: u(72), category: "K3", disciplines: ["RE"], scores: [CScore(id: u(73), discipline: "RE", value: 900)]),
        ])
        m.edit(u(72), "RE", "") // clears the stored grade, which needs no club key
        return m
    }

    /// With a read-only key nothing sealed goes out, and nothing goes out in plaintext instead.
    func testAReadOnlyKeySavesNeitherAHintNorAttendance() async {
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        app.keys.setTestKeys(clubId: uuidBytes(u(1))!, scope: 1, epoch: 1, key: Keys.random(32))
        app.keys.setTestReadOnly([2])
        app.askUnlock = { _ in XCTFail("unlocking would not help"); return false }
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 500) }
        let group = AttGroup(leaders: [], leadersPrefilled: false, openSlots: 0, group: .init(id: u(5), name: "Ti 4", level: "", training: .init(id: u(6), name: "T")), sessionId: nil, readOnly: false, startTime: nil, endTime: nil, mine: true, recordedBy: nil, recordedAt: nil, empty: false, skipped: false, members: [.init(id: u(7), name: "Mia", present: false, moved: false)])
        app.attendance = AnwesendModel(loaded: AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [group], log: []))
        app.attendance.toggle(group, u(7))
        StubURLProtocol.log = []
        _ = await app.attendance.save(meId: u(98))
        let err = await ElementModel().saveHint(1, nil, "Arme gestreckt")
        XCTAssertEqual(app.attendance.error, errText(ApiError(status: 0, code: "read_only")))
        XCTAssertEqual(err, errText(ApiError(status: 0, code: "read_only")))
        XCTAssertTrue(StubURLProtocol.log.allSatisfy { $0.method == "GET" })
    }

    func testTheUnlockSheetGoesWhenTheSessionEnds() async throws {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 500) }
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        let root = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController)
        var answers: [Bool] = []
        let asked = Task { answers.append(await askForUnlock(app)) }
        for _ in 0..<200 where root.presentedViewController?.viewIfLoaded?.window == nil { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(700)) // the presentation animation
        XCTAssertNotNil(root.presentedViewController)
        XCTAssertEqual(answers, [], "the sheet waits")
        app.sessionExpired()
        for _ in 0..<200 where answers.isEmpty || root.presentedViewController != nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(answers, [false])
        XCTAssertNil(root.presentedViewController)
        asked.cancel()
    }

    /// A save that waited on the unlock when the session ended sends nothing and shows no «Verein gewechselt» on the login.
    func testASessionEndedDuringTheUnlockSavesNothing() async {
        let keyed = #"{"scopes":[{"scope":1,"epoch":1,"rotate":false}],"wraps":[{"scope":1,"epoch":1,"accountId":"\#(u(900))","wrapped":"AA","signerAccountId":"\#(u(900))","sig":"AA"}],"keyedAdmins":2,"escrowAt":null,"escrowBy":null}"#
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(body: Data(keyed.utf8)) }
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        app.askUnlock = { app in app.sessionExpired(); return false }
        StubURLProtocol.log = []
        _ = await ElementModel().saveHint(1, nil, "Arme gestreckt")
        XCTAssertNotEqual(app.toast, CLUB_CHANGED)
        XCTAssertTrue(StubURLProtocol.log.allSatisfy { $0.method == "GET" })
    }

    /// A grade says why there is no key; a contest never opens the unlock sheet.
    func testAGradeWithoutAKeySaysLockedOrNotReleased() async {
        let wrap = #"{"scope":1,"epoch":1,"accountId":"\#(u(900))","wrapped":"AA","signerAccountId":"\#(u(900))","sig":"AA"}"#
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        app.askUnlock = { _ in XCTFail("no sheet for contests"); return false }
        for (wraps, code) in [(wrap, "keys_locked"), ("", "keys_not_released")] {
            let keyed = #"{"scopes":[{"scope":1,"epoch":1,"rotate":false}],"wraps":[\#(wraps)],"keyedAdmins":2,"escrowAt":null,"escrowBy":null}"#
            StubURLProtocol.handler = { @Sendable _, _, _ in .init(body: Data(keyed.utf8)) }
            let m = typeGrade(app)
            m.edit(u(72), "RE", "9.5")
            StubURLProtocol.log = []
            await m.commit(u(72), "RE")
            XCTAssertEqual(m.error, errText(ApiError(status: 0, code: code)))
            XCTAssertTrue(StubURLProtocol.log.allSatisfy { $0.method == "GET" })
            m.drafts = [:]
        }
    }

    func testLeavingWithAnUnsavedGradeAsks() {
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        _ = typeGrade(app)
        app.leave(.logout)
        XCTAssertEqual(app.leaving, .logout)
    }

    private func dirtyList(_ app: AppModel) {
        let m = UebungModel(base: ElementListDoc(id: u(80), kind: "list", name: "L", items: [], people: [], groups: [], updatedAt: Date(), updatedBy: .init(id: u(98), name: "Lea")))
        m.edit { $0.name = "Neu" }
        app.listDrafts.models[u(80)] = m
    }

    func testDeletingTheAccountAsksAndDiscardingKeepsTheDraftsUntilItIsDone() async throws {
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        _ = typeGrade(app)
        app.leave(.delete)
        XCTAssertEqual(app.leaving, .delete); XCTAssertFalse(app.deleting)
        app.go(.delete)
        for _ in 0..<100 where !app.deleting { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(app.deleting); XCTAssertTrue(app.contests.unsavedGrades)
    }

    func testSavingBeforeASwitchStopsAtAnUnsavedList() async {
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        dirtyList(app)
        StubURLProtocol.log = []
        await app.switchActing(.role(V.coach), saveFirst: true)
        XCTAssertEqual(app.toast, UNSAVED_LIST); XCTAssertTrue(app.listDrafts.unsaved)
        XCTAssertTrue(StubURLProtocol.log.isEmpty)
    }

    func testAcceptingTheAgreementKeepsAnUnsavedGrade() async throws {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 204) }
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        let m = typeGrade(app)
        dirtyList(app)
        try await app.acceptAgreement("1")
        XCTAssertTrue(app.contests.model(u(70)) === m); XCTAssertTrue(app.listDrafts.unsaved)
    }

    /// The server drops a push token with the login session that registered it.
    func testANewLoginRegistersTheDeviceAgain() async throws {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 204) }
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        func registrations() -> Int { StubURLProtocol.log.filter { $0.method == "POST" && $0.path.hasSuffix("/me/devices") }.count }
        StubURLProtocol.log = []
        for n in 1...2 {
            app.setMe(s)
            app.pushToken("abc")
            for _ in 0..<200 where registrations() < n { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(registrations(), n)
            try await Task.sleep(for: .milliseconds(100))
            app.sessionExpired()
        }
    }

    /// Another club or view while the unlock was open: nothing is saved.
    func testAClubChangedDuringTheUnlockSavesNothing() async {
        let keyed = #"{"scopes":[{"scope":1,"epoch":1,"rotate":false}],"wraps":[{"scope":1,"epoch":1,"accountId":"\#(u(900))","wrapped":"AA","signerAccountId":"\#(u(900))","sig":"AA"}],"keyedAdmins":2,"escrowAt":null,"escrowBy":null}"#
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(body: Data(keyed.utf8)) }
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        let other = club(2)
        app.askUnlock = { app in app.club = other; return true }
        StubURLProtocol.log = []
        _ = await ElementModel().saveHint(1, nil, "Arme gestreckt")
        XCTAssertEqual(app.toast, CLUB_CHANGED)
        XCTAssertTrue(StubURLProtocol.log.allSatisfy { $0.method == "GET" })
    }

    /// WEB-14: somebody no admin has released yet records attendance as before; every other sealed save refuses.
    func testAnUnreleasedPersonSavesAttendanceButNoHint() async {
        let keyed = #"{"scopes":[{"scope":1,"epoch":1,"rotate":false}],"wraps":[],"keyedAdmins":2,"escrowAt":null,"escrowBy":null}"#
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        app.askUnlock = { _ in XCTFail("unlocking would not help"); return false }
        StubURLProtocol.handler = { @Sendable _, path, _ in path.hasSuffix("/club/keys") ? .init(body: Data(keyed.utf8)) : .init(status: 500) }
        app.attendance = AnwesendModel(loaded: AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [
            AttGroup(leaders: [], leadersPrefilled: false, openSlots: 0, group: .init(id: u(5), name: "Ti 4", level: "", training: .init(id: "t", name: "T")), sessionId: nil, readOnly: false, startTime: nil, endTime: nil, mine: true, recordedBy: nil, recordedAt: nil, empty: false, skipped: false, members: []),
        ], log: []))
        app.attendance.markEmpty(u(5))
        StubURLProtocol.log = []
        _ = await app.attendance.save(meId: u(98))
        XCTAssertEqual(StubURLProtocol.log.filter { $0.method == "PUT" }.count, 1, "attendance goes out as before")
        StubURLProtocol.log = []
        let err = await ElementModel().saveHint(1, nil, "Arme gestreckt")
        XCTAssertEqual(err, errText(ApiError(status: 0, code: "keys_not_released")))
        XCTAssertTrue(StubURLProtocol.log.allSatisfy { $0.method == "GET" })
    }

    /// WEB-14: an unlock that a save asked for reads the day again, so the first save already goes out sealed.
    func testTheFirstAttendanceSaveAfterAnUnlockReadsTheDayAgainAndSeals() async throws {
        let keyed = #"{"scopes":[{"scope":1,"epoch":1,"rotate":false}],"wraps":[{"scope":1,"epoch":1,"accountId":"\#(u(900))","wrapped":"AA","signerAccountId":"\#(u(900))","sig":"AA"}],"keyedAdmins":2,"escrowAt":null,"escrowBy":null}"#
        let group = AttGroup(leaders: [], leadersPrefilled: false, openSlots: 0, group: .init(id: u(5), name: "Ti 4", level: "", training: .init(id: u(6), name: "T")), sessionId: nil, readOnly: false, startTime: nil, endTime: nil, mine: true, recordedBy: nil, recordedAt: nil, empty: false, skipped: false, members: [.init(id: u(7), name: "Mia", present: false, moved: false)])
        let day = AttendanceDay(date: "2027-03-20", kind: V.Training, recorded: false, drivers: [], groups: [group], log: [])
        let json = try JSONEncoder().encode(day)
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        app.askUnlock = { app in
            for scope in [1, 2] { app.keys.setTestKeys(clubId: uuidBytes(u(1))!, scope: scope, epoch: 1, key: Keys.random(32)) }
            return true
        }
        StubURLProtocol.handler = { @Sendable m, path, _ in
            path.hasSuffix("/club/keys") ? .init(body: Data(keyed.utf8)) : m == "GET" && path.hasSuffix("/attendance") ? .init(body: json) : .init(status: 500)
        }
        app.attendance = AnwesendModel(loaded: day, date: day.date)
        app.attendance.toggle(group, u(7))
        StubURLProtocol.log = []
        _ = await app.attendance.save(meId: u(98))
        let log = StubURLProtocol.log
        let read = try XCTUnwrap(log.firstIndex { $0.method == "GET" && $0.path.hasSuffix("/attendance") })
        let put = try XCTUnwrap(log.firstIndex { $0.method == "PUT" })
        XCTAssertLessThan(read, put)
        XCTAssertTrue(String(decoding: log[put].body, as: UTF8.self).contains("presentCt"))
    }

    /// WEB-14: a locked key is asked for before a sealed save; a club without keys is never asked.
    func testASealedSaveAsksForTheLockedKeyAndSendsNothingWithoutIt() async throws {
        let keyed = #"{"scopes":[{"scope":1,"epoch":1,"rotate":false}],"wraps":[{"scope":1,"epoch":1,"accountId":"\#(u(900))","wrapped":"AA","signerAccountId":"\#(u(900))","sig":"AA"}],"keyedAdmins":2,"escrowAt":null,"escrowBy":null}"#
        let plain = #"{"scopes":[],"wraps":[],"keyedAdmins":0,"escrowAt":null,"escrowBy":null}"#
        var s = me; s.club = club(1)
        let app = AppModel(ready: true, me: s, club: club(1))
        var asked = 0
        app.askUnlock = { _ in asked += 1; return false }
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(body: Data(keyed.utf8)) }
        StubURLProtocol.log = []
        let err = await ElementModel().saveHint(1, nil, "Arme gestreckt")
        XCTAssertEqual(err, errText(ApiError(status: 0, code: "keys_locked")))
        XCTAssertEqual(asked, 1)
        XCTAssertTrue(StubURLProtocol.log.allSatisfy { $0.method == "GET" }, "nothing goes out in plaintext")
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(body: Data(plain.utf8)) }
        try await app.readyToSeal([1])
        XCTAssertEqual(asked, 1)
    }

    func testAnExpiredSessionGivesATypedGradeBackToTheSamePersonOnly() async {
        StubURLProtocol.handler = { @Sendable _, _, _ in .init(status: 204) }
        var s = me; s.club = club(1)
        var other = s; other.id = u(97)
        for (next, back) in [(s, true), (other, false)] {
            let app = AppModel(ready: true, me: s, club: club(1))
            let m = typeGrade(app)
            app.sessionExpired()
            StubURLProtocol.log = []
            await m.commitAll()
            XCTAssertTrue(StubURLProtocol.log.filter { $0.path.contains("contests") }.isEmpty, "nobody is logged in")
            app.setMe(next)
            XCTAssertEqual(app.contests.unsavedGrades, back)
            XCTAssertEqual(app.contests.model(u(70)) === m, back)
            XCTAssertEqual(m.suspended, !back)
        }
    }
}
