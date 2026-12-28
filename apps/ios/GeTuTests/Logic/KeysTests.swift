import XCTest
@testable import GeTu

/// The shared vectors of `crypto/vectors/v1/keys.json` (crypto spec §12): every client reproduces the same bytes and refuses the same cases.
final class KeysTests: XCTestCase {
    private typealias Case = [String: Any]
    private lazy var root: Case = {
        let url = Bundle(for: Self.self).url(forResource: "keys", withExtension: "json")!
        return try! JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! Case
    }()
    private func cases(_ k: String) -> [Case] { root[k] as! [Case] }
    private func hex(_ c: Case, _ k: String) -> Bytes { Bytes(hex: c[k] as! String)! }
    private func failing(_ c: Case) -> Bool { c["fails"] as? Bool == true }
    /// The 16 raw bytes as the uuid the API (and a roster entry) spells.
    private func uuid(_ b: Bytes) -> String {
        let h = b.hex; let p = [0, 8, 12, 16, 20, 32].map { h.index(h.startIndex, offsetBy: $0) }
        return (0..<5).map { String(h[p[$0]..<p[$0 + 1]]) }.joined(separator: "-")
    }

    func testPasswordDerivation() throws {
        for c in cases("password_derivation") {
            let name = c["name"] as! String
            let p = Keys.checkParams(salt: hex(c, "pw_salt"), ops: c["ops"] as! Int, mem: c["mem"] as! Int)!
            let k = try XCTUnwrap(Keys.derive(password: c["password"] as! String, p), name)
            XCTAssertEqual(k.authKey, hex(c, "auth_key"), name)
            XCTAssertEqual(k.unlockKey, hex(c, "unlock_key"), name)
        }
    }

    func testParametersBelowTheFloorAreRefused() {
        let salt = Bytes(repeating: 1, count: 16)
        XCTAssertNotNil(Keys.checkParams(salt: salt, ops: 3, mem: 64 << 20))
        XCTAssertNil(Keys.checkParams(salt: salt, ops: 2, mem: 64 << 20))
        XCTAssertNil(Keys.checkParams(salt: salt, ops: 3, mem: 32 << 20))
        XCTAssertNil(Keys.checkParams(salt: Bytes(repeating: 1, count: 15), ops: 3, mem: 64 << 20))
        XCTAssertNil(Keys.checkParams(salt: salt, ops: 3, mem: 4 << 30))
    }

    func testAccountKeyAndSealAmk() throws {
        let a = root["account_key"] as! Case, id = hex(a, "account_id")
        let k = try XCTUnwrap(Keys.accountKeys(xSk: hex(a, "ik_x_sk"), sSeed: hex(a, "ik_s_seed")))
        XCTAssertEqual(k.xPk, hex(a, "ik_x_pk"))
        XCTAssertEqual(k.sPk, hex(a, "ik_s_pk"))
        XCTAssertEqual(Keys.selfSig(k, accountId: id), hex(a, "sig"))
        XCTAssertTrue(Keys.verifySelfSig(xPk: k.xPk, sPk: k.sPk, sig: hex(a, "sig"), accountId: id))
        XCTAssertFalse(Keys.verifySelfSig(xPk: k.xPk, sPk: k.sPk, sig: hex(a, "sig"), accountId: hex(a, "ik_x_pk").prefix(16).map { $0 }))
        for c in cases("seal_amk") {
            let ad = hex(c, "ad"), amk = hex(c, "amk"), boxed = hex(c, "seal_amk")
            if failing(c) { XCTAssertNil(Keys.openAmk(amk, sealAmk: boxed, accountId: Bytes(ad.suffix(16)))); continue }
            XCTAssertEqual(Keys.sealAmk(amk, k, accountId: id, nonce: hex(c, "nonce")), boxed)
            let opened = try XCTUnwrap(Keys.openAmk(amk, sealAmk: boxed, accountId: id))
            XCTAssertEqual(opened.xPk, k.xPk); XCTAssertEqual(opened.sPk, k.sPk)
        }
    }

