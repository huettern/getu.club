import Foundation

// Port of the ranking functions of apps/web (ADR 0019 decision 3 and amendments); the shared cases are packets/getu/golden/contest.json. Grades are integers in hundredths.

/// `valueCt` is the envelope as stored, which a save of this place sends back as the one it expects.
struct CScore: Decodable, Equatable { var id: String? = nil; var discipline: String; var value: Int; var valueCt: String? = nil }
struct CEntry: Decodable, Equatable { var id: String? = nil; var personId: String; var category: String; var disciplines: [String]; var scores: [CScore] }
struct CContest: Decodable, Equatable {
    var id: String; var name: String? = nil; var date: String; var status: String; var disciplines: [String]; var entries: [CEntry]
    /// Grades that did not open; the screens say so instead of counting them 0 silently.
    var unreadable: Int? = nil
}

/// Category and discipline order of the packet's `contest` preset; codes it does not list follow in code order.
struct ContestPreset: Equatable { var categories: [String]; var disciplines: [String] }

private struct ManifestContest: Decodable { var disciplines: [String]; var categories: [String] }
private struct ManifestFile: Decodable { var contest: ManifestContest }

let CONTEST_PRESET: ContestPreset = {
    guard let url = Bundle.main.url(forResource: "manifest", withExtension: "json"), let data = try? Data(contentsOf: url), let m = try? JSONDecoder().decode(ManifestFile.self, from: data) else { return ContestPreset(categories: [], disciplines: []) }
    return ContestPreset(categories: m.contest.categories, disciplines: m.contest.disciplines)
}()

private func rankOf(_ code: String, _ order: [String]) -> (Int, String) { (order.firstIndex(of: code) ?? order.count, code) }
private func before(_ a: (Int, String), _ b: (Int, String)) -> Bool { a.0 != b.0 ? a.0 < b.0 : a.1 < b.1 }

struct RankRow: Decodable, Equatable { var rank: Int?; var personId: String; var total: Int; var graded: Int }
struct SeasonRow: Decodable, Equatable { var rank: Int; var personId: String; var total: Int; var contestId: String; var starts: Int }
struct ClubRow: Decodable, Equatable { var rank: Int; var personId: String; var average: Int; var category: String; var contestId: String; var starts: Int }
struct RankList<Row: Decodable & Equatable>: Decodable, Equatable { var category: String; var count: Int; var rows: [Row] }
struct ContestRanking: Decodable, Equatable { var lists: [RankList<RankRow>] }
struct SeasonRanking: Decodable, Equatable { var lists: [RankList<SeasonRow>]; var club: [ClubRow] }
struct Best: Decodable, Equatable { var total: Int; var contestId: String }
struct ValueBest: Decodable, Equatable { var value: Int; var contestId: String }
struct CatBest: Decodable, Equatable { var category: String; var count: Int; var personal: Best; var season: Best? }
struct DiscBest: Decodable, Equatable { var category: String; var discipline: String; var personal: ValueBest; var season: ValueBest? }
struct GymnastBests: Decodable, Equatable { var bests: [CatBest]; var disciplines: [DiscBest] }

extension CEntry {
    var count: Int { disciplines.count }
    /// Grades of the entry's own disciplines; a grade for another one is ignored.
    private var own: [CScore] { scores.filter { disciplines.contains($0.discipline) } }
    var graded: Int { own.count }
    var started: Bool { !own.isEmpty }
    /// A missing grade counts 0.
    var total: Int { own.reduce(0) { $0 + $1.value } }
    /// total / count, rounded half up to hundredths in integer arithmetic.
    var average: Int { (2 * total + count) / (2 * count) }
    func grade(_ d: String) -> Int? { scores.first { $0.discipline == d }?.value }
}

/// «25 von 44 Noten»: grades given and grades planned over the entries' own disciplines.
func progress(_ c: CContest) -> (done: Int, of: Int) { (c.entries.reduce(0) { $0 + $1.graded }, c.entries.reduce(0) { $0 + $1.count }) }

