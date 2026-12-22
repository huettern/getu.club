import XCTest
@testable import GeTu

/// Answers every request of the app's `URLSession` from a closure and records it.
final class StubURLProtocol: URLProtocol {
    struct Reply { var status = 200; var headers: [String: String] = [:]; var body = Data() }
    nonisolated(unsafe) static var handler: ((String, String, Data) -> Reply)?
    nonisolated(unsafe) static var log: [(method: String, path: String, body: Data)] = []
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
        Self.lock.lock(); Self.log.append((m, p, body)); let h = Self.handler; Self.lock.unlock()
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

    func testPrelogin404OnAFreshDeviceKeepsTheOldFlow() async throws {
        StubURLProtocol.handler = { _, p, _ in p.hasSuffix("/auth/session") ? .init(headers: ["Set-Cookie": "getu_session=x; Path=/"], body: self.me) : self.problem(404, "not_found") }
        _ = try await KeyModel().login("lea@example.org", "geheim")
        XCTAssertEqual(paths, ["auth/prelogin", "auth/session"])
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: StubURLProtocol.log[1].body) as? [String: String])
        XCTAssertEqual(body, ["login": "lea@example.org", "password": "geheim"])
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
}
