import SwiftUI
import WebKit

/// The logo file as the API serves it: PNG as an image, SVG as bytes for a web view.
enum Logo: Equatable { case png(UIImage), svg(Data) }

@MainActor private var logoCache: [String: Logo] = [:]

/// An SVG drawn by a non-interactive web view (UIKit cannot draw SVG); JavaScript is off and the file is an `<img>`, so the file cannot run anything.
struct SvgView: UIViewRepresentable {
    let data: Data

    final class Coordinator { var loaded: Data? }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.defaultWebpagePreferences.allowsContentJavaScript = false
        let w = WKWebView(frame: .zero, configuration: c)
        w.isOpaque = false; w.backgroundColor = .clear; w.scrollView.backgroundColor = .clear; w.scrollView.isScrollEnabled = false; w.isUserInteractionEnabled = false
        return w
    }

    func updateUIView(_ w: WKWebView, context: Context) {
        guard context.coordinator.loaded != data else { return }
        context.coordinator.loaded = data
        w.loadHTMLString("<meta name=viewport content='width=device-width'><style>html,body{margin:0;height:100%;background:transparent}img{width:100%;height:100%;object-fit:contain;object-position:left center}</style><img src='data:image/svg+xml;base64,\(data.base64EncodedString())'>", baseURL: nil)
    }
}

/// The current club's logo (`GET /club/logo` through the login session) or, without one, its name as text (`ClubMark` in apps/android/app/src/main/java/ch/getu/app/ClubUi.kt).
/// `rev` busts the cache after an upload; `logo` injects the file (snapshots).
struct ClubMark: View {
    let club: Components.Schemas.Club
    var height: CGFloat = 32
    var rev = 0
    @State private var logo: Logo?
    @State private var failed = false

    init(club: Components.Schemas.Club, height: CGFloat = 32, rev: Int = 0, logo: Logo? = nil) { self.club = club; self.height = height; self.rev = rev; _logo = State(initialValue: logo) }

    var body: some View {
        if !club.hasLogo || failed {
            Text(club.name).tok("heading").foregroundStyle(Tok.ink).lineLimit(1)
        } else {
            Group {
                switch logo {
                case .png(let i): Image(uiImage: i).resizable().scaledToFit()
                case .svg(let d): SvgView(data: d)
                case nil: Color.clear
                }
            }
            .frame(height: height).frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore).accessibilityLabel(club.name).accessibilityAddTraits(.isImage)
            .task(id: "\(club.id)-\(rev)") { if logo == nil { await load() } }
        }
    }

    private func load() async {
        let key = "\(club.id)-\(rev)"
        if let l = logoCache[key] { logo = l; return }
        guard let (data, type) = try? await Api.sendRaw("GET", "club/logo", query: ["r": "\(rev)"]) else { failed = true; return }
        let l: Logo? = type.contains("svg") ? .svg(data) : UIImage(data: data).map(Logo.png)
        guard let l else { failed = true; return }
        logoCache[key] = l; logo = l
    }
}
