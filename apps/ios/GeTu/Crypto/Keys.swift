import Clibsodium
import Foundation
import Sodium

typealias Bytes = [UInt8]

extension Array where Element == UInt8 {
    var hex: String { map { String(format: "%02x", $0) }.joined() }
    /// Base64url without padding, as every byte string of the API.
    var b64u: String { Data(self).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }

    init?(hex s: String) {
        guard s.count % 2 == 0 else { return nil }
        var out = Bytes(), i = s.startIndex
        while i < s.endIndex {
            let j = s.index(i, offsetBy: 2)
            guard let b = UInt8(s[i..<j], radix: 16) else { return nil }
            out.append(b); i = j
        }
        self = out
    }

    init?(b64u s: String) {
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        t += String(repeating: "=", count: (4 - t.count % 4) % 4)
        guard let d = Data(base64Encoded: t) else { return nil }
        self = Bytes(d)
    }
}

/// A uuid as its 16 raw bytes (the form every `ad` and signature of the crypto spec uses); nil for anything else.
func uuidBytes(_ s: String) -> Bytes? { UUID(uuidString: s).map { u in withUnsafeBytes(of: u.uuid) { Bytes($0) } } }

func uuidString(_ b: Bytes) -> String { UUID(uuid: b.withUnsafeBytes { $0.load(as: uuid_t.self) }).uuidString.lowercased() }

/// The account's keys (crypto spec §4.1): `xSk`/`xPk` receive wrapped keys, `sSk` (libsodium's 64-byte form of the seed) signs.
struct AccountKeys {
    var xSk: Bytes, xPk: Bytes, sSk: Bytes, sPk: Bytes
}

struct KdfParams: Equatable { var salt: Bytes; var ops: Int; var mem: Int }

/// Crypto spec §2 to §7 for the keys the app holds: pure functions over libsodium (swift-sodium), checked against `crypto/vectors/v1/keys.json`.
/// Nonces are an argument only so the vectors can fix them; callers leave it out and get a random one.
enum Keys {
    // libsodium is initialised once and `Sodium` holds no state.
    nonisolated(unsafe) static let sodium = Sodium()
    static let suite: UInt8 = 1
    static let opsFloor = 3, memFloor = 64 << 20
    // Above the floor a server could ask for any cost; a client stops at a few times the default instead of letting a hostile answer exhaust its memory.
    static let opsCap = 12, memCap = 512 << 20

    static func ascii(_ s: String) -> Bytes { Bytes(s.utf8) }
    static func hash(_ m: Bytes) -> Bytes { sodium.genericHash.hash(message: m, outputLength: 32)! }
    static func kdf(_ key: Bytes, _ id: UInt64, _ context: String) -> Bytes { sodium.keyDerivation.derive(secretKey: key, index: id, length: 32, context: context)! }
    static func random(_ n: Int) -> Bytes { sodium.randomBytes.buf(length: n)! }
    static func be32(_ n: Int) -> Bytes { (0..<4).map { UInt8((n >> (24 - 8 * $0)) & 0xff) } }

    // MARK: Password (§4.2)

    /// `prelogin` parameters the client accepts: at least ops 3 and 64 MiB (a lower answer would give a cheaper `auth_key`, so nothing is derived) and a 16-byte salt.
    static func checkParams(salt: Bytes, ops: Int, mem: Int) -> KdfParams? {
        salt.count == 16 && (opsFloor...opsCap).contains(ops) && (memFloor...memCap).contains(mem) ? KdfParams(salt: salt, ops: ops, mem: mem) : nil
    }

    /// `auth_key` (sent to the server) and `unlock_key` (never leaves the device) of a password, after NFKC and UTF-8.
    static func derive(password: String, _ p: KdfParams) -> (authKey: Bytes, unlockKey: Bytes)? {
        guard var root = sodium.pwHash.hash(outputLength: 32, passwd: Bytes(password.precomposedStringWithCompatibilityMapping.utf8), salt: p.salt, opsLimit: p.ops, memLimit: p.mem, alg: .Argon2ID13) else { return nil }
        defer { sodium.utils.zero(&root) }
        return (kdf(root, 1, "getuAUTH"), kdf(root, 2, "getuUNLK"))
    }

    // MARK: AEAD