    func testUnlockWraps() throws {
        let id = hex(root["account_key"] as! Case, "account_id")
        let amk = hex(cases("seal_amk")[0], "amk")
        for c in cases("account_unlock") {
            let name = c["name"] as! String, method = c["method"] as! String, mid = hex(c, "method_id")
            let wrapped = hex(c, "wrapped")
            // The offered method is the one the case names; the failing ones change the method or the suite.
            let opened = Keys.unwrapAmk(wrapped, key: hex(c, "wrap_key"), accountId: id, method: method, methodId: mid)
            if failing(c) { XCTAssertNil(opened, name); continue }
            XCTAssertEqual(opened, amk, name)
            XCTAssertEqual(Keys.wrapAmk(amk, key: hex(c, "wrap_key"), accountId: id, method: method, methodId: mid, nonce: hex(c, "nonce")), wrapped, name)
        }
        let pk = cases("account_unlock").first { ($0["method"] as! String) == "passkey" }!, rec = cases("account_unlock").first { ($0["name"] as! String) == "unlock_recovery" }!
        XCTAssertEqual(Keys.passkeyWrapKey(prf: hex(pk, "prf_output")), hex(pk, "wrap_key"))
        XCTAssertEqual(Keys.recoveryWrapKey(secret: hex(rec, "recovery_secret")), hex(rec, "wrap_key"))
    }

    func testRecoverySheet() {
        for c in cases("recovery_sheet") {
            let name = c["name"] as! String
            if failing(c) { XCTAssertNil(Keys.Sheet.parse(c["text"] as! String), name); continue }
            if let s = c["recovery_secret"] as? String {
                if c["body"] != nil { XCTAssertEqual(Keys.Sheet.text(Bytes(hex: s)!), c["text"] as? String, name) }
                XCTAssertEqual(Keys.Sheet.parse(c["text"] as! String), Bytes(hex: s), name)
            }
            if let n = c["normalised"] as? String { XCTAssertEqual(Keys.Sheet.parse(n), Keys.Sheet.parse(c["text"] as! String), name) }
        }
        let s = Keys.random(32)
        XCTAssertEqual(Keys.Sheet.parse(Keys.Sheet.text(s)), s)
    }

    // MARK: Roster and wraps

    private var club: [String: Any] { root["club_roster"] as! [String: Any] }
    private var clubId: Bytes { hex(club, "club_id") }
    private func items(_ c: [Case]) -> [Case] { c }
    /// The signer account of an entry or wrap: the account of the roster whose `s_pk` signed it.
    private func signerAccount(_ pk: Bytes) -> String {
        var all = (club["entries"] as! [Case]).map { $0["entry"] as! Case }
        all += [(club["fork"] as! Case)["entry"] as! Case, (club["entry_6_by_coach"] as! Case)["entry"] as! Case]
        for c in (club["cases"] as! [Case]) + (club["refused"] as! [Case]) { all += (c["entries"] as! [Case]).map { $0["entry"] as! Case } }
        return all.first { ($0["s_pk"] as? String) == pk.hex }.map { $0["account_id"] as! String } ?? "unknown"
    }
    private func chain(_ list: [Case]) -> [(raw: Bytes, sig: Bytes, signer: String)] {
        list.map { (hex($0, "canonical"), hex($0, "sig"), signerAccount(hex($0, "signer_pk"))) }
    }
    private var entries: [Case] { club["entries"] as! [Case] }

    func testRosterChain() throws {
        let r = try XCTUnwrap(Keys.Roster.verify(chain(entries), clubId: clubId))
        XCTAssertEqual(r.seq, 5)
        XCTAssertEqual(r.head, hex(club, "head"))
        // The recovery key comes from the chain only.
        XCTAssertEqual(r.recoveryKey, hex(cases("club_key_wrap")[1], "recipient_pk"))
        XCTAssertTrue(r.extends(seq: 5, hash: hex(club, "head")))
    }

