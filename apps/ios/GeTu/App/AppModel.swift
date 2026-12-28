import Foundation
import Observation
import UIKit
import UserNotifications

private let DISMISSAL = "getu.emailStep" // Same key as apps/web/src/emailStep.ts and apps/android/app/src/main/java/ch/getu/app/GetuApp.kt.

struct AttendanceWish: Equatable { var date: String?; var group: String? }

/// Who is logged in, which environment, club texts. A 401 anywhere clears `me`, which sends the UI to login.
@Observable @MainActor
final class AppModel {
    /// Server environment from /healthz (dev, test, prod); nil until known or when unreachable.
    var env: String?
    /// Server build version from the same /healthz answer; nil until known.
    var serverVersion: String?
    var prodServer = UserDefaults.standard.bool(forKey: Api.prodKey)
    var page: LoginPage?
    var ready: Bool
    var me: Components.Schemas.Me?
    var club: Components.Schemas.Club? { didSet { keys.wantedClub = club?.id } }
    /// «Verein wechseln»: the selection shows although the session still has a club.
    var switching = false
    /// The e-mail step opened from the banner although nothing demands it.
    var emailRequested = false
    var dismissal: Dismissal?
    /// One-line message at the bottom, with «Rückgängig» when `toastUndo` is set.
    var toast: String?
    var toastUndo: (() -> Void)?
    var toastLabel = "Rückgängig"
    /// Selected tab of the shell; the Start's cards and buttons switch it.
    var tab: AppTab = .start
    /// Anwesenheit (attendance) of the day being recorded; it lives here so unsaved edits survive a tab switch. A new login or club starts a fresh one.
    var attendance = AnwesendModel()
    /// Wettkämpfe of the current season: the list, and the Start tile of a live contest. A new login or club starts a fresh one.
    var contests = ContestsModel()
    /// The contest last on screen: its typed grades go out as who typed them, before the identity changes.
    @ObservationIgnored weak var openGrades: ContestModel?
    /// Set by the Start tile; the Wettkämpfe screen takes it once.
    var contestWish: ContestWish?
    /// The account's keys on this device (crypto spec §4); opened at login or by the unlock screen.
    let keys = KeyModel()
    /// Set by `openAttendance`; the Anwesenheit screen takes it once.
    var attendanceWish: AttendanceWish?
    /// The server refused this build as too old (426): only the update notice shows.
    var outdated = false
    /// Cache-busting counter of the club logo (its URL is the same after an upload).
    var logoRev = 0
    /// The notice after 409 `acting_ended`, and whether a switch or the way back is under way.
    var ended: ActingEnded?
    /// The version of the privacy agreement the account still has to accept; the agreement screen stands in for everything while set.
    var agreement: String?
    /// The account was just deleted: the login screen says so.
    var accountDeleted = false
    var switchingView = false
    /// The way back after `acting_ended` failed: the server still refuses every call of this session.
    var endStuck = false
    /// An `acting_ended` that arrived during a switch; true when it was a write.
    var endedWhileSwitching: Bool?
    var endingActing = false
    private var started = false
    /// Apple Push Notification service (APNs) token of this phone, and the one the server knows for the logged-in person.
    private var apnsToken: String?
    private var registeredToken: String?

    init(env: String? = nil, ready: Bool = false, page: LoginPage? = nil, me: Components.Schemas.Me? = nil, club: Components.Schemas.Club? = nil, dismissal: Dismissal? = nil) {
        KeyModel.current = keys; self.env = env; self.ready = ready; self.page = page; self.me = me; self.club = club; self.dismissal = dismissal
    }

    var needsClub: Bool { me != nil && (club == nil || switching) }
    /// An empty name means the server holds no names (core «Sealed fields»): without a club key, the key notice stands in for the club's pages.
    var keyNotice: Bool { me?.club != nil && me?.name.isEmpty == true && keys.noClubKey }
    var features: [Components.Schemas.Feature] { club?.features ?? [] }
    func on(_ f: Components.Schemas.Feature) -> Bool { isOn(features, f) }
    var needsEmailStep: Bool {
        guard let me else { return false }
        guard me.actingBy == nil else { return false }
        return emailRequested || GeTu.needsEmailStep(emailVerified: me.emailVerified, usernameLoginUntil: me.usernameLoginUntil, dismissed: dismissal, today: today())
    }

