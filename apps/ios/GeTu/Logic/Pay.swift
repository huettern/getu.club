import Foundation

// Port of apps/android/.../logic/Pay.kt (itself a port of apps/web/src/pay.ts): period, money and list helpers of Entschädigung and Meine Einsätze.
typealias Season = Components.Schemas.Season
typealias Einsatz = Components.Schemas.Einsatz

let DEFAULT_SEASON = Season(startMonth: 8, startDay: 1)
let MONTH_NAMES = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
private let SHORT = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."]
/// The API takes at most this many days between `from` and `to`.
let MAX_DAYS = 400

/// "1. Aug. 2026"
func formatShort(_ iso: String) -> String {
    let p = iso.split(separator: "-").map { Int($0)! }
    return "\(p[2]). \(SHORT[p[1] - 1]) \(p[0])"
}

private func iso(_ y: Int, _ m: Int, _ d: Int) -> String { String(format: "%04d-%02d-%02d", y, m, d) }

struct SeasonSpan: Equatable { let year: Int; let from: String; let to: String; let label: String }

/// The season that begins in year `year`: ends the day before one year later, labelled «2026/27» (a season from 1 January is just «2026»).
func seasonStarting(_ s: Season, _ year: Int) -> SeasonSpan {
    SeasonSpan(year: year, from: iso(year, s.startMonth, s.startDay), to: addDays(iso(year + 1, s.startMonth, s.startDay), -1),
               label: s.startMonth == 1 && s.startDay == 1 ? "\(year)" : "\(year)/\(String(format: "%02d", (year + 1) % 100))")
}

/// The season that contains `date`.
func seasonOf(_ s: Season, _ date: String) -> SeasonSpan {
    let y = Int(date.prefix(4))!
    return seasonStarting(s, date < iso(y, s.startMonth, s.startDay) ? y - 1 : y)
}

enum PeriodKind: Int, CaseIterable { case season, year, custom }

/// `year`: the season's start year or the calendar year; `from`/`to` only for «Eigener Zeitraum».
struct PayPeriod: Equatable { var kind: PeriodKind; var year: Int; var from: String; var to: String }

func initialPeriod(_ s: Season, _ now: String) -> PayPeriod { let x = seasonOf(s, now); return PayPeriod(kind: .season, year: x.year, from: x.from, to: now) }

/// Another segment: the current season or year, or from the season start up to today.
func withKind(_ p: PayPeriod, _ kind: PeriodKind, _ s: Season, _ now: String) -> PayPeriod {
    var q = p
    q.kind = kind
    if kind == .custom { q.from = seasonOf(s, now).from; q.to = now } else { q.year = kind == .season ? seasonOf(s, now).year : Int(now.prefix(4))! }
    return q
}

struct Resolved: Equatable { let from: String; let to: String; let label: String; let range: String }

/// The days to ask for, and the title («Saison 2026/27», «Jahr 2026», or the two dates).
func resolve(_ p: PayPeriod, _ s: Season) -> Resolved {
    switch p.kind {
    case .season: let x = seasonStarting(s, p.year); return Resolved(from: x.from, to: x.to, label: "Saison \(x.label)", range: "\(formatShort(x.from)) – \(formatShort(x.to))")
    case .year: return Resolved(from: iso(p.year, 1, 1), to: iso(p.year, 12, 31), label: "Jahr \(p.year)", range: "1. Jan. \(p.year) – 31. Dez. \(p.year)")
    case .custom: return Resolved(from: p.from, to: p.to, label: "\(formatShort(p.from)) – \(formatShort(p.to))", range: "")
    }
}

/// From not after to, and not more than MAX_DAYS apart.
func validRange(_ from: String, _ to: String) -> Bool { from <= to && daysBetween(from, to) < MAX_DAYS }