    func testRosterOwnKeyCases() throws {
        for c in club["cases"] as! [Case] {
            let name = c["name"] as! String, es = c["entries"] as! [Case]
            let r = try XCTUnwrap(Keys.Roster.verify(chain(es), clubId: clubId), name)
            XCTAssertEqual(r.head, hex(c, "head"), name)
            for o in c["own"] as! [Case] {
                var mine = Keys.newAccountKeys(); mine.xPk = hex(o, "x_pk"); mine.sPk = hex(o, "s_pk")
                XCTAssertEqual(r.isOwn(o["account_id"] as! String, mine), o["own"] as? Bool, name)
            }
        }
    }

    func testRosterTakesFromTheSheetKeyOnlyAnAdminsNewKey() throws {
        for c in try XCTUnwrap(club["refused"] as? [Case]) {
            let name = c["name"] as! String, es = c["entries"] as! [Case]
            XCTAssertNotNil(Keys.Roster.verify(chain(Array(es.dropLast())), clubId: clubId), name)
            XCTAssertNil(Keys.Roster.verify(chain(es), clubId: clubId), name)
        }
    }

    func testRosterRefusesAForkAndAForeignSigner() throws {
        let fork = club["fork"] as! Case
        // The fork is a well-formed entry 5 on head 4, so only the head stored on this device exposes it.
        let r = try XCTUnwrap(Keys.Roster.verify(chain(Array(entries[..<4]) + [fork]), clubId: clubId))
        XCTAssertFalse(r.extends(seq: 5, hash: hex(club, "head")))
        XCTAssertTrue(r.extends(seq: 4, hash: hex(entries[3], "hash")))
        // A chain that stops before the stored head is a truncation.
        let short = try XCTUnwrap(Keys.Roster.verify(chain(Array(entries[..<3])), clubId: clubId))
        XCTAssertFalse(short.extends(seq: 5, hash: hex(club, "head")))
        XCTAssertNil(Keys.Roster.verify(chain(entries + [club["entry_6_by_coach"] as! Case]), clubId: clubId))
        // A flipped signature byte, and an entry that is not the canonical form of its content.
        var bad = chain(entries); bad[2].sig[0] ^= 1
        XCTAssertNil(Keys.Roster.verify(bad, clubId: clubId))
        var loose = chain(entries); loose[0].raw = Bytes(String(decoding: loose[0].raw, as: UTF8.self).replacingOccurrences(of: "\"at\":", with: "\"at\": ").utf8)
        XCTAssertNil(Keys.Roster.verify(loose, clubId: clubId))
    }

    func testOwnKeyCheck() throws {
        let r = try XCTUnwrap(Keys.Roster.verify(chain(entries), clubId: clubId))
        let w = cases("club_key_wrap")[0]
        let kp = try XCTUnwrap(Keys.sodium.box.keyPair(seed: hex(w, "recipient_x_seed")))
        let seed = Keys.random(32)
        var mine = try XCTUnwrap(Keys.accountKeys(xSk: kp.secretKey, sSeed: seed))
        let id = uuid(hex(w, "account_id"))
        // The roster lists this account with the same encryption key but another signing key: not this device's key.
        XCTAssertEqual(r.isOwn(id, mine), false)
        mine.sPk = Bytes(hex: (entries.map { $0["entry"] as! Case }.first { ($0["account_id"] as! String) == id }!["s_pk"] as! String))!
        XCTAssertEqual(r.isOwn(id, mine), true)
        mine.xPk[0] ^= 1
        XCTAssertEqual(r.isOwn(id, mine), false)
        XCTAssertNil(r.isOwn("00000000-0000-0000-0000-0000000000aa", mine))
    }

