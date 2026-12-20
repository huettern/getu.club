import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Search.kt (itself a port of apps/web/src/search.ts).
protocol SearchItem { var id: String { get }; var name: String { get }; var sub: String { get } }
struct Item: SearchItem, Equatable { let id: String; let name: String; let sub: String }

private let de = Locale(identifier: "de")

/// Same as `localeCompare(b, 'de')` in apps/web/src/search.ts.
func deCompare(_ a: String, _ b: String) -> Int { a.compare(b, locale: de).rawValue }

/// Lower case, accents dropped, ß as ss.
func norm(_ s: String) -> String {
    var out = String.UnicodeScalarView()
    for c in s.lowercased().decomposedStringWithCanonicalMapping.unicodeScalars where !(0x300...0x36F).contains(c.value) { out.append(c) }
    return String(out).replacingOccurrences(of: "ß", with: "ss")
}

private func isWordChar(_ c: Character) -> Bool { c == "+" || (c.isASCII && (c.isLetter || c.isNumber)) }
private func words(_ s: String) -> [String] { norm(s).split(whereSeparator: { !isWordChar($0) }).map(String.init) }

/// Damerau-Levenshtein distance (swapped neighbours count as one edit).
private func lev(_ a: [Character], _ b: [Character]) -> Int {
    var d = Array(repeating: Array(repeating: 0, count: b.count + 1), count: a.count + 1)
    for i in 0...a.count { d[i][0] = i }
    for j in 0...b.count { d[0][j] = j }
    if a.isEmpty || b.isEmpty { return d[a.count][b.count] }
    for i in 1...a.count {
        for j in 1...b.count {
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1))
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] { d[i][j] = min(d[i][j], d[i - 2][j - 2] + 1) }
        }
    }
    return d[a.count][b.count]
}

/// Letters of t appear in w in order.
private func subseq(_ t: [Character], _ w: [Character]) -> Bool {
    var i = 0
    for c in w where i < t.count && c == t[i] { i += 1; if i == t.count { return true } }
    return false
}

private func wordScore(_ t: String, _ ws: [String]) -> Double {
    let tc = Array(t)
    var best = 0.0
    for w in ws {
        let wc = Array(w)
        let k = w.range(of: t).map { w.distance(from: w.startIndex, to: $0.lowerBound) }
        let s: Double
        if k == 0 { s = 100.0 - Double(wc.count - tc.count) }
        else if k != nil { s = 60 }
        else if tc.count >= 3 && lev(tc, Array(wc.prefix(tc.count))) <= 1 { s = 50 }
        else if tc.count >= 4 && lev(tc, wc) <= 2 { s = 45 }
        else if tc.count >= 3 && subseq(tc, wc) { s = 25 }
        else { s = 0 }
        best = max(best, s)
    }
    return best
}

private func score(_ i: any SearchItem, _ tokens: [String]) -> Double {
    let nw = words(i.name), sw = words(i.sub)
    let compact = String(norm(i.name + i.sub).filter(isWordChar))
    var total = 0.0
    for t in tokens {
        var s = max(wordScore(t, nw), wordScore(t, sw) * 0.6)
        if s == 0 && compact.contains(t) { s = 50 }
        if s == 0 { return 0 }
        total += s
    }
    return total
}

/// Items matching every word of the query, best first, ties by name. An empty query returns all items unchanged.
func search<T: SearchItem>(_ items: [T], _ query: String) -> [T] {
    let tokens = words(query)
    if tokens.isEmpty { return items }
    return items.enumerated().map { ($0.offset, $0.element, score($0.element, tokens)) }.filter { $0.2 > 0 }
        .sorted { a, b in a.2 != b.2 ? a.2 > b.2 : { let c = deCompare(a.1.name, b.1.name); return c != 0 ? c < 0 : a.0 < b.0 }() }
        .map { $0.1 }
}

/// [before, match, after] for the first substring hit of a query word (longest word first).
func highlight(_ name: String, _ query: String) -> (String, String, String) {
    let nn = norm(name), chars = Array(name)
    for t in words(query).sorted(by: { $0.count > $1.count }) {
        if let r = nn.range(of: t) {
            let k = min(nn.distance(from: nn.startIndex, to: r.lowerBound), chars.count), e = min(k + t.count, chars.count)
            return (String(chars[..<k]), String(chars[k..<e]), String(chars[e...]))
        }
    }
    return (name, "", "")
}
