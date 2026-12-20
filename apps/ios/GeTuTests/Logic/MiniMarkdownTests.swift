import XCTest
@testable import GeTu

// The cases of apps/android/app/src/test/java/ch/getu/app/logic/MiniMarkdownTest.kt; `html` renders the tree to the markup React produced.
final class MiniMarkdownTests: XCTestCase {
    private func esc(_ s: String) -> String { s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;") }
    private func spans(_ l: [Span]) -> String { l.map { $0.bold ? "<strong>\(esc($0.text))</strong>" : $0.italic ? "<em>\(esc($0.text))</em>" : esc($0.text) }.joined() }
    private func html(_ s: String) -> String {
        miniMarkdown(s).map {
            switch $0 {
            case .bullets(let items): "<ul>" + items.map { "<li>\(spans($0))</li>" }.joined() + "</ul>"
            case .para(let lines): "<p>" + lines.map(spans).joined(separator: "<br/>") + "</p>"
            }
        }.joined()
    }

    func testBold() { XCTAssertEqual("<p>a <strong>b</strong> c</p>", html("a **b** c")) }
    func testItalic() { XCTAssertEqual("<p>a <em>b</em> c</p>", html("a *b* c")) }

    func testListWithDashAndStar() {
        XCTAssertEqual("<ul><li>eins</li><li><strong>zwei</strong></li></ul>", html("- eins\n- **zwei**"))
        XCTAssertEqual("<ul><li>a</li><li>b</li></ul>", html("* a\n* b"))
    }

    func testBlankLineSplitsBlocksMixedBlockStaysText() {
        XCTAssertEqual("<p>eins</p><p>zwei</p>", html("eins\n\nzwei"))
        XCTAssertEqual("<p>- a<br/>b</p>", html("- a\nb"))
    }

    func testKeepsHtmlAsLiteralText() { XCTAssertEqual("<p>&lt;b&gt;x&lt;/b&gt;</p>", html("<b>x</b>")) }
}