/// The current and the four seasons before it, newest first.
func seasonOptions(_ s: Season, _ now: String) -> [(String, String)] { (0...4).map { seasonStarting(s, seasonOf(s, now).year - $0) }.map { ("\($0.year)", $0.label) } }
func yearOptions(_ now: String) -> [(String, String)] { (0...4).map { "\(Int(now.prefix(4))! - $0)" }.map { ($0, $0) } }

/// «Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.»
func seasonLine(_ s: Season, _ now: String) -> String {
    let x = seasonOf(s, now)
    return "Endet am Tag davor: \(formatShort(x.to).dropLast(5)). Aktuelle Saison \(x.label) · \(formatShort(x.from)) – \(formatShort(x.to))."
}

/// CHF with the Swiss apostrophe: 3'000.00 (the CSV from the API has plain numbers).
func chf(_ n: Double) -> String { String(format: "%.2f", n).replacingOccurrences(of: "\\B(?=(\\d{3})+\\.)", with: "'", options: .regularExpression) }

/// «18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00»; terms with a count of 0 are left out.
func formula(_ leiter: Int, _ hilfsleiter: Int, _ fahrten: Int, _ rl: Double, _ rh: Double, _ rf: Double, _ total: Double) -> String {
    let terms = [
        leiter > 0 ? "\(leiter) × \(chf(rl))" : nil,
        hilfsleiter > 0 ? "\(hilfsleiter) × \(chf(rh))" : nil,
        fahrten > 0 ? "\(fahrten) \(fahrten == 1 ? "Fahrt" : "Fahrten") × \(chf(rf))" : nil,
    ].compactMap { $0 }
    return "\(terms.isEmpty ? "Keine Einsätze" : terms.joined(separator: " + ")) = CHF \(chf(total))"
}

private func plus(_ hhmm: String, _ add: Int) -> String {
    let t = Int(hhmm.prefix(2))! * 60 + Int(hhmm.dropFirst(3))! + add
    return String(format: "%02d:%02d", t / 60 % 24, t % 60)
}

/// «18:00–20:00» for a training, «180 Min.» for a day with a duration, else «ohne Dauer» (Lagertag: «ganzer Tag»).
func einsatzWhen(_ kind: String, _ time: String?, _ durationMin: Int?) -> String {
    if kind == "Training" { return time == nil ? "ohne Zeit" : durationMin != nil ? "\(time!)–\(plus(time!, durationMin!))" : time! }
    return durationMin.map { "\($0) Min." } ?? (kind == "Lagertag" ? "ganzer Tag" : "ohne Dauer")
}
func einsatzWhen(_ e: Einsatz) -> String { einsatzWhen(e.kind.rawValue, e.time, e.durationMin) }
func functionLabel(_ f: Einsatz.functionPayload) -> String { f == .leiter ? "Leitung" : "Hilfsleitung" }
func groupNames(_ e: Einsatz) -> String { e.groups.map(\.name).joined(separator: ", ") }

/// Newest first, grouped by month: «November 2026» to rows.
func byMonth(_ rows: [Einsatz]) -> [(String, [Einsatz])] {
    let sorted = rows.sorted { a, b in a.date != b.date ? a.date > b.date : (a.time ?? "") > (b.time ?? "") }
    var out: [(String, [Einsatz])] = []
    for e in sorted {
        let key = "\(MONTH_NAMES[Int(e.date.dropFirst(5).prefix(2))! - 1]) \(e.date.prefix(4))"
        if let i = out.firstIndex(where: { $0.0 == key }) { out[i].1.append(e) } else { out.append((key, [e])) }
    }
    return out
}

/// «Sa, 21. Nov. 2026»
func einsatzDay(_ date: String) -> String { "\(formatDay(date)) \(date.prefix(4))" }

/// The rate fields hold text: a number with at most two decimals, 0 to 100000; nil when it is not one.
func parseRate(_ s: String) -> Double? {
    let t = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
    guard t.wholeMatch(of: /\d{1,6}(\.\d{1,2})?/) != nil, let d = Double(t), d <= 100000 else { return nil }
    return d
}
