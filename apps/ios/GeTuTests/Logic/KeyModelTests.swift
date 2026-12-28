import XCTest
@testable import GeTu

/// Answers every request of the app's `URLSession` from a closure and records it.
final class StubURLProtocol: URLProtocol {
    struct Reply { var status = 200; var headers: [String: String] = [:]; var body = Data() }
    nonisolated(unsafe) static var handler: ((String, String, Data) -> Reply)?
    nonisolated(unsafe) static var log: [(method: String, path: String, body: Data)] = []
    /// The query strings, in the order of `log`.
    nonisolated(unsafe) static var queries: [String] = []
    static let lock = NSLock()

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let s = request.httpBodyStream {
            s.open(); var buf = [UInt8](repeating: 0, count: 4096)
            while true { let n = s.read(&buf, maxLength: buf.count); if n <= 0 { break }; body.append(buf, count: n) }
            s.close()
        }
        let (m, p) = (request.httpMethod ?? "GET", request.url!.path)
        Self.lock.lock(); Self.log.append((m, p, body)); Self.queries.append(request.url!.query ?? ""); let h = Self.handler; Self.lock.unlock()
        let r = h?(m, p, body) ?? Reply(status: 500)
        let resp = HTTPURLResponse(url: request.url!, statusCode: r.status, httpVersion: nil, headerFields: r.headers.merging(["Content-Type": "application/json"]) { a, _ in a })!
        client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: r.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

/// The login and unlock flows of `KeyModel` against stubbed answers (crypto spec §4.2, ADR 0020 decision 2).
@MainActor
final class KeyModelTests: XCTestCase {
    private let account = "11111111-1111-4111-8111-111111111111"
    private let salt = Bytes(repeating: 7, count: 16)
    private var saved: URLSession!

    override func setUp() {
        saved = Api.session
        let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [StubURLProtocol.self]
        Api.session = URLSession(configuration: c)
        StubURLProtocol.log = []; StubURLProtocol.handler = nil
        UserDefaults.standard.removeObject(forKey: "getu.preloginSeen")
        DeviceKey.clear()
        UserDefaults.standard.removeObject(forKey: "getu.sheetOpen." + account)
    }

    override func tearDown() {
        Api.session = saved
        StubURLProtocol.handler = nil
        UserDefaults.standard.removeObject(forKey: "getu.preloginSeen")
        DeviceKey.clear()
    }

    private func json(_ o: Any) -> Data { try! JSONSerialization.data(withJSONObject: o) }
    private var me: Data { json(["id": account, "accountId": account, "name": "Lea", "email": "lea@example.org", "emailVerified": true, "roles": [String](), "platformAdmin": false]) }
    private func pre(ops: Int = 3, mem: Int = 64 << 20) -> StubURLProtocol.Reply { .init(body: json(["salt": salt.b64u, "opsLimit": ops, "memLimit": mem])) }
    private func problem(_ status: Int, _ code: String) -> StubURLProtocol.Reply { .init(status: status, body: json(["code": code, "title": code, "status": status])) }
    private var paths: [String] { StubURLProtocol.log.map { $0.path.replacingOccurrences(of: "/api/v2/", with: "") } }
    private let keyRow = "{\"suite\":1,\"xPk\":\"AA\",\"sPk\":\"AA\",\"sig\":\"AA\",\"sealAmk\":\"AA\",\"unlocks\":[],\"createdAt\":\"2026-01-01T00:00:00Z\"}"

    func testPrelogin404OnAFreshDeviceSendsNoPassword() async {
        StubURLProtocol.handler = { _, _, _ in self.problem(404, "not_found") }
        do { _ = try await KeyModel().login("lea@example.org", "geheim"); XCTFail() } catch { XCTAssertEqual(error as? KeyFailure, .downgrade) }
        XCTAssertEqual(paths, ["auth/prelogin"])
        XCTAssertFalse(KeyModel().keyed)
    }

