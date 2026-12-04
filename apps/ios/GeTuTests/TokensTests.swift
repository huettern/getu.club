import XCTest
@testable import GeTu

final class TokensTests: XCTestCase {
    private func css() throws -> String {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("web/src/tokens.css")
        return try String(contentsOf: url, encoding: .utf8)
    }

    func matches(_ pattern: String, in s: String) -> [[String]] {
        let re = try! NSRegularExpression(pattern: pattern)
        return re.matches(in: s, range: NSRange(s.startIndex..., in: s)).map { m in (1..<m.numberOfRanges).map { String(s[Range(m.range(at: $0), in: s)!]) } }
    }

    func testColoursMatchCss() throws {
        let css = try css()
        let found = Dictionary(matches("--([a-z-]+):\\s*#([0-9a-f]{6})", in: css).map { ($0[0], UInt32($0[1], radix: 16)!) }, uniquingKeysWith: { $1 })
        XCTAssertEqual(Tok.hex.count, found.count, "every CSS colour is ported")
        for (name, value) in Tok.hex { XCTAssertEqual(found[name], value, name) }
    }

    func testLengthsMatchCss() throws {
        let css = try css()
        let found = Dictionary(matches("--((?:space|radius)-[a-z0-9]+):\\s*(\\d+)px", in: css).map { ($0[0], CGFloat(Double($0[1])!)) }, uniquingKeysWith: { $1 })
        XCTAssertEqual(Tok.lengths, found)
        XCTAssertEqual([Tok.space1, Tok.space2, Tok.space4, Tok.space6, Tok.radiusSm, Tok.radiusMd, Tok.radiusLg], [4, 8, 16, 24, 4, 8, 16])
    }

    func testTextStylesMatchCss() throws {
        let line = try XCTUnwrap(matches("text styles: ([^*]*)\\*/", in: try css()).first?[0])
        let found = Dictionary(matches("([a-z]+) (\\d+)/(\\d+) (\\d+)", in: line).map { ($0[0], (CGFloat(Double($0[1])!), CGFloat(Double($0[2])!), Int($0[3])!)) }, uniquingKeysWith: { $1 })
        XCTAssertEqual(Tok.text.count, found.count)
        for (name, t) in Tok.text { let f = try XCTUnwrap(found[name], name)
            XCTAssertTrue(f == (t.size, t.line, t.weight), name) }
    }
}
