import SwiftUI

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

    func submit(_ app: AppModel) {
        let (p, s, me) = (password, sheet, app.me)
        run { if self.useSheet { try await app.keys.unlock(sheet: s, me: me) } else { try await app.keys.unlock(password: p, me: me) } }
    }
}

/// After a restart the keys are gone and the account has one: the password, the recovery sheet or this device opens it (crypto spec §4.1).
struct UnlockView: View {
    let app: AppModel
    @State private var model: UnlockModel
    init(app: AppModel, model: UnlockModel = UnlockModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        AuthForm {
            Text("Entsperren").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted(m.useSheet ? "Gib dein Wiederherstellungsblatt ein, die 13 Gruppen und die letzten zwei Zeichen." : "Gib dein Passwort ein, um deine Schlüssel zu entsperren.")
            if m.useSheet { GField(label: "Wiederherstellungsblatt", text: $m.sheet, id: "unlock.sheet") }
            else { GField(label: "Passwort", text: $m.password, kind: .password, id: "unlock.password") }
            ErrorBox(m.error)
            GButton("Entsperren", primary: true) { m.submit(app) }
                .disabled(m.busy || (m.useSheet ? m.sheet.isEmpty : m.password.isEmpty)).accessibilityIdentifier("unlock.submit")
            if app.keys.deviceOffered {
                GButton("Mit diesem Gerät entsperren") { let me = app.me; m.run { try await app.keys.unlockDevice(me: me) } }.disabled(m.busy)
            }
            GTextButton(m.useSheet ? "Mit Passwort entsperren" : "Mit Wiederherstellungsblatt entsperren") { m.useSheet.toggle(); m.error = "" }
            Link("Hilfe", destination: helpURL(Api.baseURL)).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(maxWidth: .infinity, minHeight: 48)
            GTextButton("Abmelden", danger: true) { app.logout() }
        }
    }
}

/// Shown once after the key was set up at login: the person keeps this sheet, because it is the way back in when the password and every device are lost.
struct RecoverySheetView: View {
    let app: AppModel
    let text: String

    var body: some View {
        AuthForm {
            Text("Bewahre dieses Blatt sicher auf").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted("Mit diesem Blatt öffnest du deine Daten, wenn du dein Passwort und alle deine Geräte verlierst. Wir haben keine Kopie. Du siehst es nur jetzt. Schreib den Code ab, drucke ihn aus oder speichere ihn in einem Passwort-Manager. Teile ihn mit niemandem.")
            Text(text).font(.system(.body, design: .monospaced)).foregroundStyle(Tok.ink).textSelection(.enabled).padding(Tok.space4)
                .frame(maxWidth: .infinity, alignment: .leading).background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1)).accessibilityIdentifier("sheet.text")
            ShareLink(item: text, subject: Text("Wiederherstellungsblatt GeTu.club")) { Label("Teilen oder drucken", systemImage: "square.and.arrow.up").tok("label").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48) }
            GButton("Ich habe das Blatt aufbewahrt", primary: true) { app.keys.sheet = nil }.accessibilityIdentifier("sheet.done")
        }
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
