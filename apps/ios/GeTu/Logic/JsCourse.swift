import Foundation

// Texts and checks for Admin › J+S (season, courses, people in a course, NDS export); same cases as apps/web/src/jsCourse.test.ts
// (port of apps/android/.../logic/JsCourse.kt).
struct SeasonRange: Equatable { let start: String; let end: String; let label: String }

private let SHORT_MONTHS = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."]
private func dayMonth(_ iso: String) -> String {
    let p = iso.split(separator: "-").map { Int($0)! }
    return "\(p[2]). \(SHORT_MONTHS[p[1] - 1])"
}

/// "1. Aug. 2026"
func formatLong(_ iso: String) -> String { "\(dayMonth(iso)) \(iso.prefix(4))" }

/// First and last day of the season that contains `on`, and its label: "2026/27", or "2026" when it is a calendar year.
func seasonRange(_ startMonth: Int, _ startDay: Int, _ on: String) -> SeasonRange {
    let y = Int(on.prefix(4))!
    func first(_ year: Int) -> String { String(format: "%04d-%02d-%02d", year, startMonth, startDay) }
    let startYear = on >= first(y) ? y : y - 1
    let end = addDays(first(startYear + 1), -1)
    let endYear = Int(end.prefix(4))!
    return SeasonRange(start: first(startYear), end: end, label: endYear == startYear ? "\(startYear)" : "\(startYear)/\(String(format: "%02d", endYear % 100))")
}

/// The line under the season card.
func seasonText(_ startMonth: Int, _ startDay: Int, _ on: String) -> String {
    let r = seasonRange(startMonth, startDay, on)
    return "Endet am Tag davor: \(dayMonth(r.end)). Aktuelle Saison \(r.label) · \(formatLong(r.start)) – \(formatLong(r.end))."
}

/// The new course form starts with the current season: from to to.
func newCourseDefaults(_ startMonth: Int, _ startDay: Int, _ on: String) -> (String, String) {
    let r = seasonRange(startMonth, startDay, on)
    return (r.start, r.end)
}

private func plural(_ n: Int, _ one: String, _ many: String) -> String { "\(n) \(n == 1 ? one : many)" }

/// «34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen»
func countsLine(_ days: Int, _ groups: Int, _ gymnasts: Int, _ leaders: Int) -> String {
    [plural(days, "Tag", "Tage"), plural(groups, "Gruppe", "Gruppen"), plural(gymnasts, "Turner:in", "Turner:innen"), plural(leaders, "Leitung", "Leitungen")].joined(separator: " · ")
}

/// The kinds of the preview that occurred, as count to label.
func kindTiles(_ trainings: Int, _ competitions: Int, _ trainingDays: Int, _ camps: Int) -> [(Int, String)] {
    [(trainings, "Trainings"), (competitions, "Wettkämpfe"), (trainingDays, "Trainingstage"), (camps, camps == 1 ? "Lagertag" : "Lagertage")].filter { $0.0 > 0 }
}

/// "Mi, 18. Nov. 2026", "Di, 3. Nov. und Fr, 6. Nov. 2026": the year once at the end, or on every date when they differ.
func dateList(_ dates: [String]) -> String {
    let years = Set(dates.map { String($0.prefix(4)) })
    let list = years.count == 1 ? dates.map(formatDay) : dates.map { "\(formatDay($0)) \($0.prefix(4))" }
    let text = list.count > 1 ? "\(list.dropLast().joined(separator: ", ")) und \(list.last!)" : (list.first ?? "")
    return years.count == 1 ? "\(text) \(years.first!)" : text
}

/// One warning of the export preview; `kind` is `no_number`, `no_leader` or `not_recorded`.
func jsWarningText(_ kind: String, _ dates: [String], _ groupName: String?, _ names: [String]) -> String {
    switch kind {
    case "no_number": "\(names.joined(separator: ", ")): keine J+S-Nummer, werden weggelassen."
    case "no_leader": "\(dateList(dates)) · \(groupName ?? ""): keine Leitung erfasst."
    default: "\(dateList(dates)) · \(groupName ?? ""): Training laut Plan, keine Anwesenheit erfasst."
    }
}

/// The date a warning opens in the attendance, nil for a missing number (fixed in the people list above).
func warningDate(_ kind: String, _ dates: [String]) -> String? { kind == "no_number" ? nil : dates.first }

func courseStatus(_ missing: Int) -> String { missing > 0 ? "\(missing) fehlen" : "Vollständig" }

/// «41 Personen · 5 Nummern fehlen»
func peopleHead(_ people: Int, _ missing: Int) -> String {
    "\(plural(people, "Person", "Personen")) · " + (missing == 0 ? "alle Nummern vorhanden" : missing == 1 ? "1 Nummer fehlt" : "\(missing) Nummern fehlen")
}

/// `gymnast`, `leiter` or `hilfsleiter` as the course table says it.
func roleInCourse(_ v: String) -> String { v == "leiter" ? "Leitung" : v == "hilfsleiter" ? "Hilfsleitung" : "Turner:in" }

/// "" when the text can be saved as a J+S number (empty clears it).
func numberError(_ v: String) -> String {
    v.trimmingCharacters(in: .whitespaces).isEmpty || v.trimmingCharacters(in: .whitespaces).wholeMatch(of: /\d{4,10}/) != nil ? "" : "4 bis 10 Ziffern."
}

/// Default period of an export: the course start to its end, or today when the course is still running.
func exportBounds(_ courseFrom: String, _ courseTo: String, _ today: String) -> (String, String) { (courseFrom, courseTo < today ? courseTo : today) }

/// "" when the period can be exported (inside the course, not in the future, at most 365 days).
func exportRangeError(_ courseFrom: String, _ courseTo: String, _ from: String, _ to: String, _ today: String) -> String {
    if from.isEmpty || to.isEmpty { return "Wähle Start- und Enddatum." }
    if from > to { return "Das Startdatum liegt nach dem Enddatum." }
    if from < courseFrom || to > courseTo { return "Der Zeitraum liegt ausserhalb des Kurses." }
    if to > today { return "Das Enddatum liegt in der Zukunft." }
    if addDays(from, 365) < to { return "Der Zeitraum ist länger als ein Jahr." }
    return ""
}

/// The course's people, optionally only those without a number (rows just filled stay while `keep` holds their id).
func shownPeople<T>(_ people: [T], _ onlyGaps: Bool, _ keep: Set<String>, _ id: (T) -> String, _ number: (T) -> String?) -> [T] {
    onlyGaps ? people.filter { (number($0) ?? "").isEmpty || keep.contains(id($0)) } : people
}