    func start() async {
        guard !started else { return }
        started = true
        dismissal = UserDefaults.standard.string(forKey: DISMISSAL).flatMap(Dismissal.init)
        Task { for await _ in NotificationCenter.default.notifications(named: .apiUnauthorized) { endSession() } }
        Task { for await _ in NotificationCenter.default.notifications(named: .apiClubRequired) { club = nil; switching = false } }
        Task { for await _ in NotificationCenter.default.notifications(named: .apiFeatureOff) { refreshMe() } }
        Task { for await _ in NotificationCenter.default.notifications(named: .apiOutdated) { outdated = true } }
        Task { for await write in NotificationCenter.default.notifications(named: .apiActingEnded).map({ $0.object as? Bool == true }) { actingEnded(write: write) } }
        Task { for await _ in NotificationCenter.default.notifications(named: .apiPrivacyRequired) { await loadAgreement() } }
        Task { for await _ in NotificationCenter.default.notifications(named: .apiKeyEpochStale) { await keys.syncClub(me: me, club: club) } }
        await load()
        ready = true
    }

    /// Here, in `loadHealth` and in `refreshMe`, an answer that arrives after a server switch is dropped.
    private func load() async {
        let server = Api.baseURL
        await loadHealth()
        let p = try? await Api.call { try await Api.client.getLoginPage().ok.body.json }
        guard server == Api.baseURL else { return }
        page = p
        // A network failure here shows the login screen; the stored cookie is kept for the next start.
        if let s = try? await Api.me(), server == Api.baseURL { await loadAgreement(); me = s; club = s.club; await keys.restore(s); syncPush() }
    }

