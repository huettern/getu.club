import SwiftUI

@Observable @MainActor
final class LoginModel {
    var login = ""
    var password = ""
    var busy = false
    var error = ""

    func submit(_ app: AppModel) {
        guard !busy else { return }
        busy = true; error = ""
        let (l, p) = (login.trimmingCharacters(in: .whitespacesAndNewlines), password)
        Task {
            do { app.setMe(try await app.keys.login(l, p)); password = "" } catch { self.error = loginError(error, keyed: app.keys.keyed) }
            busy = false
        }
    }
}

struct LoginView: View {
    let app: AppModel
    var model = LoginModel()
    let onForgot: () -> Void

    var body: some View {
        @Bindable var m = model
        AuthForm(brand: true) {
            VStack(alignment: .leading, spacing: Tok.space1) {
                Text("Anmelden").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                Muted("Mit deinem GeTu.club-Konto. Deinen Verein wählst du danach.")
            }
            GField(label: "E-Mail", text: $m.login, kind: .email, id: "login.email")
            GField(label: "Passwort", text: $m.password, kind: .password, id: "login.password")
            ErrorBox(m.error)
            GButton("Anmelden", primary: true, pill: true) { m.submit(app) }
                .disabled(m.busy || m.login.trimmingCharacters(in: .whitespaces).isEmpty || m.password.isEmpty)
                .accessibilityIdentifier("login.submit")
            if app.page?.passwordResetEnabled == true { GTextButton("Passwort vergessen?", action: onForgot) }
            Divider().overlay(Tok.line)
            Muted("Noch kein Login? Du erhältst eine Einladung per E-Mail und setzt dein Passwort selbst.")
            LoginFooter(privacyUrl: app.page?.privacyUrl ?? "")
            if Api.canSwitchServer {
                Toggle("Produktiv-Server (getu.club)", isOn: Binding(get: { app.prodServer }, set: { app.useProd($0) }))
                    .tint(Tok.petrol).tok("body").foregroundStyle(Tok.ink).frame(minHeight: 44).accessibilityIdentifier("login.server")
                    .disabled(m.busy) // A login that finishes after the switch would keep the other server's session and keys.
                // .id reads app.prodServer so the line follows the toggle (Api.baseURL itself is not observed).
                Muted("Verbunden mit \(Api.baseURL.host() ?? "")").id(app.prodServer)
            }
        }
        .onSubmit { m.submit(app) }
    }
}
