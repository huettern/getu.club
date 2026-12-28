import SwiftUI

@Observable @MainActor
final class EmailModel {
    var email: String?
    var sentTo = ""
    var sentAt: Int64 = 0
    var busy = false
    var error = ""

    func send(_ to: String, _ app: AppModel) {
        guard !busy else { return }
        busy = true; error = ""
        Task {
            do {
                try await Api.call { _ = try await Api.client.requestEmailVerification(body: .json(.init(email: to))).accepted }
                sentTo = to; sentAt = Int64(Date().timeIntervalSince1970 * 1000)
                app.refreshMe()
            } catch { self.error = mailError(error) }
            busy = false
        }
    }
}

/// «E-Mail hinterlegen»: top-level page for a logged-in person without a verified address.
struct EmailStepView: View {
    let app: AppModel
    @State private var model: EmailModel
    init(app: AppModel, model: EmailModel = EmailModel()) { self.app = app; _model = State(initialValue: model) }

    private func done(_ v: Dismissal?) { if let v { app.writeDismissal(v) }; app.emailRequested = false }

    var body: some View {
        @Bindable var m = model
        if let me = app.me {
            let until = me.usernameLoginUntil
            let open = deadlineOpen(until, app.day)
            NavigationStack {
                AuthForm {
                    if m.sentAt > 0 {
                        Text("Bestätige deine Adresse").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                        Text("Wir haben einen Link an \(m.sentTo) geschickt. Sobald du ihn öffnest, meldest du dich mit dieser Adresse an.").tok("body").foregroundStyle(Tok.ink)
                        Muted("Du kannst GeTu bis dahin normal benutzen.")
                        ErrorBox(m.error)
                        ResendLabel(sentAt: m.sentAt) { left in
                            GButton(resendLabel(left)) { m.send(m.sentTo, app) }.disabled(left > 0 || m.busy)
                        }
                        GButton("Adresse ändern") { m.sentAt = 0; m.error = "" }
                        GButton("Weiter zu GeTu", primary: true) { done(.sent) }.accessibilityIdentifier("email.continue")
                    } else {
                        Text("\(hoi(me.name)), neu meldest du dich mit E-Mail an").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                        Text("Mit der E-Mail-Adresse kannst du dein Passwort künftig selbst zurücksetzen. Beim Bestätigen setzt du ein neues Passwort. Leg dein Wiederherstellungsblatt bereit, falls du schon eines hast.").tok("body").foregroundStyle(Tok.ink)
                        GField(label: "E-Mail", text: Binding(get: { m.email ?? me.email ?? "" }, set: { m.email = $0 }), kind: .email,
                               caption: (me.email ?? "").isEmpty ? "" : "Vom Admin vorgeschlagen; du kannst sie ändern.", id: "email.field")
                        ErrorBox(m.error)
                        GButton("Bestätigungslink senden", primary: true) { m.send((m.email ?? me.email ?? "").trimmingCharacters(in: .whitespaces), app) }
                            .disabled(m.busy || (m.email ?? me.email ?? "").trimmingCharacters(in: .whitespaces).isEmpty)
                        if open { GTextButton("Später, weiter zu GeTu") { done(.later) }.accessibilityIdentifier("email.later") }
                        if open { Muted("«Später» gibt es nur bis \(formatDate(until!)). Danach erscheint diese Seite nach jeder Anmeldung, bis die Adresse bestätigt ist.") }
                    }
                    Muted("Kein Zugriff auf die Adresse? Der Admin deines Vereins kann sie in der Web-App unter «Personen und Logins» korrigieren.")
                }
                .navigationTitle("E-Mail hinterlegen").lightBar()
            }
            .onChange(of: me.emailVerified, initial: true) { if me.emailVerified { done(nil) } }
        }
    }
}

/// Shown on every logged-in screen while the address is unverified (`EmailBanner` in apps/web/src/email.tsx).
struct EmailBanner: View {
    let app: AppModel
    let me: Components.Schemas.Me

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            (Text("E-Mail noch nicht bestätigt.").fontWeight(.bold) + Text(" " + bannerText(me.usernameLoginUntil, app.day))).tok("label").fontWeight(.regular).foregroundStyle(Tok.ink)
            let to = me.email ?? ""
            GButton(to.isEmpty ? "E-Mail hinterlegen" : "Link erneut senden") {
                if to.isEmpty { app.emailRequested = true; return }
                Task {
                    do {
                        try await Api.call { _ = try await Api.client.requestEmailVerification(body: .json(.init(email: to))).accepted }
                        app.show("Link an \(to) gesendet."); app.refreshMe()
                    } catch { app.show(mailError(error)) }
                }
            }
        }
        .padding(Tok.space4)
        .overlay(RoundedRectangle(cornerRadius: Tok.radiusLg).stroke(Tok.ink, lineWidth: 1.5))
        .padding(Tok.space4)
    }
}
