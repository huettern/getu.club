import Foundation

// Port of apps/android/.../logic/Dates.kt. Dates are plain YYYY-MM-DD strings in Europe/Zurich.
private let utc: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }()
private let isoCal: Calendar = { var c = Calendar(identifier: .iso8601); c.timeZone = TimeZone(identifier: "UTC")!; return c }()
private let DAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"]
private let MONTHS = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."]

private func iso(_ d: Date) -> String {
    let c = utc.dateComponents([.year, .month, .day], from: d)
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
}

private func parse(_ s: String) -> Date {
    let p = s.split(separator: "-").map { Int($0)! }
    return utc.date(from: DateComponents(year: p[0], month: p[1], day: p[2]))!
}

/// Snapshot tests pin the clock here so the screens do not drift with the date.
nonisolated(unsafe) var fixedNow: Date?
func currentDate() -> Date { fixedNow ?? Date() }

func today(now: Date = currentDate()) -> String {
    var z = Calendar(identifier: .gregorian); z.timeZone = TimeZone(identifier: "Europe/Zurich")!
    let c = z.dateComponents([.year, .month, .day], from: now)
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
}

/// The date as a Foundation `Date` (UTC midnight) and back, for the native date picker.
func dateOf(_ s: String) -> Date { parse(s) }
func isoOf(_ d: Date) -> String { iso(d) }

func daysBetween(_ a: String, _ b: String) -> Int { utc.dateComponents([.day], from: parse(a), to: parse(b)).day! }

func addDays(_ s: String, _ n: Int) -> String { iso(utc.date(byAdding: .day, value: n, to: parse(s))!) }

/// 2026-12-27 -> 27.12.2026
func formatDate(_ s: String) -> String { s.split(separator: "-").reversed().joined(separator: ".") }

func lockMinutes(_ retryAfterSeconds: Int) -> Int { max(1, Int((Double(retryAfterSeconds) / 60).rounded(.up))) }

/// Default end of the plan generation: the next 31 July on or after `now`, capped to 365 days after `from` and never before `from`.
func seasonEnd(_ now: String, _ from: String) -> String {
    let n = parse(now), y = utc.component(.year, from: n)
    var end = parse("\(y)-07-31")
    if n > end { end = parse("\(y + 1)-07-31") }
    let f = parse(from)
    return iso(max(f, min(end, utc.date(byAdding: .day, value: 365, to: f)!)))
}

func mondayOf(_ s: String) -> String {
    let d = parse(s)
    return iso(utc.date(byAdding: .day, value: -((utc.component(.weekday, from: d) + 5) % 7), to: d)!) // weekday 1 = Sunday
}

/// "Fr, 13. Nov."
func formatDay(_ s: String) -> String {
    let d = parse(s), c = utc.dateComponents([.weekday, .day, .month], from: d)
    return "\(DAYS[c.weekday! - 1]), \(c.day!). \(MONTHS[c.month! - 1])"
}

/// The first `count` dates of the plan with at least one planned session.
func trainingDates(_ days: [Components.Schemas.Day], _ count: Int) -> [String] {
    Array(days.filter { d in d.sessions.contains { $0.value1.status == .planned } }.map(\.date).prefix(count))
}

/// Groups in order of first appearance, like Kotlin's `groupBy`.
func groupByDate<T>(_ items: [T], _ date: (T) -> String) -> [(String, [T])] {
    var out: [(String, [T])] = []
    for x in items {
        let d = date(x)
        if let i = out.firstIndex(where: { $0.0 == d }) { out[i].1.append(x) } else { out.append((d, [x])) }
    }
    return out
}

func isoWeek(_ s: String) -> Int { isoCal.component(.weekOfYear, from: parse(s)) }

/// "9.–15. Nov. 2026" for the week starting on `monday`.
func formatWeek(_ monday: String) -> String {
    let a = utc.dateComponents([.year, .month, .day], from: parse(monday)), b = utc.dateComponents([.year, .month, .day], from: parse(addDays(monday, 6)))
    let (ma, mb) = (MONTHS[a.month! - 1], MONTHS[b.month! - 1])
    if a.year != b.year { return "\(a.day!). \(ma) \(a.year!)–\(b.day!). \(mb) \(b.year!)" }
    if ma == mb { return "\(a.day!).–\(b.day!). \(mb) \(b.year!)" }
    return "\(a.day!). \(ma)–\(b.day!). \(mb) \(b.year!)"
}

func weekdayShort(_ n: Int) -> String { DAYS[n % 7] } // 1 = Monday ... 7 = Sunday

/// The local date-time in Europe/Zurich as "YYYY-MM-DDTHH:mm:ss" (compares as text, like Kotlin's LocalDateTime).
func nowLocal(_ now: Date = currentDate()) -> String {
    var z = Calendar(identifier: .gregorian); z.timeZone = TimeZone(identifier: "Europe/Zurich")!
    let c = z.dateComponents([.year, .month, .day, .hour, .minute, .second], from: now)
    return String(format: "%04d-%02d-%02dT%02d:%02d:%02d", c.year!, c.month!, c.day!, c.hour!, c.minute!, c.second!)
}

/// "HH:mm" in Europe/Zurich.
func nowTime(_ now: Date = currentDate()) -> String { String(nowLocal(now).dropFirst(11).prefix(5)) }

/// Last moment to give a slot back: 48 h before the session starts, as "Mi, 11. Nov., 18:00".
func releaseDeadline(_ date: String, _ start: String) -> String { "\(formatDay(addDays(date, -2))), \(start)" }

/// shortcut: DST is ignored (48 h = 2 calendar days), the API stays the authority; upgrade if a session ever starts within a DST night.
func canRelease(_ date: String, _ start: String, now: String = nowLocal()) -> Bool { "\(addDays(date, -2))T\(start):00" > now }

struct Folded: Equatable { var open: [String]; var next: [String]; var later: [String] }

/// Leiterplanung folding: days 1-7 from `now` open, days 8-14 under "Nächste Woche", the rest later.
func foldDates(_ dates: [String], _ now: String) -> Folded {
    let (a, b) = (addDays(now, 7), addDays(now, 14))
    return Folded(open: dates.filter { $0 < a }, next: dates.filter { $0 >= a && $0 < b }, later: dates.filter { $0 >= b })
}