    /// `nonce (24) || XChaCha20-Poly1305(key, nonce, msg, ad)`.
    static func seal(_ key: Bytes, _ msg: Bytes, ad: Bytes, nonce: Bytes? = nil) -> Bytes {
        let n = nonce ?? random(24)
        var out = Bytes(repeating: 0, count: msg.count + 16); var len: UInt64 = 0
        crypto_aead_xchacha20poly1305_ietf_encrypt(&out, &len, msg, UInt64(msg.count), ad, UInt64(ad.count), nil, n, key)
        return n + out
    }

    static func open(_ key: Bytes, _ boxed: Bytes, ad: Bytes) -> Bytes? {
        guard boxed.count >= 40, key.count == 32 else { return nil }
        return sodium.aead.xchacha20poly1305ietf.decrypt(authenticatedCipherText: Bytes(boxed[24...]), secretKey: key, nonce: Bytes(boxed[..<24]), additionalData: ad)
    }

    // MARK: Account key (§4.1)

    static func newAccountKeys() -> AccountKeys {
        let xSk = random(32)
        return accountKeys(xSk: xSk, sSeed: random(32))!
    }

    static func accountKeys(xSk: Bytes, sSeed: Bytes) -> AccountKeys? {
        var xPk = Bytes(repeating: 0, count: 32)
        guard xSk.count == 32, crypto_scalarmult_base(&xPk, xSk) == 0, let s = sodium.sign.keyPair(seed: sSeed) else { return nil }
        return AccountKeys(xSk: xSk, xPk: xPk, sSk: s.secretKey, sPk: s.publicKey)
    }

    /// `seal_amk`: `account_secrets = suite || ik_x.sk || ik_s seed` under `amk`.
    static func sealAmk(_ amk: Bytes, _ k: AccountKeys, accountId: Bytes, nonce: Bytes? = nil) -> Bytes {
        seal(amk, [suite] + k.xSk + k.sSk[..<32], ad: ascii("getu/v1/account|") + accountId, nonce: nonce)
    }

    static func openAmk(_ amk: Bytes, sealAmk: Bytes, accountId: Bytes) -> AccountKeys? {
        guard let s = open(amk, sealAmk, ad: ascii("getu/v1/account|") + accountId), s.count == 65, s[0] == suite else { return nil }
        return accountKeys(xSk: Bytes(s[1..<33]), sSeed: Bytes(s[33...]))
    }

    static func selfSig(_ k: AccountKeys, accountId: Bytes) -> Bytes {
        sodium.sign.signature(message: ascii("getu/v1/pk|") + accountId + k.xPk + k.sPk, secretKey: k.sSk)!
    }

    static func verifySelfSig(xPk: Bytes, sPk: Bytes, sig: Bytes, accountId: Bytes) -> Bool {
        sodium.sign.verify(message: ascii("getu/v1/pk|") + accountId + xPk + sPk, publicKey: sPk, signature: sig)
    }

    // MARK: Unlock wraps (§4.1)

    static func passkeyWrapKey(prf: Bytes) -> Bytes { kdf(prf, 1, "getuPRF_") }
    static func recoveryWrapKey(secret: Bytes) -> Bytes { kdf(secret, 1, "getuREC_") }

    private static func amkAd(_ accountId: Bytes, _ method: String, _ methodId: Bytes) -> Bytes { ascii("getu/v1/amk|") + accountId + ascii(method) + methodId }

    /// `suite || nonce || ciphertext`; a client refuses a suite byte it does not know.
    static func wrapAmk(_ amk: Bytes, key: Bytes, accountId: Bytes, method: String, methodId: Bytes = [], nonce: Bytes? = nil) -> Bytes {
        [suite] + seal(key, amk, ad: amkAd(accountId, method, methodId), nonce: nonce)
    }

    static func unwrapAmk(_ wrapped: Bytes, key: Bytes, accountId: Bytes, method: String, methodId: Bytes = []) -> Bytes? {
        guard wrapped.first == suite, let amk = open(key, Bytes(wrapped.dropFirst()), ad: amkAd(accountId, method, methodId)), amk.count == 32 else { return nil }
        return amk
    }

    // MARK: Recovery sheet (§7)

    enum Sheet {
        static let alphabet = Bytes("0123456789ABCDEFGHJKMNPQRSTVWXYZ".utf8)

