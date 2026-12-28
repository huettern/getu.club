import SwiftUI
import UIKit

@Observable @MainActor
final class UnlockModel {
    var password = ""
    var sheet = ""
    /// Unlock with the recovery sheet instead of the password.
    var useSheet = false
    var busy = false
    var error = ""

    func run(_ block: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true; error = ""
        Task {
            do { try await block(); password = ""; sheet = "" } catch { self.error = keyError(error) }
            busy = false
        }
    }

    func submit(_ app: AppModel, renew: Bool = true) {
        let (p, s, me) = (password, sheet, app.me)
        run { if self.useSheet { try await app.keys.unlock(sheet: s, me: me) } else { try await app.keys.unlock(password: p, me: me, renew: renew) } }
    }
}

/// After a restart the keys are gone and the account has one: the password, the recovery sheet or this device opens it (crypto spec §4.1).
struct UnlockView: View {
    let app: AppModel
    @State private var model: UnlockModel
    /// Set in the sheet over a screen (`askForUnlock`): «Abbrechen» instead of «Abmelden».
    let cancel: (() -> Void)?
    init(app: AppModel, model: UnlockModel = UnlockModel(), cancel: (() -> Void)? = nil) { self.app = app; _model = State(initialValue: model); self.cancel = cancel }

    var body: some View {
        @Bindable var m = model
        AuthForm {
            Text("Entsperren").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted(m.useSheet ? "Gib dein Wiederherstellungsblatt ein, die 13 Gruppen und die letzten zwei Zeichen." : "Gib dein Passwort ein, um deine Schlüssel zu entsperren.")
            if m.useSheet { GField(label: "Wiederherstellungsblatt", text: $m.sheet, id: "unlock.sheet") }
            else { GField(label: "Passwort", text: $m.password, kind: .password, id: "unlock.password") }
            if cancel != nil { Muted("Entsperre deinen Schlüssel, dann wird gespeichert. Deine Eingaben bleiben erhalten.") }
            ErrorBox(m.error)
            GButton("Entsperren", primary: true) { m.submit(app, renew: cancel == nil) }
                .disabled(m.busy || (m.useSheet ? m.sheet.isEmpty : m.password.isEmpty)).accessibilityIdentifier("unlock.submit")
            if app.keys.deviceOffered {
                GButton("Mit diesem Gerät entsperren") { let me = app.me; m.run { try await app.keys.unlockDevice(me: me, renew: cancel == nil) } }.disabled(m.busy)
            }
            GTextButton(m.useSheet ? "Mit Passwort entsperren" : "Mit Wiederherstellungsblatt entsperren") { m.useSheet.toggle(); m.error = "" }
            Link("Hilfe", destination: helpURL(Api.baseURL)).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(maxWidth: .infinity, minHeight: 48)
            if let cancel { GTextButton("Abbrechen", action: cancel) }
            else { GTextButton("Abmelden", danger: true) { app.logout() } }
        }
        // Read here in `body`, so it is observed: the sheet goes once the key is open or the session over.
        .onChange(of: app.keys.unlocked || app.me == nil) { _, over in if over { cancel?() } }
    }
}

/// The unlock as a sheet over whatever is on screen, so nothing typed below is lost; true when the key was opened.
@MainActor func askForUnlock(_ app: AppModel) async -> Bool {
    let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    guard var top = window?.rootViewController else { return false }
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    return await withCheckedContinuation { c in
        // Resumed exactly once: `onDisappear` can come again, and never comes when the sheet was not presented.
        var waiting: CheckedContinuation<Bool, Never>? = c
        let done = { waiting?.resume(returning: app.keys.unlocked); waiting = nil }
        let host = UIHostingController(rootView: AnyView(EmptyView()))
        let close = { [weak host] in host?.dismiss(animated: true); return }
        // `onDisappear` also covers a sheet that is swiped away.
        host.rootView = AnyView(UnlockView(app: app, cancel: close).onDisappear(perform: done))
        top.present(host, animated: true)
        if host.presentingViewController == nil { done() }
    }
}

/// Shown once after a recovery sheet was made: the person keeps this sheet, because it is the way back in when the password and every device are lost.
struct RecoverySheetView: View {
    let app: AppModel
    let text: String
    @State private var sure = false

    var body: some View {
        AuthForm {
            Text("Bewahre dieses Blatt sicher auf").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted("Mit diesem Blatt öffnest du deine Daten, wenn du dein Passwort und alle deine Geräte verlierst. Wir haben keine Kopie. Du siehst es nur jetzt. Schreib den Code ab, drucke ihn aus oder speichere ihn in einem Passwort-Manager. Teile ihn mit niemandem.")
            if app.keys.sheetRenewed { Muted("Dein letztes Blatt hast du nicht bestätigt. Darum gilt es nicht mehr, und du bekommst ein neues.") }
            Text(text).font(.system(.body, design: .monospaced)).foregroundStyle(Tok.ink).textSelection(.enabled).padding(Tok.space4)
                .frame(maxWidth: .infinity, alignment: .leading).background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1)).accessibilityIdentifier("sheet.text")
            ShareLink(item: text, subject: Text("Wiederherstellungsblatt GeTu.club")) { Label("Teilen oder drucken", systemImage: "square.and.arrow.up").tok("label").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
            GButton("Ich habe das Blatt gesichert", primary: true) { sure = true }.accessibilityIdentifier("sheet.done")
        }
        .alert("Hast du das Blatt gesichert?", isPresented: $sure) {
            Button("Ja, gesichert") { app.keys.confirmSheet() }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("Es wird nicht noch einmal angezeigt.") }
    }
}

/// A warning of the key checks above the screens (an own-key or roster mismatch, a key that could not be set up).
struct KeyWarningBanner: View {
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space1) {
            Text("Sicherheitshinweis").tok("label").fontWeight(.bold).foregroundStyle(Tok.absent)
            Text(text).tok("label").foregroundStyle(Tok.ink)
        }
        .padding(Tok.space4).frame(maxWidth: .infinity, alignment: .leading).background(Tok.surfaceRaised)
        .overlay(alignment: .bottom) { Rectangle().fill(Tok.absent).frame(height: 2) }.accessibilityElement(children: .combine).accessibilityIdentifier("key.warning")
    }
}
