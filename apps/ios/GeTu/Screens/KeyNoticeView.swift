import SwiftUI

/// In place of the club's pages while no club key is held and the server serves no names (core «Sealed fields»).
struct KeyNoticeView: View {
    let app: AppModel
    @State private var busy = false
    @State private var feedback = false
    @State private var draft = FeedbackDraft()
    @State private var sent = false

    var body: some View {
        AuthForm {
            Text("Kein Schlüssel für deinen Verein").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted("Auf diesem Gerät fehlt der Schlüssel für die Vereinsdaten. Warte, bis ein Admin dich freigeschaltet hat, oder melde dich ab und wieder an.")
            GButton("Nochmals versuchen", primary: true) { Task { busy = true; await app.retryKeys(); busy = false } }.disabled(busy)
            GButton("Verein wechseln") { app.leave(.club) }
            GTextButton("Feedback senden") { sent = false; feedback = true }
            if sent { Muted(THANKS) }
            GTextButton("Abmelden") { app.leave(.logout) }
        }
        .sheet(isPresented: $feedback) {
            if let me = app.me { FeedbackSheet(me: me, page: nil, screen: nil, draft: $draft, onSent: { feedback = false; draft = FeedbackDraft(); sent = true }, onClose: { feedback = false }) }
        }
    }
}
