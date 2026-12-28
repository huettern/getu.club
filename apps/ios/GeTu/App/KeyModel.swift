import Foundation
import Observation

/// Failures of the key flows that carry their own German text (`keyError`).
enum KeyFailure: Error, Equatable {
    /// `prelogin` named parameters below the floor (crypto spec §4.2); nothing was derived or sent.
    case weakParams
    /// `prelogin` is gone for a device that has seen it answer: the old password flow never comes back.
    case downgrade
    case wrongPassword, wrongSheet, noDevice
    /// The account key has no `password` row (after a reset): only the recovery sheet opens it.
    case noPasswordRow
    /// Argon2id failed on this device (memory), or the session names no account id.
    case derive, noAccount
}

/// Salt and parameters, or the old flow.
enum Prelogin: Equatable { case old, params(KdfParams) }

private let SEEN = "getu.preloginSeen", SHEET_OPEN = "getu.sheetOpen.", HEAD = "getu.rosterHead.", FLOOR = "getu.epochFloor."

/// The account's keys on this device (crypto spec §4 and §6): setup at login, unlock, the roster check and the club keys the person holds. Memory only; nothing here is written to disk but the device method's Keychain items.
@Observable @MainActor
final class KeyModel {
    private(set) var account: AccountKeys?
    private(set) var amk: Bytes?
    /// `unlock_key` of a password the server accepted in this session's login; only it may refill a missing `password` row.
    private var checkedUnlockKey: Bytes?
    /// The account has a key that is not open yet: the unlock screen shows.
    var locked = false
    /// The recovery sheet just made, shown once; until `confirmSheet` the account is flagged and the next unlock makes a new one.
    var sheet: String?
    /// The sheet on screen replaces one that was never confirmed.
    private(set) var sheetRenewed = false
    private var sheetAccount = ""
    /// Run before a save with a sealed field; `AppModel.readyToSeal`.
    var gate: ([Int], Bool) async throws -> Bool = { _, _ in false }
    func beforeSeal(_ scopes: [Int], ask: Bool = true) async throws -> Bool { try await gate(scopes, ask) }
    var warning = ""
    /// What the roster check of the club in view found (`syncClub`).
    var clubWarning = ""
    /// The last `restore` or `syncClub` got no answer from the server, so `retry` asks again.
    private(set) var restoreFailed = false
    private(set) var syncFailed = false
    /// `ck[scope][epoch]` of the club in view.
    private(set) var scopeKeys: [Int: [Int: Bytes]] = [:]
    /// The current epoch and key of a scope, only where the key came from a current admin's wrap and the scope may be sealed (ADR 0023, spec §6.2).
    private var sealKeys: [Int: (epoch: Int, key: Bytes)] = [:]
    private var clubId: Bytes?
    /// The club in view; the keys of another one are dropped at once.
    var wantedClub: String? { didSet { if wantedClub != oldValue { emptyHanded = false; dropClubKeys() } } }
    /// This device holds no key of the club in view (no account key, or a finished load without one).
    var noClubKey: Bool { account == nil || emptyHanded }
    /// The club whose keys the last `syncClub` finished loading (`clubLoaded`).
    private var syncedClub: String?
    /// The last load of the club in view gave no key.
    private var emptyHanded = false
    /// The login's derived keys, kept while the agreement screen holds the account key back.
    private var pending: (me: Components.Schemas.Me, authKey: Bytes, unlockKey: Bytes)?
    /// A load that started before the latest drop or lock gives its result to nobody.
    private var generation = 0
    private var locks = 0
#if DEBUG
    func setTestKeys(clubId: Bytes, scope: Int, epoch: Int, key: Bytes) { self.clubId = clubId; sealKeys[scope] = (epoch, key); scopeKeys[scope] = [epoch: key] }
    /// As `syncClub` leaves a scope below its epoch floor.
    func setTestReadOnly(_ scopes: Set<Int>) { readOnly = scopes; sealKeys = [:] }
#endif
    /// Scopes whose current epoch is below this device's epoch floor: read-only until a club load shows a current epoch at or above it (ADR 0023).
    private(set) var readOnly: Set<Int> = []
    /// The views and models that seal and open fields reach the keys through here; set by `AppModel`.
    nonisolated(unsafe) static weak var current: KeyModel?
    var unlocked: Bool { account != nil }
    /// This device can seal every one of `scopes` for the club in view. People (2) and J+S (3) stay plaintext by the server's rule until a second admin has a key.
    func holds(_ scopes: [Int]) -> Bool { !sealKeys.isEmpty && scopes.allSatisfy { sealKeys[$0] != nil || $0 > 1 && keyedAdmins < 2 } }
    private var keyedAdmins = 0

