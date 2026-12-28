import SwiftUI
import UIKit
import WebKit

/// The list with everything a handout shows opened: name, assignees and item notes.
@MainActor
func handoutList(_ l: ElementListDoc, _ o: Owners) -> ElementListDoc {
    var x = opened(l, o)
    for i in x.items.indices {
        let item = x.items[i]
        if let ct = item.noteCt { x.items[i].note = KeyModel.current?.text(ct, plain: item.note ?? "", .itemNote, row: item.id ?? "") ?? item.note }
    }
    return x
}

/// The pictograms as `data:` URIs, fetched with the app's session (they need the login); one the server does not give leaves its box empty.
@MainActor
private func dataUris(_ ids: [String]) async throws -> [String: String] {
    var uris: [String: String] = [:]
    for sha in Set(ids) {
        var r = URLRequest(url: Api.baseURL.appendingPathComponent("api/v2/packets/getu/elements/pictograms/\(sha)"))
        r.setValue(Api.clientHeader, forHTTPHeaderField: "X-Client")
        let (data, response) = try await Api.session.data(for: r)
        guard let h = response as? HTTPURLResponse, h.statusCode == 200 else { continue }
        uris[sha] = "data:\(h.value(forHTTPHeaderField: "Content-Type") ?? "image/png");base64,\(data.base64EncodedString())"
    }
    return uris
}

/// The handout (`handoutHtml`) of the opened list in a web view without JavaScript or cookies and with a page that loads nothing, then the iOS print sheet.
@Observable @MainActor
final class PrintPage: NSObject, WKNavigationDelegate {
    let web: WKWebView
    var name = ""
    var ready = false
    var failed = false

    override init() {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        c.defaultWebpagePreferences.allowsContentJavaScript = false
        web = WKWebView(frame: .zero, configuration: c)
        super.init()
        web.navigationDelegate = self
        // Earlier builds left the session cookie in the default store.
        WKWebsiteDataStore.default().removeData(ofTypes: [WKWebsiteDataTypeCookies], modifiedSince: .distantPast) {}
    }

    func start(_ id: String, leader: String, club: String) async {
        do {
            let served = try await Api.call { try await Api.client.getElementList(path: .init(id: id)).ok.body.json }
            let owned = await owners()
            let l = handoutList(served, owned)
            let pictograms = try await dataUris(l.items.compactMap { $0.element.pictogram })
            name = l.name
            web.loadHTMLString(handoutHtml(l, leader: leader, club: club, today: formatDate(today()), pictograms: pictograms), baseURL: nil)
        } catch { if !Task.isCancelled { failed = true } }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { ready = true }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed = true }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed = true }

    /// iOS print sheet: print or save as PDF.
    func present() {
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general; info.jobName = name
        let c = UIPrintInteractionController.shared
        c.printInfo = info
        c.printFormatter = web.viewPrintFormatter()
        c.present(from: web.bounds, in: web, animated: true)
    }
}

private struct WebHost: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

struct PrintView: View {
    let id: String
    let leader: String
    let club: String
    @State private var page = PrintPage()

    var body: some View {
        VStack(spacing: 0) {
            WebHost(web: page.web)
            VStack(spacing: Tok.space2) {
                if page.failed { ErrorBox("Die Seite konnte nicht geladen werden. Versuche es nochmals.") }
                GButton(page.ready ? "Drucken oder als PDF speichern" : "Lädt …", primary: true) { page.present() }.disabled(!page.ready).accessibilityIdentifier("print.go")
            }
            .padding(Tok.space4).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
        }
        .navigationTitle("Drucken").lightBar()
        .task { await page.start(id, leader: leader, club: club) }
    }
}