    func testClubKeyWraps() throws {
        let r = try XCTUnwrap(Keys.Roster.verify(chain(entries), clubId: clubId))
        for c in cases("club_key_wrap") where c["account_id"] is String {
            let name = c["name"] as! String
            let kp = try XCTUnwrap(Keys.sodium.box.keyPair(seed: hex(c, "recipient_x_seed")))
            let mine = try XCTUnwrap(Keys.accountKeys(xSk: kp.secretKey, sSeed: Keys.random(32)))
            let ck = Keys.openWrap(scope: c["scope"] as! Int, epoch: c["epoch"] as! Int, current: c["epoch"] as! Int, accountId: uuid(hex(c, "account_id")), wrapped: hex(c, "wrapped"),
                                   signer: signerAccount(hex(c, "signer_pk")), sig: hex(c, "sig"), clubId: hex(c, "club_id"), mine: mine, roster: r).ck
            if failing(c) { XCTAssertNil(ck, name) } else { XCTAssertEqual(ck, hex(c, "ck"), name) }
        }
    }

    func testClubKeyWrapSigners() throws {
        let v = try XCTUnwrap(root["club_key_wrap_signer"] as? Case), cs = try XCTUnwrap(v["cases"] as? [Case])
        let es = try XCTUnwrap(v["entries"] as? [Case])
        // The founder signed every entry of this chain.
        let accounts = es.compactMap { ($0["entry"] as? Case)?["account_id"] as? String }
        XCTAssertEqual(accounts.count, es.count)
        let r = try XCTUnwrap(Keys.Roster.verify(es.map { e in
            (Bytes(hex: e["canonical"] as? String ?? "") ?? [], Bytes(hex: e["sig"] as? String ?? "") ?? [], accounts[0]) }, clubId: Bytes(hex: v["club_id"] as? String ?? "") ?? []))
        XCTAssertEqual(r.head, Bytes(hex: v["head"] as? String ?? ""))
        for c in cs {
            let name = c["name"] as? String ?? "?"
            guard let scope = c["scope"] as? Int, let epoch = c["epoch"] as? Int, let cur = c["current_epoch"] as? Int, let account = c["account_id"] as? String,
                  let seed = Bytes(hex: c["recipient_x_seed"] as? String ?? ""), let wrapped = Bytes(hex: c["wrapped"] as? String ?? ""), let sig = Bytes(hex: c["sig"] as? String ?? ""),
                  let signer = c["signer_account_id"] as? String, let clubId = Bytes(hex: c["club_id"] as? String ?? ""), let acc = Bytes(hex: account),
                  let kp = Keys.sodium.box.keyPair(seed: seed), let mine = Keys.accountKeys(xSk: kp.secretKey, sSeed: Keys.random(32)) else { XCTFail("fields of \(name)"); continue }
            let o = Keys.openWrap(scope: scope, epoch: epoch, current: cur, accountId: uuid(acc), wrapped: wrapped, signer: signer, sig: sig, clubId: clubId, mine: mine, roster: r)
            if c["opens"] as? Bool == true { XCTAssertEqual(o.ck, Bytes(hex: c["ck"] as? String ?? ""), name) } else { XCTAssertNil(o.ck, name) }
            XCTAssertEqual(o.formerAdmin, c["skip_warning"] as? Bool, name)
        }
    }

    // MARK: Roster rules made up here (the vectors have no admin key to sign with)