    /// Once a device has seen `prelogin` answer it never takes the old password flow again (ADR 0020 decision 2, a server cannot talk it back into sending the password).
    var keyed: Bool { UserDefaults.standard.bool(forKey: SEEN) }
    var deviceOffered: Bool { DeviceKey.exists }

    private func dropClubKeys() { generation += 1; scopeKeys = [:]; sealKeys = [:]; keyedAdmins = 0; readOnly = []; clubId = nil; syncedClub = nil; syncFailed = false }

    /// Another person in the same club: `clubLoaded` waits again for the sync that follows.
    func resync() { syncedClub = nil }

    func lock() { locks += 1; dropClubKeys(); account = nil; amk = nil; locked = false; warning = ""; clubWarning = ""; checkedUnlockKey = nil; sheet = nil; pending = nil; emptyHanded = false; restoreFailed = false }

    // MARK: Login

    /// The salt and parameters: `.old` while `prelogin` answers 404 on a device that has never seen it answer; a parameter set below the floor is refused.
    func prelogin(_ email: String) async throws -> Prelogin {
        do {
            let (data, _) = try await Api.sendRaw("POST", "auth/prelogin", body: try JSONSerialization.data(withJSONObject: ["email": email]), type: "application/json")
            UserDefaults.standard.set(true, forKey: SEEN)
            let o = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            guard let p = Keys.checkParams(salt: (o?["salt"] as? String).flatMap { Bytes(b64u: $0) } ?? [], ops: o?["opsLimit"] as? Int ?? 0, mem: o?["memLimit"] as? Int ?? 0) else { throw KeyFailure.weakParams }
            return .params(p)
        } catch let e as ApiError where e.status == 404 {
            if keyed { throw KeyFailure.downgrade }
            return .old
        }
    }

    /// Argon2id of 64 MiB takes a fraction of a second, so it runs off the main actor.
    private func derive(_ password: String, _ p: KdfParams) async throws -> (authKey: Bytes, unlockKey: Bytes) {
        guard let k = await Task.detached(operation: { Keys.derive(password: password, p) }).value else { throw KeyFailure.derive }
        return k
    }

    /// The key login only (no password ever goes to the server; a server without `prelogin` is a downgrade): `authKey` to the server, then the account key is opened or, for an account without one, set up.
    func login(_ email: String, _ password: String) async throws -> Components.Schemas.Me {
        guard case .params(let p) = try await prelogin(email) else { throw KeyFailure.downgrade }
        let k = try await derive(password, p)
        let me = try await Api.loginKeyed(email, k.authKey)
        checkedUnlockKey = k.unlockKey
        await openOrSetUp(me, authKey: k.authKey, unlockKey: k.unlockKey)
        return me
    }

    private func accountId(_ me: Components.Schemas.Me?) -> (text: String, bytes: Bytes)? {
        me.flatMap { m in uuidBytes(m.accountId).map { (m.accountId.lowercased(), $0) } }
    }

    private func openOrSetUp(_ me: Components.Schemas.Me, authKey: Bytes, unlockKey: Bytes) async {
        do {
            do { try open(try await fetch(), key: unlockKey, method: "password", me: me); await renewSheet(me) }
            catch let e as ApiError where e.status == 404 && e.code == "key_missing" { try await setUp(me, authKey: authKey, unlockKey: unlockKey) }
        } catch let e as ApiError where e.code == "privacy_acceptance_required" {
            pending = (me, authKey, unlockKey)
        } catch let e as ApiError where e.code == "password_upgrade_required" {
            let sent = (try? await Api.call { _ = try await Api.client.requestPasswordReset(body: .json(.init(email: me.email ?? ""))).accepted }) != nil
            warning = sent ? UPGRADE_MAIL : UPGRADE_RETRY
        } catch {
            // The session stays: nothing is encrypted in this build yet, and the next login tries again.
            locked = (error as? KeyFailure) == .wrongPassword
            warning = NOT_READY
        }
    }

    private func fetch() async throws -> Components.Schemas.AccountKey { try await Api.call { try await Api.client.getAccountKey().ok.body.json } }