        private static func checksum(_ secret: Bytes) -> Bytes {
            let h = Keys.hash(Keys.ascii("getu/v1/recovery-sheet|") + secret)
            let v = Int(h[0]) << 2 | Int(h[1]) >> 6
            return [alphabet[v >> 5], alphabet[v & 31]]
        }

        /// 52 Crockford base32 characters (256 bits and 4 zero bits) and 2 checksum characters, in groups of 4.
        static func text(_ secret: Bytes) -> String {
            let body = (0..<52).map { i -> UInt8 in
                alphabet[(0..<5).reduce(0) { v, j in let k = i * 5 + j; return v << 1 | (k < 256 ? Int(secret[k / 8] >> (7 - UInt8(k % 8))) & 1 : 0) }]
            }
            let all = String(decoding: body + checksum(secret), as: UTF8.self)
            return stride(from: 0, to: all.count, by: 4).map { i in String(all.dropFirst(i).prefix(4)) }.joined(separator: "-")
        }

        /// The secret of a typed sheet (any case, whitespace or hyphens, `O`, `I`, `L` read as `0`, `1`, `1`); nil for a wrong length, a character outside the alphabet, a bad checksum or non-zero pad bits.
        static func parse(_ text: String) -> Bytes? {
            let s = Bytes(text.uppercased().filter { !$0.isWhitespace && $0 != "-" }.map { $0 == "O" ? "0" : $0 == "I" || $0 == "L" ? "1" : $0 }.map(String.init).joined().utf8)
            guard s.count == 54 else { return nil }
            var vals = [Int]()
            for c in s { guard let v = alphabet.firstIndex(of: c) else { return nil }; vals.append(v) }
            var bits = [UInt8]()
            for v in vals[..<52] { for j in (0..<5).reversed() { bits.append(UInt8(v >> j & 1)) } }
            guard bits[256...].allSatisfy({ $0 == 0 }) else { return nil }
            let secret = (0..<32).map { i in (0..<8).reduce(UInt8(0)) { $0 << 1 | bits[i * 8 + $1] } }
            return Bytes(s[52...]) == checksum(secret) ? secret : nil
        }
    }

    // MARK: Club keys (§6.2, §6.3)

    /// A club's roster after every entry of the chain has been checked (§6.3); `nil` from `verify` means the chain is refused.
    struct Roster {
        struct Member { var xPk: Bytes; var sPk: Bytes?; var roles: [String]; var removed = false }
        var members: [String: Member] = [:]
        var head = Bytes(repeating: 0, count: 32)
        var seq = 0
        /// Hash of every entry by `seq`, to compare with the head stored on this device.
        var hashes: [Int: Bytes] = [:]
        /// `crk.pk`: the latest `recovery_key` entry, and nowhere else.
        var recoveryKey: Bytes?
        /// `crk_s.pk` of that same entry (ADR 0028); nil in an entry of the old form.
        var crkS: Bytes?
        /// Every `s_pk` an account had in an entry that listed club_admin (ADR 0021 decision 1): what a former admin's older wrap may be signed with.
        var adminKeys: [String: [Bytes]] = [:]

        func admin(_ accountId: String) -> Member? { members[accountId].flatMap { !$0.removed && $0.roles.contains("club_admin") && $0.sPk != nil ? $0 : nil } }

        /// True when `seq` and `hash` (the head stored on this device) are part of this chain; false is a fork or a truncation.
        func extends(seq s: Int, hash h: Bytes) -> Bool { s == 0 || hashes[s] == h }

        /// `nil` when this account is not in the roster yet; false when the roster lists another key for it (the own-key check).
        func isOwn(_ accountId: String, _ k: AccountKeys) -> Bool? {
            guard let m = members[accountId], !m.removed else { return nil }
            return m.xPk == k.xPk && m.sPk == k.sPk
        }