    func testParametersBelowTheFloorSendNothingMore() async {
        for (ops, mem) in [(2, 64 << 20), (3, 32 << 20)] {
            StubURLProtocol.log = []; StubURLProtocol.handler = { _, _, _ in self.pre(ops: ops, mem: mem) }
            do { _ = try await KeyModel().login("lea@example.org", "geheim"); XCTFail() } catch { XCTAssertEqual(error as? KeyFailure, .weakParams) }
            XCTAssertEqual(paths, ["auth/prelogin"])
        }
    }

    func testPrelogin404AfterAnAnswerIsADowngradeAndSendsNoPassword() async throws {
        StubURLProtocol.handler = { _, _, _ in self.pre() }
        let m = KeyModel()
        let first = try await m.prelogin("lea@example.org")
        XCTAssertEqual(first, .params(KdfParams(salt: salt, ops: 3, mem: 64 << 20)))
        StubURLProtocol.log = []; StubURLProtocol.handler = { _, _, _ in self.problem(404, "not_found") }
        do { _ = try await m.login("lea@example.org", "geheim"); XCTFail() } catch { XCTAssertEqual(error as? KeyFailure, .downgrade) }
        XCTAssertEqual(paths, ["auth/prelogin"])
    }

    func testKeyLoginWithoutAKeySetsOneUp() async throws {
        StubURLProtocol.handler = { m, p, _ in
            if p.hasSuffix("/auth/prelogin") { return self.pre() }
            if p.hasSuffix("/auth/session") { return .init(headers: ["Set-Cookie": "getu_session=x; Path=/"], body: self.me) }
            return m == "GET" ? self.problem(404, "key_missing") : .init(body: Data(self.keyRow.utf8))
        }
        let m = KeyModel()
        _ = try await m.login("lea@example.org", "geheim")
        XCTAssertEqual(paths, ["auth/prelogin", "auth/session", "account/key", "account/key"])
        let login = try XCTUnwrap(JSONSerialization.jsonObject(with: StubURLProtocol.log[1].body) as? [String: String])
        XCTAssertEqual(Set(login.keys), ["login", "authKey"])
        XCTAssertNotNil(m.sheet); XCTAssertFalse(m.locked); XCTAssertTrue(m.unlocked)
        let put = try XCTUnwrap(JSONSerialization.jsonObject(with: StubURLProtocol.log[3].body) as? [String: Any])
        XCTAssertEqual(login["authKey"], put["currentAuthKey"] as? String)
    }

    /// ADR 0026 §7: the server holds the account key back until the agreement is accepted; nothing typed is asked for again.
    func testAKeyHeldBackByTheAgreementIsSetUpAfterAccepting() async throws {
        StubURLProtocol.handler = { m, p, _ in
            if p.hasSuffix("/auth/prelogin") { return self.pre() }
            if p.hasSuffix("/auth/session") { return .init(body: self.me) }
            return self.problem(403, "privacy_acceptance_required")
        }
        let m = KeyModel()
        let who = try await m.login("lea@example.org", "geheim")
        XCTAssertFalse(m.unlocked); XCTAssertTrue(m.warning.isEmpty)
        StubURLProtocol.handler = { m, _, _ in m == "GET" ? self.problem(404, "key_missing") : .init(body: Data(self.keyRow.utf8)) }
        await m.resume(who)
        XCTAssertTrue(m.unlocked); XCTAssertNotNil(m.sheet)
        // The test host's own app model hears the refusal too and asks for the agreement.
        XCTAssertEqual(paths.filter { $0 != "me/privacy" }, ["auth/prelogin", "auth/session", "account/key", "account/key", "account/key"])
    }

    func testAnotherNotFoundIsNotAMissingKey() async throws {
        StubURLProtocol.handler = { m, p, _ in
            if p.hasSuffix("/auth/prelogin") { return self.pre() }
            if p.hasSuffix("/auth/session") { return .init(body: self.me) }
            return self.problem(404, "not_found")
        }
        let m = KeyModel()
        _ = try await m.login("lea@example.org", "geheim")
        XCTAssertNil(m.sheet); XCTAssertFalse(m.unlocked); XCTAssertFalse(m.warning.isEmpty)
        XCTAssertEqual(paths, ["auth/prelogin", "auth/session", "account/key"])
    }