    private func setUp(_ me: Components.Schemas.Me, authKey: Bytes, unlockKey: Bytes) async throws {
        guard let (name, id) = accountId(me) else { throw KeyFailure.noAccount }
        let k = Keys.newAccountKeys(), amk = Keys.random(32), recovery = Keys.random(32)
        let input = Components.Schemas.AccountKeyInput(
            suite: Int(Keys.suite), xPk: k.xPk.b64u, sPk: k.sPk.b64u, sig: Keys.selfSig(k, accountId: id).b64u, sealAmk: Keys.sealAmk(amk, k, accountId: id).b64u,
            unlocks: [
                .init(method: "password", methodId: "", wrapped: Keys.wrapAmk(amk, key: unlockKey, accountId: id, method: "password").b64u),
                .init(method: "recovery", methodId: "", wrapped: Keys.wrapAmk(amk, key: Keys.recoveryWrapKey(secret: recovery), accountId: id, method: "recovery").b64u),
            ],
            currentAuthKey: authKey.b64u)
        // Flagged before the upload: an app that dies from here on has a key whose sheet nobody kept.
        UserDefaults.standard.set(true, forKey: SHEET_OPEN + name)
        _ = try await Api.call { try await Api.client.putAccountKey(body: .json(input)).ok }
        opened(k, amk, id)
        show(recovery, name, renewed: false)
    }

    private func show(_ secret: Bytes, _ account: String, renewed: Bool) { sheetAccount = account; sheetRenewed = renewed; sheet = Keys.Sheet.text(secret) }

    /// «Hast du das Blatt gesichert?» was answered with yes.
    func confirmSheet() { UserDefaults.standard.removeObject(forKey: SHEET_OPEN + sheetAccount); sheet = nil }

    /// A sheet that was never confirmed is gone with the app's memory: replaces the recovery row and shows the new one. A failure leaves the flag for the next unlock.
    private func renewSheet(_ me: Components.Schemas.Me?) async {
        guard let amk, let (name, id) = accountId(me), UserDefaults.standard.bool(forKey: SHEET_OPEN + name) else { return }
        let secret = Keys.random(32), before = locks
        let row = Components.Schemas.UnlockInput(method: "recovery", methodId: "", wrapped: Keys.wrapAmk(amk, key: Keys.recoveryWrapKey(secret: secret), accountId: id, method: "recovery").b64u)
        guard (try? await Api.call({ _ = try await Api.client.putUnlock(body: .json(row)).ok })) != nil, before == locks else { return }
        show(secret, name, renewed: true)
    }

    /// Opens `seal_amk` with the `amk` that `key` unwraps from a row of `method`; the keys inside must be the ones published, or the account key is not this device's.
    private func open(_ ak: Components.Schemas.AccountKey, key: Bytes, method: String, me: Components.Schemas.Me?) throws {
        guard ak.suite == Int(Keys.suite), let id = accountId(me)?.bytes, let xPk = Bytes(b64u: ak.xPk), let sPk = Bytes(b64u: ak.sPk), let sig = Bytes(b64u: ak.sig), let sealed = Bytes(b64u: ak.sealAmk),
              Keys.verifySelfSig(xPk: xPk, sPk: sPk, sig: sig, accountId: id) else { throw KeyFailure.wrongPassword }
        for u in ak.unlocks where u.method == method {
            guard let w = Bytes(b64u: u.wrapped), let amk = Keys.unwrapAmk(w, key: key, accountId: id, method: method), let k = Keys.openAmk(amk, sealAmk: sealed, accountId: id), k.xPk == xPk, k.sPk == sPk else { continue }
            return opened(k, amk, id)
        }
        throw method == "recovery" ? KeyFailure.wrongSheet : KeyFailure.wrongPassword
    }

    private func opened(_ k: AccountKeys, _ amk: Bytes, _ id: Bytes, viaDevice: Bool = false) {
        account = k; self.amk = amk; locked = false; warning = ""
        // `save` replaces what is there: an item of another account or of an older `amk` would never open.
        if !viaDevice { DeviceKey.save(amk: amk, accountId: id) }
    }

    /// After «Einverstanden»: the key is opened or set up with what the login derived, else looked up as after a restart.
    func resume(_ me: Components.Schemas.Me?) async {
        guard let p = pending else { return await restore(me) }
        pending = nil
        await openOrSetUp(p.me, authKey: p.authKey, unlockKey: p.unlockKey)
    }

    /// The `authKey` of a password the person types again (account deletion).
    func authKey(_ login: String, _ password: String) async throws -> Bytes {
        guard case .params(let p) = try await prelogin(login) else { throw KeyFailure.downgrade }
        return try await derive(password, p).authKey
    }