/// Ranks `values` descending, equal values sharing the rank (1, 1, 3); ties by `id`.
private func ranked<T>(_ items: [T], value: (T) -> Int, id: (T) -> String) -> [(rank: Int, item: T)] {
    let s = items.sorted { value($0) != value($1) ? value($0) > value($1) : id($0) < id($1) }
    return s.map { i in (1 + s.filter { value($0) > value(i) }.count, i) }
}

private func listOrder(_ a: (String, Int), _ b: (String, Int), _ p: ContestPreset) -> Bool {
    a.0 != b.0 ? before(rankOf(a.0, p.categories), rankOf(b.0, p.categories)) : a.1 < b.1
}

func rankContest(_ c: CContest, _ p: ContestPreset = CONTEST_PRESET) -> ContestRanking {
    let groups = Dictionary(grouping: c.entries) { "\($0.category)\u{0}\($0.count)" }
    let keys = groups.values.map { ($0[0].category, $0[0].count) }.sorted { listOrder($0, $1, p) }
    return ContestRanking(lists: keys.map { k in
        let all = groups["\(k.0)\u{0}\(k.1)"]!
        let started = ranked(all.filter(\.started), value: \.total, id: \.personId).map { RankRow(rank: $0.rank, personId: $0.item.personId, total: $0.item.total, graded: $0.item.graded) }
        let rest = all.filter { !$0.started }.sorted { $0.personId < $1.personId }.map { RankRow(rank: nil, personId: $0.personId, total: 0, graded: 0) }
        return RankList(category: k.0, count: k.1, rows: started + rest)
    })
}

/// A started entry of a closed contest in the season, with its contest.
private typealias Start = (c: CContest, e: CEntry)

private func starts(_ contests: [CContest], _ from: String, _ to: String) -> [Start] {
    contests.filter { $0.status == "closed" && $0.date >= from && $0.date <= to }.flatMap { c in c.entries.filter(\.started).map { (c, $0) } }
}

/// The best of `l` by `value`; equal values keep the earlier contest (date, then id).
private func best(_ l: [Start], _ value: (Start) -> Int) -> Start? {
    l.min { value($0) != value($1) ? value($0) > value($1) : ($0.c.date, $0.c.id) < ($1.c.date, $1.c.id) }
}

func rankSeason(_ contests: [CContest], from: String, to: String, _ p: ContestPreset = CONTEST_PRESET) -> SeasonRanking {
    let all = starts(contests, from, to)
    let groups = Dictionary(grouping: all) { "\($0.e.category)\u{0}\($0.e.count)" }
    let keys = groups.values.map { ($0[0].e.category, $0[0].e.count) }.sorted { listOrder($0, $1, p) }
    let lists = keys.map { k -> RankList<SeasonRow> in
        let byPerson = Dictionary(grouping: groups["\(k.0)\u{0}\(k.1)"]!, by: \.e.personId)
        let bests = byPerson.map { (pid, l) in (pid, best(l) { $0.e.total }!, l.count) }
        return RankList(category: k.0, count: k.1, rows: ranked(bests, value: { $0.1.e.total }, id: { $0.0 }).map {
            SeasonRow(rank: $0.rank, personId: $0.item.0, total: $0.item.1.e.total, contestId: $0.item.1.c.id, starts: $0.item.2)
        })
    }
    let club = ranked(Dictionary(grouping: all, by: \.e.personId).map { (pid, l) in (pid, best(l) { $0.e.average }!, l.count) }, value: { $0.1.e.average }, id: { $0.0 }).map {
        ClubRow(rank: $0.rank, personId: $0.item.0, average: $0.item.1.e.average, category: $0.item.1.e.category, contestId: $0.item.1.c.id, starts: $0.item.2)
    }
    return SeasonRanking(lists: lists, club: club)
}

