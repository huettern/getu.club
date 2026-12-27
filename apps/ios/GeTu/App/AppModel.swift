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
    private var started = false
    /// Apple Push Notification service (APNs) token of this phone, and the one the server knows for the logged-in person.
    private var apnsToken: String?
    private var registeredToken: String?

    init(env: String? = nil, ready: Bool = false, page: LoginPage? = nil, me: Components.Schemas.Me? = nil, club: Components.Schemas.Club? = nil, dismissal: Dismissal? = nil) {
        KeyModel.current = keys; self.env = env; self.ready = ready; self.page = page; self.me = me; self.club = club; self.dismissal = dismissal
    }

    var needsClub: Bool { me != nil && (club == nil || switching) }
    var features: [Components.Schemas.Feature] { club?.features ?? [] }
    func on(_ f: Components.Schemas.Feature) -> Bool { isOn(features, f) }
    var needsEmailStep: Bool {
        guard let me else { return false }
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
        if let s = try? await Api.me(), server == Api.baseURL { me = s; club = s.club; await keys.restore(s) }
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
        me = nil; club = nil; keys.lock(); attendance = AnwesendModel(); contests = ContestsModel(); switching = false; emailRequested = false; registeredToken = nil
    }

    func setMe(_ s: Components.Schemas.Me?) {
        if s?.id != me?.id || s?.actingRole != me?.actingRole || (s?.club != nil && club != nil && s?.club?.id != club?.id) { attendance = AnwesendModel(); contests = ContestsModel() }
        me = s; club = s?.club; switching = false
        // The start-up health call may fail (stack not up yet); retry once someone is logged in.
        if s != nil { syncPush() }
        if s?.club != nil && keys.unlocked { Task { await nameMe() } } // A fresh `me` carries the server's copy of the name again.
        if s != nil && env == nil { Task { await loadHealth() } }
    }

    /// `Me.name` is a copy of the person's name: it opens from the people lists.
    func nameMe() async {
        guard let id = me?.id, let club = club?.id, let name = await peopleNames()[id], name != UNREADABLE, me?.id == id, self.club?.id == club else { return }
        me?.name = name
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
        guard !Api.onProd, me != nil, registeredToken != t else { return }
        Task {
            // Not a coach: the API answers 403, which is fine; the next login retries.
            if (try? await Api.call { try await Api.client.registerMyDevice(body: .json(.init(token: t, platform: "ios"))).noContent }) != nil { registeredToken = t }
        }
    }

    func show(_ text: String, undo: (() -> Void)? = nil, label: String = "Rückgängig") {
        toast = text; toastUndo = undo; toastLabel = label
        Task { try? await Task.sleep(for: .seconds(undo == nil ? 3 : 8)); if toast == text { toast = nil; toastUndo = nil } }
    }

    /// Runs an API change, reloads, then says the result in the toast (`block` returns the text, "" for none; with `undo` the toast offers «Rückgängig»).
    /// A failure shows the German text for the API's error code (`Logic/ErrorTexts.swift`).
    func act(reload: @escaping () async -> Void, undo: (() async throws -> Void)? = nil, _ block: () async throws -> String) async {
        var failed = false
        var text: String
        do { text = try await block() } catch { failed = true; text = errText(error) }
        await reload()
        if text.isEmpty { return }
        show(text, undo: failed || undo == nil ? nil : { Task { await self.act(reload: reload) { try await undo!(); return "Rückgängig gemacht." } } })
    }

    func logoChanged() { logoRev += 1; refreshMe() }

    func refreshMe() { let server = Api.baseURL; Task { if let s = try? await Api.me(), server == Api.baseURL { setMe(s) } } }

    /// «Verein wechseln»: show the selection again; the server only changes on the next choice.
    func leaveClub() { switching = true }

    func writeDismissal(_ v: Dismissal?) {
        dismissal = v
        if let v { UserDefaults.standard.set(v.rawValue, forKey: DISMISSAL) } else { UserDefaults.standard.removeObject(forKey: DISMISSAL) }
    }

    func logout() {
        Task {
            if let t = registeredToken { _ = try? await Api.call { try await Api.client.removeMyDevice(path: .init(token: t)).noContent } } // The server needs the session for this call, so it runs before the logout.
            registeredToken = nil
            _ = try? await Api.call { try await Api.client.logout().noContent }
            Api.forgetSession()
            writeDismissal(nil)
            emailRequested = false
            keys.forget()
            setMe(nil)
        }
    }
}