    /// «Passwort ändern» (crypto spec §4.4): `amk` is opened with the old password and goes to the server wrapped under the new one, with the new verifier in the same request. A wrong old password sends nothing.
    func changePassword(me: Components.Schemas.Me, old: String, new: String) async throws {
        guard let login = me.email ?? me.username, let id = accountId(me)?.bytes else { throw KeyFailure.noAccount }
        guard case .params(let p) = try await prelogin(login) else { throw KeyFailure.downgrade }
        let current = try await derive(old, p)
        guard let row = try await fetch().unlocks.first(where: { $0.method == "password" }) else { throw KeyFailure.noPasswordRow }
        guard let w = Bytes(b64u: row.wrapped), let amk = Keys.unwrapAmk(w, key: current.unlockKey, accountId: id, method: "password") else { throw KeyFailure.wrongPassword }
        let kdf = KdfParams(salt: Keys.random(16), ops: Keys.opsFloor, mem: Keys.memFloor)
        let next = try await derive(new, kdf)
        let body = Operations.changePassword.Input.Body.jsonPayload(
            currentAuthKey: current.authKey.b64u, password: .init(salt: kdf.salt.b64u, opsLimit: kdf.ops, memLimit: kdf.mem, authKey: next.authKey.b64u),
            wrapped: Keys.wrapAmk(amk, key: next.unlockKey, accountId: id, method: "password").b64u)
        try await Api.call { _ = try await Api.client.changePassword(body: .json(body)).noContent }
        checkedUnlockKey = nil // it is the old password's: it must not refill a password row
    }

    // MARK: Unlock

    /// After a restart the session cookie is still good but the keys are gone: asks whether the account has a key.
    func restore(_ me: Components.Schemas.Me?) async {
        guard keyed, me != nil, account == nil else { return }
        // An account without a key cannot be set up here (no password at hand), and a failed call is no reason to stay silent.
        let server = Api.baseURL
        restoreFailed = false
        do { _ = try await fetch(); if server == Api.baseURL { locked = true; warning = "" } }
        // A clause per case: a cast of `error` in one `catch` crashes the optimiser of Swift 6.4 (CopyPropagation), which only optimised builds run.
        catch let e as ApiError where e.code == "privacy_acceptance_required" {}
        catch let e as ApiError { if server == Api.baseURL { warning = NOT_READY; restoreFailed = e.unreachable } }
        catch { if server == Api.baseURL { warning = NOT_READY } }
    }

    /// `renew` false: no new recovery sheet now, because its screen would replace the one somebody is typing in.
    func unlock(password: String, me: Components.Schemas.Me?, renew: Bool = true) async throws {
        let before = locks
        guard let email = me?.email, case .params(let p) = try await prelogin(email) else { throw KeyFailure.wrongPassword }
        let ak = try await fetch(), key = try await derive(password, p).unlockKey
        guard before == locks else { return }
        try open(ak, key: key, method: "password", me: me)
        checkedUnlockKey = nil // the password row exists, so there is nothing to refill
        if renew { await renewSheet(me) }
    }

    func unlock(sheet text: String, me: Components.Schemas.Me?) async throws {
        guard let secret = Keys.Sheet.parse(text) else { throw KeyFailure.wrongSheet }
        let before = locks
        let ak = try await fetch()
        guard before == locks else { return }
        try open(ak, key: Keys.recoveryWrapKey(secret: secret), method: "recovery", me: me)
        // After a reset the account has no password row; this session's login checked the password, so the row can come back.
        if let key = checkedUnlockKey, let amk, let id = accountId(me)?.bytes, !ak.unlocks.contains(where: { $0.method == "password" }) {
            let row = Components.Schemas.UnlockInput(method: "password", methodId: "", wrapped: Keys.wrapAmk(amk, key: key, accountId: id, method: "password").b64u)
            _ = try? await Api.call { try await Api.client.putUnlock(body: .json(row)).ok }
        }
        checkedUnlockKey = nil
        // Whoever typed a sheet has it.
        if let name = accountId(me)?.text { UserDefaults.standard.removeObject(forKey: SHEET_OPEN + name) }
    }