        /// Checks every entry: canonical JSON, `seq` and `prev_hash` extend the chain, the signature is by a club_admin of the roster so far (the first entry by its own account), or by `crkS` for a listed admin's new key.
        static func verify(_ entries: [(raw: Bytes, sig: Bytes, signer: String)], clubId: Bytes) -> Roster? {
            var r = Roster()
            for e in entries {
                guard let o = (try? JSONSerialization.jsonObject(with: Data(e.raw))) as? [String: Any],
                      let canon = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys, .withoutEscapingSlashes]), Bytes(canon) == e.raw,
                      o["seq"] as? Int == r.seq + 1, let prev = (o["prev_hash"] as? String).flatMap({ Bytes(hex: $0) }), prev == r.head,
                      let kind = o["kind"] as? String, let account = o["account_id"] as? String, let roles = o["roles"] as? [String],
                      let xPk = (o["x_pk"] as? String).flatMap({ Bytes(hex: $0) }), xPk.count == 32 else { return nil }
                let sPk = (o["s_pk"] as? String).flatMap { Bytes(hex: $0) }
                guard sPk == nil || sPk!.count == 32, (o["s_pk"] == nil) == (sPk == nil) else { return nil }
                guard sPk != nil || (kind == "recovery_key" && r.seq > 0) else { return nil }
                let first = r.seq == 0
                func signed(_ pk: Bytes?) -> Bool { pk.map { sodium.sign.verify(message: ascii("getu/v1/roster|") + clubId + e.raw, publicKey: $0, signature: e.sig) } ?? false }
                /// The one entry `crk_s` may sign (§6.3): a listed club admin's new key with the same roles, whoever `signer` names.
                func released() -> Bool { kind == "key_changed" && r.admin(account).map { Set($0.roles) == Set(roles) } == true && signed(r.crkS) }
                guard signed(first ? (kind == "member_added" && roles.contains("club_admin") && e.signer == account ? sPk : nil) : r.admin(e.signer)?.sPk) || released() else { return nil }
                switch kind {
                case "member_added", "role_changed", "key_changed":
                    // The account's current keys and roles are those of its latest entry (§6.3).
                    guard kind == "member_added" || r.members[account] != nil else { return nil }
                    // Any entry but `member_removed` makes the account a member again, as the server does.
                    r.members[account] = Member(xPk: xPk, sPk: sPk, roles: roles)
                    if roles.contains("club_admin"), let k = sPk, !(r.adminKeys[account] ?? []).contains(k) { r.adminKeys[account, default: []].append(k) }
                case "member_removed":
                    guard var m = r.members[account] else { return nil }
                    m.removed = true; r.members[account] = m
                case "recovery_key":
                    guard account == "00000000-0000-0000-0000-000000000000", roles.isEmpty else { return nil }
                    r.recoveryKey = xPk; r.crkS = sPk
                default: return nil
                }
                r.head = hash(prev + e.raw); r.seq += 1; r.hashes[r.seq] = r.head
            }
            return r
        }
    }

    /// The scope key of a wrap addressed to this account (spec §6.2): `ck` is nil unless the suite is known, the scope is 1 to 3 or 131, the recipient is this account, the signer fits the roster and the signature covers club, scope, epoch, recipient and the wrapped bytes.
    /// Scopes 1 to 3 at `current` (the scope's epoch, 0 if unlisted) or above need a signer who is a club_admin now, with the current key; an older epoch and scope 131 accept any key the signer held as club_admin (ADR 0021 decision 1).
    /// `formerAdmin` is set when only the second rule would have accepted a wrap of the current epoch: not a forgery while the scope waits for its rotation.
    static func openWrap(scope: Int, epoch: Int, current: Int, accountId: String, wrapped: Bytes, signer: String, sig: Bytes, clubId: Bytes, mine: AccountKeys, roster: Roster) -> (ck: Bytes?, formerAdmin: Bool) {
        guard wrapped.first == suite, wrapped.count > 1, scope == 131 || (1...3).contains(scope), let acc = uuidBytes(accountId) else { return (nil, false) }
        let msg = ascii("getu/v1/wrap|") + clubId + [UInt8(scope)] + be32(epoch) + acc + hash(wrapped)
        func signed(_ pks: [Bytes]) -> Bool { pks.contains { sodium.sign.verify(message: msg, publicKey: $0, signature: sig) } }
        let past = roster.adminKeys[signer] ?? []
        if !signed(scope == 131 || epoch < current ? past : roster.admin(signer)?.sPk.map { [$0] } ?? []) { return (nil, scope != 131 && epoch == current && current > 0 && signed(past)) }
        guard let ck = sodium.box.open(anonymousCipherText: Bytes(wrapped.dropFirst()), recipientPublicKey: mine.xPk, recipientSecretKey: mine.xSk), ck.count == 32 else { return (nil, false) }
        return (ck, false)
    }
}
