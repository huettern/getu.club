import SwiftUI

@Observable @MainActor
final class ForgotModel {
    var email = ""
    var sentTo = ""
    var sentAt: Int64 = 0
    var busy = false
    var error = ""

    func send(_ to: String, _ app: AppModel) {
        guard !busy else { return }
        busy = true; error = ""
        Task {
            do {
                try await Api.call { _ = try await Api.client.requestPasswordReset(body: .json(.init(email: to))).accepted }
                sentTo = to; sentAt = Int64(Date().timeIntervalSince1970 * 1000)
                app.show("Link gesendet")
            } catch { self.error = tooMany(error).isEmpty ? GENERIC_ERROR : tooMany(error) }
            busy = false
        }
    }
}

/// Ticking clock (1 s) for the resend countdown.
struct ResendLabel<Content: View>: View {
    let sentAt: Int64
    @ViewBuilder var content: (Int) -> Content
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in content(resendLeft(sentAt, Int64(ctx.date.timeIntervalSince1970 * 1000))) }
    }
}

struct ForgotView: View {
    let app: AppModel
    let onBack: () -> Void
    @State private var model: ForgotModel
    init(app: AppModel, model: ForgotModel = ForgotModel(), onBack: @escaping () -> Void) { self.app = app; self.onBack = onBack; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        AuthForm {
            if m.sentAt > 0 {
                Text("Schau in dein Postfach").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                Text("Falls zu \(m.sentTo) ein Login besteht, ist ein Link unterwegs.").tok("body").foregroundStyle(Tok.ink)
                Muted("Nichts angekommen? Spam-Ordner prüfen und Schreibweise der Adresse kontrollieren. Ein neuer Link macht den vorherigen ungültig.")
                ErrorBox(m.error)
                ResendLabel(sentAt: m.sentAt) { left in
                    GButton(resendLabel(left)) { m.send(m.sentTo, app) }.disabled(left > 0 || m.busy)
                }
                GButton("Zurück zur Anmeldung", action: onBack)
            } else {
                Muted("Gib die E-Mail-Adresse deines Logins ein. Du erhältst einen Link, mit dem du ein neues Passwort setzt. Er funktioniert nur einmal.")
                GField(label: "E-Mail", text: $m.email, kind: .email, id: "forgot.email")
                ErrorBox(m.error)
                GButton("Link senden", primary: true) { m.send(m.email.trimmingCharacters(in: .whitespaces), app) }
                    .disabled(m.busy || m.email.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .navigationTitle("Passwort vergessen").lightBar()
    }
}
