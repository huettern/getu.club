import SwiftUI

/// Filled or outlined 48 pt button of the design in docs/wireframes (petrol primary, raised secondary); `pill` for the login button.
struct GButtonStyle: ButtonStyle {
    var primary = false
    var pill = false
    /// Secondary text colour, for a button on a coloured tile.
    var textColor: Color?
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = AnyShape(pill ? AnyShape(Capsule()) : AnyShape(RoundedRectangle(cornerRadius: Tok.radiusMd)))
        configuration.label
            .tok("label").fontWeight(.semibold)
            .foregroundStyle(!enabled ? Tok.inkMuted : primary ? .white : textColor ?? Tok.ink)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background { shape.fill(primary && enabled ? Tok.petrol : Tok.surfaceRaised); shape.stroke(!enabled ? Tok.line : primary ? Tok.petrol : Tok.inkMuted, lineWidth: 1) }
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

struct GButton: View {
    let title: String
    var primary = false
    var pill = false
    let action: () -> Void
    init(_ title: String, primary: Bool = false, pill: Bool = false, action: @escaping () -> Void) { self.title = title; self.primary = primary; self.pill = pill; self.action = action }
    var body: some View { Button(title, action: action).buttonStyle(GButtonStyle(primary: primary, pill: pill)) }
}

struct GTextButton: View {
    let title: String
    var danger = false
    let action: () -> Void
    init(_ title: String, danger: Bool = false, action: @escaping () -> Void) { self.title = title; self.danger = danger; self.action = action }
    var body: some View {
        Button(title, action: action).tok("label").fontWeight(.semibold).foregroundStyle(danger ? Tok.absent : Tok.petrol).frame(maxWidth: .infinity, minHeight: 48)
    }
}

struct Muted: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted).fixedSize(horizontal: false, vertical: true) }
}

/// Error box of the boards: 1.5 pt red border, the first sentence bold in red.
struct ErrorBox: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        if !text.isEmpty {
            let cut = text.range(of: ". ").map { text.index(after: $0.lowerBound) } ?? text.endIndex
            (Text(text[..<cut]).fontWeight(.bold).foregroundStyle(Tok.absent) + Text(text[cut...]))
                .tok("label").foregroundStyle(Tok.ink)
                .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.absent, lineWidth: 1.5))
                .accessibilityIdentifier("error")
        }
    }
}

struct GField: View {
    enum Kind { case text, email, password }
    let label: String
    @Binding var text: String
    var kind: Kind = .text
    /// A password being set: iOS then offers to save it, so the keychain does not keep the old one.
    var isNew = false
    var caption = ""
    var id = ""
    @State private var shown = false

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space1) {
            Text(label).tok("caption").foregroundStyle(Tok.inkMuted).accessibilityHidden(true)
            HStack(spacing: Tok.space2) {
                Group {
                    if kind == .password && !shown { SecureField("", text: $text) } else { TextField("", text: $text) }
                }
                .tok("body")
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .keyboardType(kind == .email ? .emailAddress : .default)
                .textContentType(kind == .password ? isNew ? .newPassword : .password : kind == .email ? .username : nil)
                .accessibilityLabel(label).accessibilityIdentifier(id)
                if kind == .password {
                    Button { shown.toggle() } label: { Image(systemName: shown ? "eye.slash" : "eye").foregroundStyle(Tok.inkMuted).dynamicTypeSize(...DynamicTypeSize.accessibility1).frame(width: 44, height: 44) }
                        .accessibilityLabel(shown ? "Passwort verbergen" : "Passwort anzeigen")
                }
            }
            .padding(.leading, 12).padding(.trailing, kind == .password ? 0 : 12)
            .frame(minHeight: 56)
            .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
            .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1))
            if !caption.isEmpty { Text(caption).tok("caption").foregroundStyle(Tok.inkMuted) }
        }
    }
}

struct Pill: View {
    let text: String
    var fill: Color
    var ink: Color = Tok.ink
    var body: some View {
        Text(text).tok("caption").foregroundStyle(ink).padding(.horizontal, 10).padding(.vertical, 3)
            .background(fill, in: Capsule()).overlay(Capsule().stroke(Tok.line, lineWidth: 1))
    }
}

