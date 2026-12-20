import SwiftUI
import UIKit
import WebKit

/// Print page of an Übung: the web's print page (apps/web/src/ElementPrint.tsx), same layout, no second renderer.
func printURL(_ id: String) -> URL { Api.baseURL.appendingPathComponent("elemente/uebungen/\(id)/drucken") }

@Observable @MainActor
final class PrintPage: NSObject, WKNavigationDelegate {
    let web = WKWebView(frame: .zero)
    var ready = false
    var failed = false

    override init() { super.init(); web.navigationDelegate = self }

    func start(_ id: String) async {
        // The page needs the login: hand the app's session cookie to the web view.
        let store = web.configuration.websiteDataStore.httpCookieStore
        for c in HTTPCookieStorage.shared.cookies(for: Api.baseURL) ?? [] { await store.setCookie(c) }
        web.load(URLRequest(url: printURL(id)))
        // The page loads the list over the API after it has started: wait for the rows, hide the page's own bar.
        for _ in 0..<40 {
            let r = try? await web.evaluateJavaScript("(function(){var r=document.querySelector('.ph-rows');var b=document.querySelector('.ph-bar');if(b)b.style.display='none';return !!r})()") as? Bool
            if r == true { ready = true; return }
            if failed { return }
            try? await Task.sleep(for: .milliseconds(500))
        }
        failed = true
    }

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { Task { @MainActor in failed = true } }

    /// iOS print sheet: print or save as PDF.
    func present(_ name: String) {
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
    let name: String
    @State private var page = PrintPage()

    var body: some View {
        VStack(spacing: 0) {
            WebHost(web: page.web)
            VStack(spacing: Tok.space2) {
                if page.failed { ErrorBox("Die Seite konnte nicht geladen werden. Versuche es nochmals.") }
                GButton(page.ready ? "Drucken oder als PDF speichern" : "Lädt …", primary: true) { page.present(name) }.disabled(!page.ready).accessibilityIdentifier("print.go")
            }
            .padding(Tok.space4).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
        }
        .navigationTitle("Drucken").lightBar()
        .task { await page.start(id) }
    }
}