    /// Test app only: switches between the test and the production server (cookies are per host, so an existing session comes back).
    func useProd(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: Api.prodKey)
        prodServer = on
        endSession(); env = nil; serverVersion = nil; page = nil; toast = nil; toastUndo = nil
        logoRev += 1 // The logo cache is keyed by club id, which both servers can share.
        Task { await load() }
    }

    /// Forgets what belongs to the session: the next one may be another person or another server.
    private func endSession() {
        me = nil; club = nil; keys.lock(); attendance = AnwesendModel(); contests = ContestsModel(); switching = false; emailRequested = false; registeredToken = nil; ended = nil; endStuck = false; agreement = nil
    }

    func setMe(_ s: Components.Schemas.Me?) {
        if s?.id != me?.id || s?.actingRole != me?.actingRole || (s?.club != nil && club != nil && s?.club?.id != club?.id) { attendance = AnwesendModel(); contests = ContestsModel() }
        if let old = me, let s, old.id != s.id || old.actingRole != s.actingRole {
            // What was said or asked for as the other person must not act as this one («Rückgängig»).
            toast = nil; toastUndo = nil; attendanceWish = nil; contestWish = nil
            // The keys stay the login's, but their sync runs again for another person: screens wait for it.
            if old.id != s.id && old.club?.id == s.club?.id { keys.resync() }
        }
        // The server refuses to register a phone while acting; forgetting the token makes the next own `Me` register it again.
        if s?.actingBy != nil { registeredToken = nil }
        me = s; club = s?.club; switching = false; endStuck = false
        if s == nil { agreement = nil } else { accountDeleted = false }
        // The start-up health call may fail (stack not up yet); retry once someone is logged in.
        if s != nil { syncPush() }
        if s?.club != nil && keys.unlocked { Task { await nameMe() } } // A fresh `me` carries the server's copy of the name again.
        if s != nil && env == nil { Task { await loadHealth() } }
    }

    /// `Me.name` is a copy of the person's name: it opens from the people lists.
    func nameMe() async {
        guard let id = me?.id, let club = club?.id, let name = await peopleNames()[id], name != UNREADABLE, me?.id == id, self.club?.id == club else { return }
        me?.name = name
        guard let by = me?.actingBy?.id, let real = await peopleNames()[by], real != UNREADABLE, me?.id == id else { return }
        me?.actingBy?.name = real
    }

    func loadAgreement() async {
        let server = Api.baseURL
        guard let p = try? await Api.call({ try await Api.client.getPrivacyAcceptance().ok.body.json }), server == Api.baseURL else { return }
        agreement = agreementDue(current: p.current, accepted: p.accepted)
    }

    /// «Einverstanden»: what the server refused until now (account key, club keys, push) runs again.
    func acceptAgreement(_ version: String) async throws {
        try await Api.call { _ = try await Api.client.acceptPrivacy(body: .json(.init(version: version))).noContent }
        await keys.resume(me)
        attendance = AnwesendModel(); contests = ContestsModel()
        agreement = nil
        syncPush()
    }

    /// Deletes the account (ADR 0027) after the password check, then forgets what a logout forgets.
    func deleteAccount(password: String, deleteClubs: [String]) async throws {
        guard let me else { return }
        // `prelogin` needs what the person logs in with: a verified address, else the username.
        let login = (me.emailVerified ? me.email : me.username ?? me.email) ?? ""
        let authKey = try await keys.authKey(login, password)
        try await Api.call { _ = try await Api.client.deleteAccount(body: .json(.init(currentAuthKey: authKey.b64u, deleteClubs: deleteClubs.isEmpty ? nil : deleteClubs))).noContent }
        forgetLocal()
        accountDeleted = true
    }

    private func forgetLocal() {
        registeredToken = nil
        Api.forgetSession()
        writeDismissal(nil)
        emailRequested = false
        keys.forget()
        setMe(nil)
    }

    private func loadHealth() async {
        let server = Api.baseURL
        let h = try? await Api.call { try await Api.client.getHealth().ok.body.json }
        guard server == Api.baseURL else { return }
        env = h?.env; serverVersion = h?.version
    }

    /// Opens a contest from the Start tile: «Mehr» shows the Wettkämpfe screen, which takes the wish.
    func openContest(_ id: String, ranking: Bool, year: Bool = false) {
        contestWish = ContestWish(id: id, ranking: ranking, year: year)
        tab = .mehr
    }

    /// Opens Anwesenheit: at `date` (not later than today) and with `group` in view; no date keeps the day shown or the default. A tapped push notification will call this.
    func openAttendance(date: String? = nil, group: String? = nil) {
        attendanceWish = AttendanceWish(date: date, group: group)
        tab = .anwesend
    }

    /// Asks the system for a token when notifications are allowed; the token arrives in `pushToken`. Silent without a signing team (simulator) or permission.
    func syncPush() {
        guard !Api.onProd else { return }
        Task {
            let st = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            if st == .authorized || st == .provisional { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    /// Asks for the permission (when a notification setting is turned on); true when granted.
    func askPush() async -> Bool {
        if Api.onProd { return true } // Nothing to ask for, and false would send the person to the iOS settings.
        let ok = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
        if ok { UIApplication.shared.registerForRemoteNotifications() }
        return ok
    }

    func pushToken(_ t: String) {
        apnsToken = t
        guard !Api.onProd, me != nil, me?.actingBy == nil, registeredToken != t else { return }
        Task {
            // Not a coach: the API answers 403, which is fine; the next login retries.
            if (try? await Api.call { try await Api.client.registerMyDevice(body: .json(.init(token: t, platform: "ios"))).noContent }) != nil { registeredToken = t }
        }
    }

    func show(_ text: String, undo: (() -> Void)? = nil, label: String = "Rückgängig") {
        if text.isEmpty { return } // an error that a notice already says
        toast = text; toastUndo = undo; toastLabel = label
        Task { try? await Task.sleep(for: .seconds(undo == nil ? 3 : 8)); if toast == text { toast = nil; toastUndo = nil } }
    }

    /// Runs an API change, reloads, then says the result in the toast (`block` returns the text, "" for none; with `undo` the toast offers «Rückgängig»).
    /// A failure shows the German text for the API's error code (`Logic/ErrorTexts.swift`).
    func act(reload: @escaping () async -> Void, undo: (() async throws -> Void)? = nil, _ block: () async throws -> String) async {
        var failed = false
        let who = [me?.id, me?.actingRole]
        var text: String
        do { text = try await block() } catch { failed = true; text = errText(error) }
        await reload()
        if text.isEmpty { return }
        show(text, undo: failed || undo == nil || who != [me?.id, me?.actingRole] ? nil : { Task { await self.act(reload: reload) { try await undo!(); return "Rückgängig gemacht." } } })
    }

    func logoChanged() { logoRev += 1; refreshMe() }

    func refreshMe() { let server = Api.baseURL; Task { if let s = try? await Api.me(), server == Api.baseURL { setMe(s) } } }

    /// «Nochmals versuchen» on the key notice: an admin may have let this account in meanwhile.
    func retryKeys() async {
        if !keys.unlocked { await keys.restore(me) }
        await keys.syncClub(me: me, club: club)
        await nameMe()
    }

    /// «Verein wechseln»: show the selection again; the server only changes on the next choice.
    func leaveClub() { switching = true }

    func writeDismissal(_ v: Dismissal?) {
        dismissal = v
        if let v { UserDefaults.standard.set(v.rawValue, forKey: DISMISSAL) } else { UserDefaults.standard.removeObject(forKey: DISMISSAL) }
    }

    func logout() {
        Task {
            if let t = registeredToken ?? apnsToken { _ = try? await Api.call { try await Api.client.removeMyDevice(path: .init(token: t)).noContent } } // The server needs the session for this call, so it runs before the logout.
            _ = try? await Api.call { try await Api.client.logout().noContent }
            forgetLocal()
        }
    }
}
