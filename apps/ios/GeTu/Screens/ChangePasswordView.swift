import SwiftUI

/// What «Passwort ändern» says after a refusal (`failure` in apps/web/src/changePassword.tsx).
func changeError(_ e: Error) -> String {
    let t = tooMany(e)
    if !t.isEmpty { return t }
    let wrong = "Das alte Passwort stimmt nicht."
    let failed = "Das hat nicht geklappt. Versuche es nochmals."
    switch e as? KeyFailure {
    case .weakParams: return "Abgebrochen: Der Server verlangt zu schwache Einstellungen für dein Passwort. Gib es hier nicht ein und melde dich bei uns."
    case .wrongPassword: return wrong
    case .noPasswordRow: return "Dein Schlüssel ist noch gesperrt. Öffne ihn zuerst mit deinem Wiederherstellungsblatt und ändere dann das Passwort."
    default: break
    }
    switch (e as? ApiError)?.code {
    case "invalid_credentials": return wrong
    // The answer can be lost after the server has saved.
    case "network": return "Die Verbindung ist abgebrochen, vielleicht gilt das neue Passwort schon."
    default: return failed
    }
}

@Observable @MainActor
final class ChangePasswordModel {
    var old = ""
    var password = ""
    var again = ""
    var busy = false
    var error = ""
    var done = false

    func submit(_ app: AppModel) async {
        guard !busy, let me = app.me else { return }
        let min = app.page?.passwordMinLength ?? PASSWORD_MIN
        error = old.isEmpty ? "Gib dein altes Passwort ein." : lengthProblem(password, min)
        if error.isEmpty && password != again { error = "Die beiden neuen Passwörter sind nicht gleich." }
        if error.isEmpty, let weak = passwordProblem(password, minLength: min, words: [me.email?.split(separator: "@").first.map(String.init) ?? "", me.name]) { error = weakText(weak) }
        guard error.isEmpty else { return }
        busy = true
        do {
            try await app.keys.changePassword(me: me, old: old, new: password)
            old = ""; password = ""; again = ""; done = true
        } catch { self.error = changeError(error) }
        busy = false
    }
}

struct ChangePasswordView: View {
    let app: AppModel
    let onClose: () -> Void
    @State var model = ChangePasswordModel()

    var body: some View {
        @Bindable var m = model
        NavigationStack {
            AuthForm {
                if m.done {
                    Text("Passwort geändert").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    Muted("Ab jetzt meldest du dich mit dem neuen Passwort an. Auf deinen anderen Geräten wurdest du abgemeldet. Dein Wiederherstellungsblatt bleibt gültig.")
                    GButton("Weiter", primary: true, action: onClose)
                } else {
                    GField(label: "Altes Passwort", text: $m.old, kind: .password, id: "password.old")
                    GField(label: "Neues Passwort", text: $m.password, kind: .password, isNew: true, caption: passwordRule(app.page?.passwordMinLength ?? PASSWORD_MIN), id: "password.new")
                    GField(label: "Neues Passwort wiederholen", text: $m.again, kind: .password, isNew: true, id: "password.again")
                    ErrorBox(m.error)
                    GButton(m.busy ? "Einen Moment …" : "Passwort ändern", primary: true) { Task { await m.submit(app) } }.disabled(m.busy).accessibilityIdentifier("password.submit")
                    GTextButton("Abbrechen", action: onClose).disabled(m.busy)
                }
            }
            .navigationTitle("Passwort ändern").lightBar()
        }
        .interactiveDismissDisabled(m.busy)
    }
}