    private func signed(_ admin: AccountKeys, _ clubId: Bytes, _ entry: [String: Any]) -> (raw: Bytes, sig: Bytes, signer: String) {
        let raw = Bytes(try! JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys, .withoutEscapingSlashes]))
        return (raw, Keys.sodium.sign.signature(message: Keys.ascii("getu/v1/roster|") + clubId + raw, secretKey: admin.sSk)!, "00000000-0000-4000-8000-000000000001")
    }

    func testARoleChangeCarriesTheKeysOfItsEntry() throws {
        let admin = Keys.newAccountKeys(), other = Keys.newAccountKeys(), club = Keys.random(16)
        let id = "00000000-0000-4000-8000-000000000001"
        func entry(_ seq: Int, _ prev: Bytes, _ kind: String, _ k: AccountKeys, _ roles: [String]) -> [String: Any] {
            ["seq": seq, "prev_hash": prev.hex, "kind": kind, "account_id": id, "roles": roles, "at": "2026-01-01T00:00:00Z", "x_pk": k.xPk.hex, "s_pk": k.sPk.hex]
        }
        let e1 = signed(admin, club, entry(1, Bytes(repeating: 0, count: 32), "member_added", admin, ["club_admin", "head_coach"]))
        let r1 = try XCTUnwrap(Keys.Roster.verify([e1], clubId: club))
        XCTAssertEqual(r1.isOwn(id, admin), true)
        let e2 = signed(admin, club, entry(2, r1.head, "role_changed", other, ["club_admin"]))
        let r2 = try XCTUnwrap(Keys.Roster.verify([e1, e2], clubId: club))
        XCTAssertEqual(r2.isOwn(id, admin), false)
        XCTAssertEqual(r2.isOwn(id, other), true)
        // A change after a removal makes the account a member again.
        let (id2, third, again) = ("00000000-0000-4000-8000-000000000002", Keys.newAccountKeys(), Keys.newAccountKeys())
        func other2(_ seq: Int, _ prev: Bytes, _ kind: String, _ k: AccountKeys) -> (raw: Bytes, sig: Bytes, signer: String) {
            var e = entry(seq, prev, kind, k, kind == "member_removed" ? [] : ["coach"]); e["account_id"] = id2
            return signed(other, club, e)
        }
        let e3 = other2(3, r2.head, "member_added", third)
        let r3 = try XCTUnwrap(Keys.Roster.verify([e1, e2, e3], clubId: club))
        let e4 = other2(4, r3.head, "member_removed", third)
        let r4 = try XCTUnwrap(Keys.Roster.verify([e1, e2, e3, e4], clubId: club))
        XCTAssertNil(r4.isOwn(id2, third))
        let e5 = other2(5, r4.head, "key_changed", again)
        XCTAssertEqual(Keys.Roster.verify([e1, e2, e3, e4, e5], clubId: club)?.isOwn(id2, again), true)
        // A key of the wrong length is refused.
        var short = entry(2, r1.head, "role_changed", other, ["club_admin"]); short["x_pk"] = String(other.xPk.hex.dropLast(2))
        XCTAssertNil(Keys.Roster.verify([e1, signed(admin, club, short)], clubId: club))
        // A recovery_key entry has the nil uuid and no roles; its s_pk is absent in the old form, never null.
        var crk = entry(2, r1.head, "recovery_key", other, []); crk["account_id"] = "00000000-0000-0000-0000-000000000000"
        let new = try XCTUnwrap(Keys.Roster.verify([e1, signed(admin, club, crk)], clubId: club))
        XCTAssertEqual(new.crkS, other.sPk)
        crk["s_pk"] = NSNull()
        XCTAssertNil(Keys.Roster.verify([e1, signed(admin, club, crk)], clubId: club))
        crk["s_pk"] = nil
        let old = try XCTUnwrap(Keys.Roster.verify([e1, signed(admin, club, crk)], clubId: club))
        XCTAssertEqual(old.recoveryKey, other.xPk)
        // A later entry of the old form leaves no older signing key behind.
        var next = entry(3, new.head, "recovery_key", other, []); next["account_id"] = crk["account_id"]; next["s_pk"] = nil
        var first = crk; first["s_pk"] = other.sPk.hex
        let both = try XCTUnwrap(Keys.Roster.verify([e1, signed(admin, club, first), signed(admin, club, next)], clubId: club))
        XCTAssertNil(both.crkS)
    }

    func testTheSheetReaderIgnoresAnyWhitespace() {
        let s = Keys.random(32), t = Keys.Sheet.text(s).replacingOccurrences(of: "-", with: "\n\t ")
        XCTAssertEqual(Keys.Sheet.parse(t), s)
    }
}