    /// Face ID, Touch ID or the passcode releases `amk`; the account key it opens must be the published one.
    func unlockDevice(me: Components.Schemas.Me?, renew: Bool = true) async throws {
        let before = locks
        // The Keychain blocks its thread until Face ID or the passcode is done, so it runs off the main actor.
        guard let (amk, id) = await Task.detached(operation: { DeviceKey.load() }).value else { throw KeyFailure.noDevice }
        let ak = try await fetch()
        guard before == locks else { return }
        guard let sealed = Bytes(b64u: ak.sealAmk), let xPk = Bytes(b64u: ak.xPk), let sPk = Bytes(b64u: ak.sPk), let k = Keys.openAmk(amk, sealAmk: sealed, accountId: id), k.xPk == xPk, k.sPk == sPk else { throw KeyFailure.noDevice }
        opened(k, amk, id, viaDevice: true)
        if renew { await renewSheet(me) }
    }

    /// Logout: the keys go and so does the device method, which is for a signed-in device.
    func forget() { lock(); DeviceKey.clear() }

    // MARK: Club

    /// The highest epoch of a first-rule wrap this device opened for the club and scope; kept across logouts and never lowered (ADR 0023).
    static func floor(_ club: String, _ scope: Int) -> Int { UserDefaults.standard.integer(forKey: "\(FLOOR)\(club).\(scope)") }

    /// Checks the roster of the club in view (chain, the head stored here, the own-key check) and opens the scope keys wrapped to this account; both need an unlocked key.
    func syncClub(me: Components.Schemas.Me?, club: Components.Schemas.Club?) async {
        dropClubKeys(); clubWarning = ""
        guard let k = account, let club, let clubId = uuidBytes(club.id), let me, let (mine, _) = accountId(me) else {
            // Nothing will load for this club, so nobody waits; without an account the unlock still has to.
            if account != nil { syncedClub = club?.id; emptyHanded = true }
            return
        }
        let started = generation
        defer { if started == generation { syncedClub = club.id; emptyHanded = scopeKeys.isEmpty } }
        do {
            let r = try await Api.call { try await Api.client.getRoster(query: .init(after: 0)).ok.body.json }
            guard started == generation else { return }
            let chain = r.entries.compactMap { e in Bytes(b64u: e.entry).flatMap { raw in Bytes(b64u: e.sig).map { (raw: raw, sig: $0, signer: e.signerAccountId.lowercased()) } } }
            guard chain.count == r.entries.count, let roster = Keys.Roster.verify(chain, clubId: clubId) else { clubWarning = ROSTER_BAD; return }
            let key = HEAD + club.id, stored = UserDefaults.standard.string(forKey: key)?.split(separator: ":").map(String.init)
            if let s = stored, s.count == 2, let seq = Int(s[0]), let h = Bytes(hex: s[1]), !roster.extends(seq: seq, hash: h) { clubWarning = ROSTER_FORK; return }
            UserDefaults.standard.set("\(roster.seq):\(roster.head.hex)", forKey: key)
            if roster.isOwn(mine, k) == false { clubWarning = OWN_KEY }
            var below: Set<Int> = []
            // A rotation can land between the server's two queries: below the floor the load runs once more, then the scope stays read-only.
            for _ in 0..<2 {
                scopeKeys = [:]; sealKeys = [:]
                let keys = try await Api.call { try await Api.client.getClubKeys().ok.body.json }
                guard started == generation else { return }
                keyedAdmins = keys.keyedAdmins
                let current = Dictionary(keys.scopes.map { ($0.scope, $0) }, uniquingKeysWith: { a, _ in a })
                for w in keys.wraps where w.accountId?.lowercased() == mine {
                    let scope = current[w.scope]
                    guard let wrapped = Bytes(b64u: w.wrapped), let sig = Bytes(b64u: w.sig) else { if clubWarning.isEmpty { clubWarning = WRAP_BAD }; continue }
                    let o = Keys.openWrap(scope: w.scope, epoch: w.epoch, current: scope?.epoch ?? 0, accountId: mine, wrapped: wrapped, signer: w.signerAccountId.lowercased(), sig: sig, clubId: clubId, mine: k, roster: roster)
                    guard let ck = o.ck else {
                        // A former admin's wrap of the current epoch waits for the pending rotation; it is no forgery.
                        if !(o.formerAdmin && scope?.rotate == true), clubWarning.isEmpty { clubWarning = WRAP_BAD }
                        continue
                    }
                    // Only the first rule (a current admin, the current epoch or above) raises the floor, and it is stored before any key is used.
                    if w.scope != 131 && w.epoch >= (scope?.epoch ?? 0) {
                        let f = FLOOR + "\(club.id).\(w.scope)"
                        if w.epoch > UserDefaults.standard.integer(forKey: f) { UserDefaults.standard.set(w.epoch, forKey: f) }
                        // `people` and `js` values wait for a second keyed admin (spec §7); plaintext keeps working until then.
                        if w.epoch == scope?.epoch, w.scope == 1 || keys.keyedAdmins >= 2 { sealKeys[w.scope] = (w.epoch, ck) }
                    }
                    scopeKeys[w.scope, default: [:]][w.epoch] = ck
                }
                below = Set((1...3).filter { KeyModel.floor(club.id, $0) > (current[$0]?.epoch ?? 0) })
                if below.isEmpty { break }
            }
            readOnly = below
            self.clubId = clubId
            if !below.isEmpty { sealKeys = [:]; if clubWarning.isEmpty { clubWarning = READ_ONLY } }
        } catch let e as ApiError where e.unreachable {
            guard started == generation else { return }
            syncFailed = true
            if clubWarning.isEmpty { clubWarning = SYNC_FAILED }
        } catch { /* A club without keys yet answers 409, which needs no second try. */ }
    }