    func testKeyLoginOpensTheKeyWithThePasswordRow() async throws {
        let id = uuidBytes(account)!
        let k = Keys.derive(password: "geheim", KdfParams(salt: salt, ops: 3, mem: 64 << 20))!
        let keys = Keys.newAccountKeys(), amk = Keys.random(32)
        let row: [String: Any] = ["suite": 1, "xPk": keys.xPk.b64u, "sPk": keys.sPk.b64u, "sig": Keys.selfSig(keys, accountId: id).b64u, "sealAmk": Keys.sealAmk(amk, keys, accountId: id).b64u,
            "unlocks": [["id": account, "method": "password", "methodId": "", "wrapped": Keys.wrapAmk(amk, key: k.unlockKey, accountId: id, method: "password").b64u, "createdAt": "2026-01-01T00:00:00Z"]], "createdAt": "2026-01-01T00:00:00Z"]
        StubURLProtocol.handler = { _, p, _ in
            p.hasSuffix("/auth/prelogin") ? self.pre() : p.hasSuffix("/auth/session") ? .init(body: self.me) : .init(body: self.json(row))
        }
        let m = KeyModel()
        _ = try await m.login("lea@example.org", "geheim")
        XCTAssertTrue(m.unlocked); XCTAssertFalse(m.locked); XCTAssertNil(m.sheet)
        XCTAssertEqual(m.amk, amk)
        XCTAssertEqual(paths, ["auth/prelogin", "auth/session", "account/key"])
    }