/// Page of the public screens: a scrolling column of at most 440 pt (iPad) with 16 pt gaps; `brand` adds the petrol login header, which reaches up to the top of the screen.
struct AuthForm<Content: View>: View {
    var brand = false
    /// The id of a view to scroll above the keyboard once it is set.
    var reveal: String? = nil
    @ViewBuilder var content: Content

    var body: some View {
        Group {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        if brand { BrandHeader() }
                        VStack(alignment: .leading, spacing: brand ? 20 : Tok.space4) { content }
                            .padding(brand ? EdgeInsets(top: 32, leading: Tok.space6, bottom: Tok.space6, trailing: Tok.space6) : EdgeInsets(top: Tok.space4, leading: Tok.space4, bottom: Tok.space4, trailing: Tok.space4))
                            .frame(maxWidth: 440, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity)
                }
                .scrollClipDisabled(brand) // the header's petrol reaches up into the status bar region
                .task(id: reveal) {
                    guard let reveal else { return }
                    try? await Task.sleep(for: .milliseconds(350)) // The keyboard has to be up before the free height is known.
                    if !Task.isCancelled { withAnimation { proxy.scrollTo(reveal, anchor: .bottom) } }
                }
            }
        }
        .background(Tok.surface.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
    }
}

/// Petrol login header: white lockup, rings decoration, headline. No club here. The petrol also extends far above it, for the status bar region (`AuthForm` turns the scroll clip off).
struct BrandHeader: View {
    var body: some View {
        let shape = UnevenRoundedRectangle(bottomLeadingRadius: 28, bottomTrailingRadius: 28)
        VStack(alignment: .leading) {
            Image("BrandLockupWhite").resizable().scaledToFit().frame(height: 40).accessibilityLabel("GeTu.club")
            Spacer(minLength: Tok.space2)
            Text("Der Trainingsalltag deines Turnvereins.").font(.title.weight(.bold)).foregroundStyle(Tok.surface).frame(maxWidth: 270, alignment: .leading)
        }
        .padding(.init(top: 16, leading: 24, bottom: 28, trailing: 24))
        .frame(maxWidth: .infinity, minHeight: 236, alignment: .topLeading)
        .background(alignment: .topTrailing) { Rings().frame(width: 300, height: 300).offset(x: 86, y: -70) }
        .clipShape(shape)
        .background(alignment: .top) { Tok.petrol.frame(height: 300).offset(y: -300) }
        .background(Tok.petrol, in: shape)
    }
}

/// The rings of the brand symbol: its 96-unit artwork, scaled to 300.
private struct Rings: View {
    var body: some View {
        Canvas { ctx, size in
            let u = size.width / 96
            let c = Tok.color("petrol-line")
            for x in [29.0, 67.0] {
                var strap = Path(); strap.move(to: CGPoint(x: x * u, y: 0)); strap.addLine(to: CGPoint(x: x * u, y: 44 * u))
                ctx.stroke(strap, with: .color(c), style: StrokeStyle(lineWidth: 3.6 * u, lineCap: .round))
                ctx.stroke(Path(ellipseIn: CGRect(x: (x - 13) * u, y: 47 * u, width: 26 * u, height: 26 * u)), with: .color(c), lineWidth: 4.6 * u)
            }
        }
        .accessibilityHidden(true)
    }
}

/// «läuft auf GeTu.club» footer and the privacy link of the login page.
struct LoginFooter: View {
    let privacyUrl: String
    var body: some View {
        VStack(spacing: Tok.space2) {
            if let url = URL(string: privacyUrl), !privacyUrl.isEmpty { Link("Datenschutzerklärung", destination: url).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 48) }
            Link("Hilfe", destination: helpURL(Api.baseURL)).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 48)
            HStack(spacing: Tok.space2) {
                Image("BrandSymbol").resizable().scaledToFit().frame(width: 18, height: 18).accessibilityHidden(true)
                Text("läuft auf GeTu.club").tok("caption").foregroundStyle(Tok.inkMuted)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

extension View {
    /// Light bar of the sub-screens (white, inline title) as the AppBar in apps/android/app/src/main/java/ch/getu/app/Ui.kt.
    func lightBar() -> some View {
        navigationBarTitleDisplayMode(.inline).toolbarBackground(Tok.surfaceRaised, for: .navigationBar).toolbarBackground(.visible, for: .navigationBar)
    }
}
