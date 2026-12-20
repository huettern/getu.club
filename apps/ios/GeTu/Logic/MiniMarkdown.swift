import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/MiniMarkdown.kt (itself a port of apps/web/src/miniMarkdown.ts): the tree; the screen draws it.
struct Span: Equatable { var text: String; var bold = false; var italic = false }

enum Block: Equatable {
    /// One paragraph; a line break between the lines.
    case para([[Span]])
    case bullets([[Span]])
}

private let INLINE = try! NSRegularExpression(pattern: "\\*\\*(.+?)\\*\\*|\\*(.+?)\\*")

private func inline(_ text: String) -> [Span] {
    let ns = text as NSString
    var out: [Span] = [], last = 0
    for m in INLINE.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        if m.range.location > last { out.append(Span(text: ns.substring(with: NSRange(location: last, length: m.range.location - last)))) }
        out.append(m.range(at: 1).location != NSNotFound ? Span(text: ns.substring(with: m.range(at: 1)), bold: true) : Span(text: ns.substring(with: m.range(at: 2)), italic: true))
        last = m.range.location + m.range.length
    }
    if last < ns.length { out.append(Span(text: ns.substring(from: last))) }
    return out
}

/// Coach hints: blank line = block; all lines `- ` or `* ` = list; `**bold**`, `*italic*`; the rest is text (no HTML).
func miniMarkdown(_ src: String) -> [Block] {
    src.replacingOccurrences(of: "\r\n?", with: "\n", options: .regularExpression)
        .replacingOccurrences(of: "\n\\s*\n", with: "\u{0}", options: .regularExpression).components(separatedBy: "\u{0}")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.map { b in
            let lines = b.components(separatedBy: "\n")
            return lines.allSatisfy { $0.hasPrefix("- ") || $0.hasPrefix("* ") } ? .bullets(lines.map { inline(String($0.dropFirst(2))) }) : .para(lines.map(inline))
        }
}