func gymnastBests(_ contests: [CContest], personId: String, from: String, to: String, _ p: ContestPreset = CONTEST_PRESET) -> GymnastBests {
    let mine = starts(contests, "0000-00-00", "9999-99-99").filter { $0.e.personId == personId }
    func inSeason(_ l: [Start]) -> [Start] { l.filter { $0.c.date >= from && $0.c.date <= to } }
    let cats = Dictionary(grouping: mine) { "\($0.e.category)\u{0}\($0.e.count)" }
    let bests = cats.values.map { l in
        CatBest(category: l[0].e.category, count: l[0].e.count, personal: Best(total: best(l) { $0.e.total }!.e.total, contestId: best(l) { $0.e.total }!.c.id),
                season: best(inSeason(l)) { $0.e.total }.map { Best(total: $0.e.total, contestId: $0.c.id) })
    }.sorted { listOrder(($0.category, $0.count), ($1.category, $1.count), p) }
    let discs = Dictionary(grouping: mine.flatMap { s in s.e.scores.filter { s.e.disciplines.contains($0.discipline) }.map { (s.c, s.e, $0) } }) { "\($0.1.category)\u{0}\($0.2.discipline)" }
    let disciplines = discs.values.map { l -> DiscBest in
        func top(_ l: [(CContest, CEntry, CScore)]) -> ValueBest? {
            l.min { $0.2.value != $1.2.value ? $0.2.value > $1.2.value : ($0.0.date, $0.0.id) < ($1.0.date, $1.0.id) }.map { ValueBest(value: $0.2.value, contestId: $0.0.id) }
        }
        return DiscBest(category: l[0].1.category, discipline: l[0].2.discipline, personal: top(l)!, season: top(l.filter { $0.0.date >= from && $0.0.date <= to }))
    }.sorted { $0.category != $1.category ? before(rankOf($0.category, p.categories), rankOf($1.category, p.categories)) : before(rankOf($0.discipline, p.disciplines), rankOf($1.discipline, p.disciplines)) }
    return GymnastBests(bests: bests, disciplines: disciplines)
}

// MARK: Grades

/// A grade as typed, the web rule: one or two digits are whole points, «935» (three or four digits) is hundredths, «9.35» and «9,35» have a leading digit and up to two decimals; 0.00 to 10.00. Nil for anything else, an empty text included.
func parseGrade(_ text: String) -> Int? {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let digits = { (s: String, r: ClosedRange<Int>) in r.contains(s.count) || s.isEmpty && r.lowerBound == 0 ? s.allSatisfy { "0123456789".contains($0) } : false }
    let v: Int
    if let i = t.firstIndex(where: { $0 == "." || $0 == "," }) {
        let (w, f) = (String(t[..<i]), String(t[t.index(after: i)...]))
        guard digits(w, 1...2), digits(f, 0...2) else { return nil }
        v = Int(w)! * 100 + (Int(f.padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0)
    } else if digits(t, 1...2) {
        v = Int(t)! * 100
    } else if digits(t, 3...4) {
        v = Int(t)!
    } else { return nil }
    return v <= 1000 ? v : nil
}

/// 935 -> «9.35»
func formatGrade(_ h: Int) -> String { String(format: "%d.%02d", h / 100, h % 100) }

/// «Saison 2026/27», or «Saison 2027» for a season that starts on 1 January.
func seasonLabel(_ from: String) -> String {
    let y = Int(from.prefix(4)) ?? 0
    return from.dropFirst(5) == "01-01" ? "Saison \(y)" : String(format: "Saison %d/%02d", y, (y + 1) % 100)
}

/// The season `back` seasons before the one that holds `day`: its first and last day. A start day the month lacks in a year (29 February) falls on the month's last day.
func seasonRange(startMonth: Int, startDay: Int, day: String, back: Int = 0) -> (from: String, to: String) {
    func start(_ y: Int) -> String {
        let last = isoCalendar.range(of: .day, in: .month, for: dateOf(String(format: "%04d-%02d-01", y, startMonth)))!.count
        return String(format: "%04d-%02d-%02d", y, startMonth, min(startDay, last))
    }
    let y = Int(day.prefix(4))!
    let first = (day >= start(y) ? y : y - 1) - back
    return (start(first), addDays(start(first + 1), -1))
}

private let isoCalendar: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }()

/// «vor 8 Sekunden», «vor 2 Minuten»: how long ago the ranking was loaded.
func ageText(_ seconds: Int) -> String {
    let s = max(0, seconds)
    return s < 60 ? "vor \(s) \(s == 1 ? "Sekunde" : "Sekunden")" : "vor \(s / 60) \(s / 60 == 1 ? "Minute" : "Minuten")"
}
