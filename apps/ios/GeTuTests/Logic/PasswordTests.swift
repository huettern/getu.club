import XCTest
@testable import GeTu

/// The password rule (cases of apps/web/src/password.test.ts) and «Passwort ändern» against stubbed answers.
@MainActor
final class PasswordTests: XCTestCase {
    private let account = "11111111-1111-4111-8111-111111111111"
    private let salt = Bytes(repeating: 7, count: 16)
    private var saved: URLSession!

    override func setUp() {
        saved = Api.session
        let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [StubURLProtocol.self]
        Api.session = URLSession(configuration: c)
        StubURLProtocol.log = []; StubURLProtocol.handler = nil
    }

    override func tearDown() {
        Api.session = saved
        StubURLProtocol.handler = nil
        UserDefaults.standard.removeObject(forKey: "getu.preloginSeen")
    }

    func testTheRuleNamesEachReason() {
        let words = ["lea.zimmermann1", "Lea Zimmermann"]
        for (pw, reason) in [("short", PasswordProblem.tooShort), ("schatz2024!!", .common), ("Password1!", .common), ("ＳＣＨＡＴＺ2024!!", .common), ("aaaaaaaaaaaa", .common), ("Lea.Zimmermann2024", .personal), ("zimmermannLEA!getu", .personal)] {
            XCTAssertEqual(passwordProblem(pw, minLength: 10, words: words), reason, pw)
        }
        XCTAssertNil(passwordProblem("lea likes purple horses", minLength: 10, words: words))
        let odd = ["a.b+c(d@x", "Lea", "Zi", ".*"]
        XCTAssertEqual(passwordProblem("0123456789", minLength: 10, words: odd), .common)
        XCTAssertNil(passwordProblem("lea.*(.*)xyz!!", minLength: 10, words: odd))
        XCTAssertNil(passwordProblem("qpzxmvbn", minLength: 8, words: []))
        XCTAssertEqual(passwordProblem("qpzxmvbn", minLength: 9, words: []), .tooShort)
        XCTAssertNil(passwordProblem("ﬁﬁﬁﬁﬁ", minLength: 10, words: []))
        XCTAssertEqual(lengthProblem(String(repeating: "😀", count: 5), 5), "")
        XCTAssertEqual(lengthProblem(String(repeating: "😀", count: 129), 10), "Das Passwort darf höchstens 128 Zeichen haben.")
    }

    private func json(_ o: Any) -> Data { try! JSONSerialization.data(withJSONObject: o) }

    /// The account key of `account`, its password row under `old`.
    private func serve(old: String, amk: Bytes) {
        let id = uuidBytes(account)!, k = Keys.derive(password: old, KdfParams(salt: salt, ops: 3, mem: 64 << 20))!, keys = Keys.newAccountKeys()
        let row: [String: Any] = ["suite": 1, "xPk": keys.xPk.b64u, "sPk": keys.sPk.b64u, "sig": Keys.selfSig(keys, accountId: id).b64u, "sealAmk": Keys.sealAmk(amk, keys, accountId: id).b64u,
            "unlocks": [["id": account, "method": "password", "methodId": "", "wrapped": Keys.wrapAmk(amk, key: k.unlockKey, accountId: id, method: "password").b64u, "createdAt": "2026-01-01T00:00:00Z"]], "createdAt": "2026-01-01T00:00:00Z"]
        let pre = json(["salt": salt.b64u, "opsLimit": 3, "memLimit": 64 << 20]), ak = json(row)
        StubURLProtocol.handler = { m, p, _ in
            p.hasSuffix("/auth/prelogin") ? .init(body: pre) : m == "PUT" ? .init(status: 204) : .init(body: ak)
        }
    }

    private var me: Components.Schemas.Me {
        try! JSONDecoder.api.decode(Components.Schemas.Me.self, from: json(["id": account, "accountId": account, "name": "Lea", "email": "lea@example.org", "emailVerified": true, "roles": [String](), "platformAdmin": false, "usernameLoginUntil": NSNull()]))
    }

    func testAChangeRewrapsTheKeyAndSendsNoPassword() async throws {
        let amk = Keys.random(32), old = "altes Kennwort lang", new = "neues Kennwort lang"
        serve(old: old, amk: amk)
        try await KeyModel().changePassword(me: me, old: old, new: new)
        let put = try XCTUnwrap(StubURLProtocol.log.last)
        XCTAssertEqual(put.method, "PUT")
        XCTAssertTrue(put.path.hasSuffix("/account/password"))
        let sent = String(decoding: put.body, as: UTF8.self)
        XCTAssertFalse(sent.contains(old) || sent.contains(new))
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: put.body) as? [String: Any])
        let v = try XCTUnwrap(body["password"] as? [String: Any])
        let newSalt = try XCTUnwrap(Bytes(b64u: v["salt"] as? String ?? ""))
        let k = Keys.derive(password: new, KdfParams(salt: newSalt, ops: 3, mem: 64 << 20))!
        XCTAssertEqual(v["authKey"] as? String, k.authKey.b64u)
        let wrapped = try XCTUnwrap(Bytes(b64u: body["wrapped"] as? String ?? ""))
        XCTAssertEqual(Keys.unwrapAmk(wrapped, key: k.unlockKey, accountId: uuidBytes(account)!, method: "password"), amk)
    }

    func testAWrongOldPasswordSendsNothing() async {
        serve(old: "altes Kennwort lang", amk: Keys.random(32))
        do { try await KeyModel().changePassword(me: me, old: "falsch geraten", new: "neues Kennwort lang"); XCTFail() }
        catch { XCTAssertEqual(changeError(error), "Das alte Passwort stimmt nicht.") }
        XCTAssertFalse(StubURLProtocol.log.contains { $0.method == "PUT" })
    }
}