    func retry(me: Components.Schemas.Me?, club: Components.Schemas.Club?) async {
        if restoreFailed { await restore(me) }
        if syncFailed { await syncClub(me: me, club: club) }
    }

    /// Waits while the keys of the club in view are still loading, so that screens do not show every sealed value as unreadable; gives up after 10 s, or at once when the caller is cancelled (it then writes nothing).
    func clubLoaded() async {
        for _ in 0..<200 where account != nil && wantedClub != nil && wantedClub != syncedClub && !Task.isCancelled { try? await Task.sleep(for: .milliseconds(50)) }
    }

    // MARK: Fields (crypto spec §5)

    /// A value sealed for `row` of `f`, opened again before it is returned (spec §6.4); nil without the scope's current key (no keys yet, still locked, read-only, or a second keyed admin missing), where the write goes plaintext only.
    func seal(_ value: String, _ f: Field, row: String) -> String? {
        guard let clubId, let r = uuidBytes(row), let s = sealKeys[f.scope] else { return nil }
        let env = Fields.seal(value, f, key: s.key, epoch: s.epoch, clubId: clubId, row: r)
        return Fields.open(env, f, key: s.key, clubId: clubId, row: r) == value ? env.b64u : nil
    }

    /// The plaintext of a stored envelope, nil when it does not open (wrong place, key or padding).
    func open(_ ct: String, _ f: Field, row: String) -> String? {
        guard let clubId, let r = uuidBytes(row), let env = Bytes(b64u: ct), let e = Fields.epoch(env, f), let key = scopeKeys[f.scope]?[e] else { return nil }
        return Fields.open(env, f, key: key, clubId: clubId, row: r)
    }

    /// What a reader shows: the opened envelope, else the plaintext where there is no envelope; an envelope that fails to open is an error, never the plaintext.
    func text(_ ct: String?, plain: String, _ f: Field, row: String) -> String {
        guard let ct else { return plain }
        return open(ct, f, row: row) ?? UNREADABLE
    }
}

let NOT_READY = "Die Verschlüsselung deines Kontos ist nicht bereit. Melde dich später nochmals an."
let UPGRADE_MAIL = "Dein Konto braucht ein neues Passwort. Wir haben dir einen Link per E-Mail geschickt."
let UPGRADE_RETRY = "Dein Konto braucht ein neues Passwort. Wir konnten dir den Link nicht schicken. Melde dich später nochmals an."
// The texts and their split are those of apps/android/.../crypto/KeyFlow.kt.
let ROSTER_BAD = "Die Mitgliederliste deines Vereins ist ungültig. Melde das bitte deinem Admin und gib keine Daten ein."
let ROSTER_FORK = "Die Mitgliederliste deines Vereins passt nicht zu der, die du zuletzt gesehen hast. Melde das bitte deinem Admin."
let OWN_KEY = "In der Mitgliederliste steht ein Schlüssel für dich, der nicht von diesem Gerät stammt. Melde das bitte deinem Admin."
let WRAP_BAD = "Ein Vereinsschlüssel stammt nicht von einem Admin und wird nicht verwendet."
let READ_ONLY = "Der Server bietet für deinen Verein einen älteren Schlüssel an, als dieses Gerät schon kannte. Du kannst lesen, aber nichts Verschlüsseltes speichern. Ein Admin kann das in der Web-App mit «Schlüssel erneuern» beheben."
let SYNC_FAILED = "Die Schlüssel deines Vereins konnten nicht geladen werden. Speichere noch nichts und zieh zum Aktualisieren nach unten."
let UNREADABLE = "(nicht lesbar)"
