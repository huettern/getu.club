import Foundation

// Port of apps/android/.../logic/ElementSearch.kt (itself a port of apps/web/src/elementSearch.ts).
typealias CatElement = Components.Schemas.Element
/// shortcut: declared by hand and fetched with `Api.getJSON`; the generated `ElementAbbreviation` loses `abbr` (its schema carries a `not`) and rejects the key. Upgrade when the generator keeps it.
struct Abbreviation: Decodable, Equatable { let abbr: String; let expansion: String }

/// UI order, codes and names of the apparatus filter.
let APPARATUS: [(String, String)] = [("Bo", "Boden"), ("Re", "Reck"), ("Ba", "Barren"), ("SSB", "Schulstufenbarren"), ("SR", "Ringe/Schaukelringe"), ("Sp", "Sprung")]
func appCode(_ e: CatElement) -> String { e.apparatus?.rawValue ?? "" }
/// The catalogue marks held elements with a trailing `--`; it reads like an import error, so it is not shown.
func cleanTitle(_ t: String) -> String { t.replacingOccurrences(of: "\\s*--(?=[\\s),]|$)", with: "", options: .regularExpression) }
func isHeld(_ t: String) -> Bool { cleanTitle(t) != t }
func code(_ a: String?) -> String { (a ?? "").uppercased() }
func appName(_ a: String?) -> String { APPARATUS.first { $0.0 == a }?.1 ?? "Ohne Gerät" }

/// Lower case, umlauts and ae/oe/ue to a/o/u, ss, fractions as 1/2, punctuation to spaces, one space around.
func fold(_ s: String) -> String {
    var t = norm(s).replacing(/ae|oe|ue/) { String($0.output.prefix(1)) }
    for (f, r) in [("½", " 1/2 "), ("¼", " 1/4 "), ("¾", " 3/4 "), ("⅞", " 7/8 ")] { t = t.replacingOccurrences(of: f, with: r) }
    t = t.replacingOccurrences(of: "[,.:;()'’\"«»!?–-]", with: " ", options: .regularExpression)
    return " " + t.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression) + " "
}

struct Indexed { let e: CatElement; let ft: String; let fg: String }
func buildIndex(_ els: [CatElement]) -> [Indexed] { els.map { Indexed(e: $0, ft: fold($0.title), fg: fold($0.groups.joined(separator: " "))) } }

struct Filters: Equatable { var app = ""; var sw: [String] = []; var group = ""; var level = "" }
let NO_FILTERS = Filters()
/// The "Ohne SW (K, B)" value of the difficulty filter.
let NO_SW = "none"

struct Exp: Equatable { let from: String; let to: String }
private struct Parsed { var terms: [String] = [], ids: [String] = [], sws: [String] = [], exps: [Exp] = [] }

private func matches(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }

private func parse(_ q: String, _ abbr: [String: String]) -> Parsed {
    var p = Parsed()
    for t in fold(q).trimmingCharacters(in: .whitespaces).split(separator: " ").map(String.init) {
        if matches(t, "^#?[0-9]{2,4}$") { p.ids.append(t.replacingOccurrences(of: "#", with: "")) }
        else if matches(t, "^sw[4-7]$") { p.sws.append(t.uppercased()); p.exps.append(Exp(from: t, to: "Schwierigkeit " + t.uppercased())) }
        else if let x = abbr[t] { p.exps.append(Exp(from: t, to: x)); p.terms.append(fold(x).trimmingCharacters(in: .whitespaces)) }
        else { p.terms.append(t) }
    }
    return p
}

/// nil drops the element.
private func score(_ x: Indexed, _ p: Parsed) -> Double? {
    let e = x.e
    var s = 0.0
    for id in p.ids {
        let n = String(e.id)
        if !n.hasPrefix(id) { return nil }
        s += n == id ? 15 : 5
    }
    if !p.sws.isEmpty && !p.sws.contains(e.difficulty ?? "") { return nil }
    for t in p.terms {
        if x.ft.contains(" " + t) { s += 3 }
        else if t.count >= 3 && x.ft.contains(t) { s += 1.5 }
        else if x.fg.contains(t) { s += 0.5 }
        else { return nil }
    }
    if let t0 = p.terms.first, x.ft.hasPrefix(" " + t0) { s += 2 }
    return s - Double(e.title.utf16.count) / 400.0
}

private let ORDER = APPARATUS.map(\.0)
private func byDefault(_ a: CatElement, _ b: CatElement) -> Int {
    let ia = a.apparatus.flatMap { ORDER.firstIndex(of: $0.rawValue) } ?? 99, ib = b.apparatus.flatMap { ORDER.firstIndex(of: $0.rawValue) } ?? 99
    if ia != ib { return ia < ib ? -1 : 1 }
    let da = a.difficulty ?? "", db = b.difficulty ?? ""
    if da != db { return da < db ? -1 : 1 }
    return deCompare(a.title, b.title)
}

struct ElementResult { let results: [CatElement]; let counts: [String: Int]; let total: Int; let exps: [Exp] }

/// Gerät counts ignore the Gerät and Gruppe filters; the query and the other filters apply.
func searchElements(_ index: [Indexed], _ q: String, _ abbreviations: [Abbreviation], _ f: Filters) -> ElementResult {
    let p = parse(q, Dictionary(abbreviations.map { ($0.abbr, $0.expansion) }, uniquingKeysWith: { _, b in b }))
    var base: [(CatElement, Double)] = []
    for x in index {
        guard let s = score(x, p) else { continue }
        if !f.sw.isEmpty && !f.sw.contains(x.e.difficulty ?? NO_SW) { continue }
        if !f.level.isEmpty && !x.e.levels.contains(f.level) { continue }
        base.append((x.e, s))
    }
    var counts: [String: Int] = [:]
    for (e, _) in base { counts[appCode(e), default: 0] += 1 }
    let hit = base.enumerated().filter { (_, x) in (f.app.isEmpty || appCode(x.0) == f.app) && (f.group.isEmpty || x.0.groups.contains(f.group)) }
    let ranked = !p.terms.isEmpty || !p.ids.isEmpty
    let sorted = hit.sorted { a, b in
        if ranked && a.element.1 != b.element.1 { return a.element.1 > b.element.1 }
        let c = byDefault(a.element.0, b.element.0)
        return c != 0 ? c < 0 : a.offset < b.offset
    }
    return ElementResult(results: sorted.map(\.element.0), counts: counts, total: base.count, exps: p.exps)
}

/// What a level tag of the STV catalogue means: «B» Basiselement, «K1-W» Wahlelement im K1, «K3-P» Pflichtelement im K3; unknown tags give nil.
func levelName(_ tag: String) -> String? {
    if tag == "B" { return "Basiselement" }
    guard let m = tag.wholeMatch(of: /(K[0-9])-([WP])/) else { return nil }
    return "\(m.2 == "W" ? "Wahlelement" : "Pflichtelement") im \(m.1)"
}
