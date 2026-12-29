import SwiftUI
import UIKit

struct Shot { let jpeg: Data; let preview: UIImage }

/// The key window drawn before the sheet opens; nil when it cannot be drawn.
@MainActor
func captureScreen() -> UIImage? {
    guard let w = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).flatMap(\.windows).first(where: \.isKeyWindow) else { return nil }
    return UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: false) }
}

/// Scaled to 1600 px, JPEG 80, then 60; nil when still over 1 MiB (the feedback goes without image).
func encodeShot(_ src: UIImage) -> Shot? {
    let (w, h) = fitSize(Int((src.size.width * src.scale).rounded()), Int((src.size.height * src.scale).rounded()))
    var img = src
    if CGFloat(w) != src.size.width * src.scale || CGFloat(h) != src.size.height * src.scale {
        let f = UIGraphicsImageRendererFormat(); f.scale = 1
        img = UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: f).image { _ in src.draw(in: CGRect(x: 0, y: 0, width: w, height: h)) }
    }
    for q in [0.8, 0.6] { if let d = img.jpegData(compressionQuality: q), d.count <= SHOT_MAX_BYTES { return Shot(jpeg: d, preview: img) } }
    return nil
}

/// `GeTu iOS <version> (iOS <x>; <model identifier>)` and `<version> (<build>)`.
@MainActor
func feedbackClient(width: Int) -> Components.Schemas.FeedbackClient {
    let info = Bundle.main.infoDictionary
    let v = info?["CFBundleShortVersionString"] as? String ?? "0", b = info?["CFBundleVersion"] as? String ?? "0"
    var sys = utsname(); uname(&sys)
    let model = withUnsafeBytes(of: &sys.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    return .init(version: "\(v) (\(b))", userAgent: "GeTu iOS \(v) (iOS \(UIDevice.current.systemVersion); \(model))", viewportWidth: width)
}

@Observable @MainActor
final class FeedbackModel {
    var error = ""
    var busy = false
    var withShot = false
    var shot: Shot?

    init(shot: Shot? = nil, error: String = "") { self.shot = shot; self.error = error }

    /// True when sent; on failure `error` says why and the draft stays.
    func send(_ draft: FeedbackDraft, _ page: Components.Schemas.FeedbackPage?, width: Int) async -> Bool {
        let bad = textError(draft.text)
        if !bad.isEmpty { error = bad; return false }
        busy = true; error = ""
        defer { busy = false }
        do {
            let body = try buildBody(draft, page, feedbackClient(width: width), jpeg: withShot ? shot?.jpeg : nil, pk: Api.feedbackPk)
            _ = try await Api.call { try await Api.client.createFeedback(body: .json(body)).created }
            return true
        }
        catch { self.error = sendError(error); return false }
    }
}

/// Sheet over the current screen. `page` and `screen` were captured when «Feedback senden» was tapped; the draft survives closing.
struct FeedbackSheet: View {
    let me: Components.Schemas.Me
    let page: Components.Schemas.FeedbackPage?
    let screen: UIImage?
    @Binding var draft: FeedbackDraft
    let onSent: () -> Void
    let onClose: () -> Void
    @State private var model: FeedbackModel
    @State private var width = 0
    @FocusState private var focus: Bool
    @Environment(\.dynamicTypeSize) private var dts

    init(me: Components.Schemas.Me, page: Components.Schemas.FeedbackPage?, screen: UIImage?, draft: Binding<FeedbackDraft>, model: FeedbackModel = FeedbackModel(), onSent: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.me = me; self.page = page; self.screen = screen; _draft = draft; self.onSent = onSent; self.onClose = onClose; _model = State(initialValue: model)
    }

    var body: some View {
        @Bindable var m = model
        let label = "Was ist passiert, oder was wünschst du dir?"
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Tok.space4) {
                    Muted("Etwas funktioniert nicht oder könnte besser sein? Deine Nachricht liest das GeTu.club-Team.")
                    VStack(alignment: .leading, spacing: Tok.space1) {
                        Muted("Worum geht es?")
                        Picker("Worum geht es?", selection: $draft.kind) { ForEach(KINDS, id: \.0) { Text($0.1).tag($0.0) } }.pickerStyle(.segmented)
                    }
                    VStack(alignment: .leading, spacing: Tok.space1) {
                        Muted(label)
                        TextEditor(text: Binding(get: { draft.text }, set: { draft.text = String($0.prefix(TEXT_MAX)) }))
                            .tok("body").foregroundStyle(Tok.ink).scrollContentBackground(.hidden).focused($focus)
                            .textInputAutocapitalization(.sentences).accessibilityLabel(label).accessibilityIdentifier("feedback.text")
                            .padding(.horizontal, 8).frame(minHeight: 140)
                            .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                            .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(m.error.isEmpty ? Tok.inkMuted : Tok.absent, lineWidth: m.error.isEmpty ? 1 : 1.5))
                    }
                    ErrorBox(m.error)
                    Toggle(isOn: Binding(get: { draft.withPage && page != nil }, set: { draft.withPage = $0 })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Aktuelle Seite mitsenden").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                            Muted(page.map { ($0.title.isEmpty ? "" : $0.title + " ") + "(\($0.path))" } ?? "Diese Seite lässt sich nicht mitsenden.")
                        }
                    }
                    .tint(Tok.petrol).disabled(page == nil).frame(minHeight: 48).accessibilityIdentifier("feedback.page")
                    if let s = m.shot {
                        HStack(spacing: Tok.space4) {
                            Toggle(isOn: $m.withShot) { Text("Bildschirmfoto mitsenden").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink) }.tint(Tok.petrol)
                            Image(uiImage: s.preview).resizable().scaledToFit().frame(height: 72).overlay(Rectangle().stroke(Tok.line, lineWidth: 1)).accessibilityLabel("Vorschau des Bildschirmfotos")
                        }
                        .frame(minHeight: 48)
                        Muted("Ein Bild kann Daten anderer Personen zeigen. Häng es nur an, wenn das GeTu.club-Team sie sehen darf.")
                    }
                    Muted("Dazu Version, iOS-Version und Gerät. Keine Daten von Turner:innen.")
                    if me.emailVerified, let e = me.email, !e.isEmpty { Muted("Antworten kommen an \(e).") }
                    let buttons = dts.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Tok.space2)) : AnyLayout(HStackLayout(spacing: Tok.space2))
                    buttons {
                        GButton("Abbrechen", action: onClose)
                        GButton(m.busy ? "Wird gesendet …" : "Feedback senden", primary: true) { send() }.disabled(m.busy).accessibilityIdentifier("feedback.send")
                    }
                }
                .padding(Tok.space4).frame(maxWidth: 560, alignment: .leading).frame(maxWidth: .infinity)
            }
            .background(Tok.surface.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Feedback senden").lightBar()
            .background(GeometryReader { g in Color.clear.onAppear { width = Int(g.size.width) } })
            // The encode is a few milliseconds of work; main actor is fine.
            .task(id: screen.map { ObjectIdentifier($0) }) { if let screen, m.shot == nil { m.shot = encodeShot(screen) } }
        }
        .presentationDetents([.large]).presentationDragIndicator(.visible)
    }

    private func send() {
        Task { if await model.send(draft, page, width: width) { onSent() } }
    }
}