    func testAnUnconfirmedSheetIsReplacedAtTheNextUnlock() async throws {
        let id = uuidBytes(account)!, flag = "getu.sheetOpen." + account
        let k = Keys.derive(password: "geheim", KdfParams(salt: salt, ops: 3, mem: 64 << 20))!
        let keys = Keys.newAccountKeys(), amk = Keys.random(32)
        let row: [String: Any] = ["suite": 1, "xPk": keys.xPk.b64u, "sPk": keys.sPk.b64u, "sig": Keys.selfSig(keys, accountId: id).b64u, "sealAmk": Keys.sealAmk(amk, keys, accountId: id).b64u,
            "unlocks": [["id": account, "method": "password", "methodId": "", "wrapped": Keys.wrapAmk(amk, key: k.unlockKey, accountId: id, method: "password").b64u, "createdAt": "2026-01-01T00:00:00Z"]], "createdAt": "2026-01-01T00:00:00Z"]
        let unlockRow = json(["id": account, "method": "recovery", "methodId": "", "wrapped": "AA", "createdAt": "2026-01-01T00:00:00Z"])
        StubURLProtocol.handler = { _, p, _ in
            p.hasSuffix("/auth/prelogin") ? self.pre() : p.hasSuffix("/auth/session") ? .init(body: self.me) : p.hasSuffix("/account/unlocks") ? .init(body: unlockRow) : .init(body: self.json(row))
        }
        UserDefaults.standard.set(true, forKey: flag) // as left by an app that was closed on the sheet
        let m = KeyModel()
        _ = try await m.login("lea@example.org", "geheim")
        XCTAssertEqual(paths.last, "account/unlocks")
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: StubURLProtocol.log.last!.body) as? [String: String])
        let secret = try XCTUnwrap(Keys.Sheet.parse(try XCTUnwrap(m.sheet)))
        XCTAssertEqual(Keys.unwrapAmk(try XCTUnwrap(Bytes(b64u: sent["wrapped"]!)), key: Keys.recoveryWrapKey(secret: secret), accountId: id, method: "recovery"), amk)
        XCTAssertTrue(m.sheetRenewed)
        XCTAssertTrue(UserDefaults.standard.bool(forKey: flag), "still open until confirmed")
        m.confirmSheet()
        XCTAssertNil(m.sheet); XCTAssertFalse(UserDefaults.standard.bool(forKey: flag))
    }

    func testTheCapRefusesHostileParameters() async {
        for (ops, mem) in [(13, 64 << 20), (3, 1 << 30)] {
            StubURLProtocol.log = []; StubURLProtocol.handler = { _, _, _ in self.pre(ops: ops, mem: mem) }
            do { _ = try await KeyModel().login("lea@example.org", "geheim"); XCTFail() } catch { XCTAssertEqual(error as? KeyFailure, .weakParams) }
            XCTAssertEqual(paths, ["auth/prelogin"])
        }
    }

    func testUpgradeRequiredAsksForTheMailWithoutAPassword() async throws {
        StubURLProtocol.handler = { m, p, _ in
            if p.hasSuffix("/auth/prelogin") { return self.pre() }
            if p.hasSuffix("/auth/session") { return .init(body: self.me) }
            if p.hasSuffix("/auth/password-reset") { return .init(status: 202) }
            return m == "GET" ? self.problem(404, "key_missing") : self.problem(409, "password_upgrade_required")
        }
        let m = KeyModel()
        _ = try await m.login("lea@example.org", "geheim")
        XCTAssertEqual(paths.last, "auth/password-reset")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: StubURLProtocol.log.last!.body) as? [String: String])
        XCTAssertEqual(body, ["email": "lea@example.org"])
        XCTAssertEqual(m.warning, UPGRADE_MAIL)
        XCTAssertNil(m.sheet)
    }

    func testRestoreOpensTheUnlockScreenOrWarns() async throws {
        UserDefaults.standard.set(true, forKey: "getu.preloginSeen")
        let session = try JSONDecoder.api.decode(Components.Schemas.Me.self, from: me)
        StubURLProtocol.handler = { _, _, _ in .init(body: Data(self.keyRow.utf8)) }
        let ok = KeyModel(); await ok.restore(session)
        XCTAssertTrue(ok.locked); XCTAssertEqual(ok.warning, "")
        for r in [problem(404, "key_missing"), problem(500, "internal")] {
            StubURLProtocol.handler = { _, _, _ in r }
            let m = KeyModel(); await m.restore(session)
            XCTAssertFalse(m.locked); XCTAssertEqual(m.warning, NOT_READY)
        }
    }

    func testASheetUnlockRefillsAMissingPasswordRowOnce() async throws {
        let id = uuidBytes(account)!
        let keys = Keys.newAccountKeys(), amk = Keys.random(32), secret = Keys.random(32)
        let row: [String: Any] = ["suite": 1, "xPk": keys.xPk.b64u, "sPk": keys.sPk.b64u, "sig": Keys.selfSig(keys, accountId: id).b64u, "sealAmk": Keys.sealAmk(amk, keys, accountId: id).b64u,
            "unlocks": [["id": account, "method": "recovery", "methodId": "", "wrapped": Keys.wrapAmk(amk, key: Keys.recoveryWrapKey(secret: secret), accountId: id, method: "recovery").b64u, "createdAt": "2026-01-01T00:00:00Z"]], "createdAt": "2026-01-01T00:00:00Z"]
        let unlockRow = json(["id": account, "method": "password", "methodId": "", "wrapped": "AA", "createdAt": "2026-01-01T00:00:00Z"])
        StubURLProtocol.handler = { _, p, _ in
            p.hasSuffix("/auth/prelogin") ? self.pre() : p.hasSuffix("/auth/session") ? .init(body: self.me) : p.hasSuffix("/account/unlocks") ? .init(body: unlockRow) : .init(body: self.json(row))
        }
        let m = KeyModel()
        let session = try await m.login("lea@example.org", "geheim")
        XCTAssertTrue(m.locked)
        StubURLProtocol.log = []
        try await m.unlock(sheet: Keys.Sheet.text(secret), me: session)
        XCTAssertTrue(m.unlocked)
        XCTAssertEqual(paths, ["account/key", "account/unlocks"])
        XCTAssertEqual(StubURLProtocol.log[1].method, "PUT")
        // The stored key is gone after use: a second sheet unlock sends no PUT.
        StubURLProtocol.log = []
        try await m.unlock(sheet: Keys.Sheet.text(secret), me: session)
        XCTAssertEqual(paths, ["account/key"])
    }

    // MARK: Epoch floor (ADR 0023)

    private final class Served: @unchecked Sendable { var current = 1, epochs = [1], loads = 0 }

    /// A model unlocked as the founding admin of a one-entry roster, and a server whose club keys come from `scopes` and `wraps` (epochs of scope 1).
    private func floorClub() async throws -> (KeyModel, Components.Schemas.Club, Components.Schemas.Me, (Int, [Int]) -> Void, () -> Int) {
        let id = uuidBytes(account)!, clubId = Bytes(repeating: 9, count: 16), club = uuidString(clubId)
        UserDefaults.standard.removeObject(forKey: "getu.epochFloor.\(club).1"); UserDefaults.standard.removeObject(forKey: "getu.rosterHead.\(club)")
        let k = Keys.derive(password: "geheim", KdfParams(salt: salt, ops: 3, mem: 64 << 20))!
        let keys = Keys.newAccountKeys(), amk = Keys.random(32)
        let row: [String: Any] = ["suite": 1, "xPk": keys.xPk.b64u, "sPk": keys.sPk.b64u, "sig": Keys.selfSig(keys, accountId: id).b64u, "sealAmk": Keys.sealAmk(amk, keys, accountId: id).b64u,
            "unlocks": [["id": account, "method": "password", "methodId": "", "wrapped": Keys.wrapAmk(amk, key: k.unlockKey, accountId: id, method: "password").b64u, "createdAt": "2026-01-01T00:00:00Z"]], "createdAt": "2026-01-01T00:00:00Z"]
        let entry: [String: Any] = ["seq": 1, "prev_hash": String(repeating: "0", count: 64), "kind": "member_added", "account_id": account, "x_pk": keys.xPk.hex, "s_pk": keys.sPk.hex, "roles": ["club_admin"], "at": "2026-01-01T00:00:00Z"]
        let raw = Bytes(try JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys, .withoutEscapingSlashes]))
        let sig = Keys.sodium.sign.signature(message: Keys.ascii("getu/v1/roster|") + clubId + raw, secretKey: keys.sSk)!
        let roster = json(["entries": [["seq": 1, "entry": raw.b64u, "sig": sig.b64u, "signerAccountId": account, "createdAt": "2026-01-01T00:00:00Z"]], "todo": [Any]()])
        // Built before the stub runs: its closure answers on a URL loading thread, off the main actor.
        func wrap(_ epoch: Int) -> [String: Any] {
            let w = [Keys.suite] + Keys.sodium.box.seal(message: Keys.random(32), recipientPublicKey: keys.xPk)!
            let s = Keys.sodium.sign.signature(message: Keys.ascii("getu/v1/wrap|") + clubId + [1] + Keys.be32(epoch) + id + Keys.hash(w), secretKey: keys.sSk)!
            return ["scope": 1, "epoch": epoch, "accountId": account, "wrapped": w.b64u, "signerAccountId": account, "sig": s.b64u]
        }
        let wraps = Dictionary(uniqueKeysWithValues: (1...2).map { ($0, wrap($0)) })
        let served = Served(), prelogin = self.pre(), meBody = self.me, keyRow = self.json(row)
        StubURLProtocol.handler = { _, p, _ in
            if p.hasSuffix("/auth/prelogin") { return prelogin }
            if p.hasSuffix("/auth/session") { return .init(body: meBody) }
            if p.hasSuffix("/club/roster") { return .init(body: roster) }
            if p.hasSuffix("/club/keys") {
                served.loads += 1
                var list = [[String: Any]]()
                for e in served.epochs { list.append(wraps[e]!) }
                return .init(body: try! JSONSerialization.data(withJSONObject: ["scopes": [["scope": 1, "epoch": served.current, "rotate": false]], "wraps": list, "keyedAdmins": 1] as [String: Any]))
            }
            return .init(body: keyRow)
        }
        let m = KeyModel()
        let me = try await m.login("lea@example.org", "geheim")
        return (m, .init(id: club, slug: "c", name: "C", hasLogo: false, features: [], status: "active"), me, { served.current = $0; served.epochs = $1; served.loads = 0 }, { served.loads })
    }

    func testTheFloorRisesFromTheCurrentEpochAndAnOlderOneIsReadOnlyAfterOneReload() async throws {
        let (m, club, me, serve, loads) = try await floorClub()
        let key = "getu.epochFloor.\(club.id).1"
        defer { UserDefaults.standard.removeObject(forKey: key) }
        serve(2, [1, 2])
        await m.syncClub(me: me, club: club)
        XCTAssertEqual(UserDefaults.standard.integer(forKey: key), 2)
        XCTAssertTrue(m.readOnly.isEmpty)
        let ct = try XCTUnwrap(m.seal("Montag", .listName, row: newId()))
        XCTAssertFalse(ct.isEmpty)
        // The server now reports epoch 1 as current: the wrap of epoch 1 opens, but the floor stays 2, the load runs twice and the scope is read-only.
        serve(1, [1])
        await m.syncClub(me: me, club: club)
        XCTAssertEqual(UserDefaults.standard.integer(forKey: key), 2)
        XCTAssertEqual(loads(), 2)
        XCTAssertEqual(m.readOnly, [1]); XCTAssertEqual(m.clubWarning, READ_ONLY)
        XCTAssertNil(m.seal("Montag", .listName, row: newId()))
        XCTAssertThrowsError(try m.checkWritable(1))
        // A club load at the floor writes again, and the floor survives a logout.
        m.forget()
        XCTAssertEqual(UserDefaults.standard.integer(forKey: key), 2)
    }

    func testAFloorRaisedByNoWrapStaysAndACurrentEpochAtTheFloorSeals() async throws {
        let (m, club, me, serve, loads) = try await floorClub()
        let key = "getu.epochFloor.\(club.id).1"
        defer { UserDefaults.standard.removeObject(forKey: key) }
        UserDefaults.standard.set(2, forKey: key)
        serve(2, [2])
        await m.syncClub(me: me, club: club)
        XCTAssertEqual(loads(), 1); XCTAssertTrue(m.readOnly.isEmpty)
        let row = newId(), ct = try XCTUnwrap(m.seal("Übung", .listName, row: row))
        XCTAssertEqual(m.open(ct, .listName, row: row), "Übung")
        XCTAssertNil(m.open(ct, .listName, row: newId()))
        XCTAssertEqual(m.text(ct, plain: "x", .listName, row: newId()), UNREADABLE)
        XCTAssertEqual(m.text(nil, plain: "x", .listName, row: row), "x")
    }

    func testAClubSwitchDropsTheKeysAtOnceAndReadersWaitForTheNextLoad() async throws {
        let (m, club, me, serve, _) = try await floorClub()
        defer { UserDefaults.standard.removeObject(forKey: "getu.epochFloor.\(club.id).1") }
        serve(1, [1])
        m.wantedClub = club.id
        await m.syncClub(me: me, club: club)
        XCTAssertNotNil(m.seal("Montag", .listName, row: newId()))
        m.wantedClub = newId()
        XCTAssertTrue(m.scopeKeys.isEmpty)
        XCTAssertNil(m.seal("Montag", .listName, row: newId()))
        m.wantedClub = club.id
        var done = false
        let waiter = Task { await m.clubLoaded(); done = true }
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertFalse(done, "nothing has loaded this club since the switch")
        await m.syncClub(me: me, club: club)
        await waiter.value
        XCTAssertFalse(m.scopeKeys.isEmpty)
    }

    func testLogoutDuringTheKeyLoadLeavesNoKeys() async throws {
        let (m, club, me, serve, loads) = try await floorClub()
        defer { UserDefaults.standard.removeObject(forKey: "getu.epochFloor.\(club.id).1") }
        serve(1, [1])
        let answer = StubURLProtocol.handler!
        StubURLProtocol.handler = { method, path, body in
            if path.hasSuffix("/club/keys") { Thread.sleep(forTimeInterval: 0.5) }
            return answer(method, path, body)
        }
        let sync = Task { await m.syncClub(me: me, club: club) }
        var polls = 0
        while loads() == 0 && !StubURLProtocol.log.contains(where: { $0.path.hasSuffix("/club/keys") }) {
            polls += 1
            if polls > 500 { return XCTFail("the club keys were never asked for") }
            try await Task.sleep(for: .milliseconds(10))
        }
        m.forget()
        await sync.value
        XCTAssertTrue(m.scopeKeys.isEmpty)
        XCTAssertNil(m.seal("Montag", .listName, row: newId()))
    }
}
