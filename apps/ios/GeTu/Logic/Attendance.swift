import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Attendance.kt (itself a port of apps/web/src/attendance.ts).
typealias AttendanceKind = Components.Schemas.AttendanceKind
typealias AttendanceDay = Components.Schemas.AttendanceDay
typealias AttGroup = Components.Schemas.AttendanceDay.groupsPayloadPayload
typealias AttLog = Components.Schemas.AttendanceDay.logPayloadPayload
typealias CalDay = Components.Schemas.AttendanceCalendar.daysPayloadPayload

struct GroupDiff: Equatable {
    var groupId: String
    var sessionId: String? = nil
    var added: [String]
    var removed: [String]
    var leaders: [String]? = nil
    var empty = false
    var skipped = false
}

/// The day's Tätigkeit (its kind, such as Training or Wettkampf), with the line each option carries in the list.
let ATTENDANCE_KINDS: [(AttendanceKind, String)] = [
    (V.Training, "Dauer je Gruppe aus dem Trainingsplan"),
    (V.Wettkampf, "Dauer wählen (optional), Fahrten erfassen"),
    (V.Trainingstag, "240 oder 300 Minuten"),
    (V.Lagertag, "Ganzer Tag, ohne Dauer"),
]
let TRAININGSTAG_MIN = [240, 300]
let WETTKAMPF_MIN = [60, 75, 90, 120, 150, 180, 210, 240, 270, 300] // Wettkampf durations in minutes, from the BASPO (Bundesamt für Sport) list.

/// The duration a kind may carry: kept when allowed; Trainingstag needs one (240 by default), Training and Lagertag have none.
func durationFor(_ kind: AttendanceKind, _ current: Int?) -> Int? {
    switch kind {
    case V.Trainingstag: current.flatMap { TRAININGSTAG_MIN.contains($0) ? $0 : nil } ?? 240
    case V.Wettkampf: current.flatMap { WETTKAMPF_MIN.contains($0) ? $0 : nil }
    default: nil
    }
}

/// «240 Min. · 4 Std.», «90 Min. · 1,5 Std.»
func durationLabel(_ m: Int) -> String {
    var h = String(Double(m) / 60)
    if h.hasSuffix(".0") { h.removeLast(2) }
    return "\(m) Min. · \(h.replacingOccurrences(of: ".", with: ",")) Std."
}

/// Key of a card: its group, and its session unless it holds the group's rows of the day. Mirrors `entryKey` in apps/web/src/attendance.ts.
func entryKey(_ groupId: String, _ sessionId: String?) -> String { sessionId.map { "\(groupId):\($0)" } ?? groupId }
func entryKey(_ g: AttGroup) -> String { entryKey(g.group.id, g.sessionId) }
extension AttGroup { var entryKey: String { GeTu.entryKey(group.id, sessionId) } } // a key path for `ForEach`
/// Key of a person on a card, so the same person on two cards of one group is marked per card.
func presentKey(_ g: AttGroup, _ id: String) -> String { "\(entryKey(g))|\(id)" }
extension GroupDiff { var key: String { entryKey(groupId, sessionId) } }

private func sameIds(_ a: [String], _ b: [String]) -> Bool { a.count == b.count && a.allSatisfy(b.contains) }

/// Per card (a group session, or a group's rows of the day): the members toggled against what the server returned, and the Leitung (`leaders`: the ids now shown, per group id). Cards without a change are left out; a `readOnly` card is never sent.
/// Members marked `moved` cannot be changed. A group's Leitung is sent only once it is in `leaders` (edited, or confirmed as the plan's list); the plan's pre-fill is never sent on its own.
func attendanceDiff(_ loaded: [AttGroup], _ present: Set<String>, _ empties: Set<String> = [], _ leaders: [String: [String]] = [:], _ skips: Set<String> = []) -> [GroupDiff] {
    loaded.compactMap { g in
        if g.readOnly == true { return nil }
        let key = entryKey(g)
        let ms = g.members.filter { $0.moved != true }
        let added = ms.filter { !$0.present && present.contains(presentKey(g, $0.id)) }.map(\.id)
        let removed = ms.filter { $0.present && !present.contains(presentKey(g, $0.id)) }.map(\.id)
        // The «Kein Training / niemand da» mark counts only while nobody of the card is marked present, and not when it is already saved.
        let empty = empties.contains(key) && !g.empty && !g.members.contains { present.contains(presentKey(g, $0.id)) }
        let skipped = skips.contains(key) && g.skipped != true && !g.members.contains { present.contains(presentKey(g, $0.id)) }
        let now = leaders[key] ?? g.leaders.map(\.id)
        let edited = !sameIds(now, g.leaders.map(\.id))
        let send = leaders[key] != nil && (edited || g.leadersPrefilled)
        if added.isEmpty && removed.isEmpty && !empty && !skipped && !send { return nil }
        return GroupDiff(groupId: g.group.id, sessionId: g.sessionId, added: added, removed: removed, leaders: send ? now : nil, empty: empty, skipped: skipped)
    }
}

func changeCount(_ d: [GroupDiff]) -> Int { d.reduce(0) { $0 + $1.added.count + $1.removed.count + ($1.empty ? 1 : 0) + ($1.skipped ? 1 : 0) + ($1.leaders != nil ? 1 : 0) } }

func presentIds(_ groups: [AttGroup]) -> Set<String> { Set(groups.flatMap { g in g.members.filter(\.present).map { presentKey(g, $0.id) } }) }

/// The line under «Leitung» of a group, from what the server returned. Only «Leitung offen» is a problem; the plan's Leitung is a neutral pre-fill.
func leaderStatus(_ g: AttGroup) -> String {
    if g.openSlots > 0 { return g.openSlots == 1 ? "Leitung offen" : "\(g.openSlots) Leitungen offen" }
    if !g.leadersPrefilled && !g.leaders.isEmpty { return "Gespeichert" }
    return g.leadersPrefilled ? "Aus Plan" : ""
}

struct FahrtRow: Equatable { var id: String; var name: String; var groups: String }

/// Everybody who leads a group today, once, with the groups: the rows of the Fahrten card (sorted by name).
func fahrtRows(_ groups: [AttGroup], _ leaders: [String: [String]], _ names: [String: String]) -> [FahrtRow] {
    var order: [String] = [], by: [String: [String]] = [:]
    for g in groups { for id in leaders[entryKey(g)] ?? g.leaders.map(\.id) { if by[id] == nil { order.append(id) }; by[id, default: []].append(g.group.name) } }
    let de = Locale(identifier: "de")
    return order.map { FahrtRow(id: $0, name: names[$0] ?? "", groups: by[$0]!.joined(separator: ", ")) }
        .sorted { $0.name.compare($1.name, locale: de) == .orderedAscending }
}

/// A planned group nobody has recorded yet (and not edited here): the card is highlighted. Days without a plan highlight nothing.
func needsRecording(_ g: AttGroup, _ changed: Bool) -> Bool { g.startTime != nil && g.recordedBy == nil && !changed }

enum DayState { case none, planned, open, tracked }

/// Calendar cell of a date: nothing, still to come, a training with a group not recorded yet, or everything recorded.
func dayState(_ d: CalDay?, _ date: String, _ today: String) -> DayState {
    guard let d else { return .none }
    if date > today { return .planned }
    return d.open > 0 ? .open : .tracked
}

/// The calendar day as «Nur meine Gruppen» sees it: `open` is `openMine`, `planned` is `plannedMine` (an older server without them: all); none of my groups: no day.
func dayFor(_ d: CalDay?, _ mine: Bool) -> CalDay? {
    guard mine, var d else { return d }
    if d.plannedMine == 0 { return nil }
    d.open = d.openMine ?? d.open; d.planned = d.plannedMine ?? d.planned
    return d
}

/// «7 offen»: groups still open that day.
func openLabel(_ d: CalDay?) -> String { d.flatMap { $0.open > 0 ? "\($0.open) offen" : nil } ?? "" }

/// The day the page opens on: today when it has a training, else the latest day up to today with a group still open, else today.
func defaultDate(_ days: [CalDay], _ today: String) -> String {
    if days.contains(where: { $0.date == today && $0.planned > 0 }) { return today }
    return days.filter { $0.date < today && $0.open > 0 }.map(\.date).max() ?? today
}

/// The training day (up to `max`) closest to `date`, for the jump link on a day without training; a tie goes to the earlier day.
func nearestTraining(_ days: [CalDay], _ date: String, _ max: String) -> String? {
    days.filter { $0.date != date && $0.date <= max && $0.planned > 0 }
        .sorted { (abs(daysBetween(date, $0.date)), $0.date) < (abs(daysBetween(date, $1.date)), $1.date) }
        .first?.date
}

/// The days of a month 'YYYY-MM' as ISO dates, with `nil` for the blanks before the 1st (weeks start on Monday).
func monthGrid(_ month: String) -> [String?] {
    let first = month + "-01"
    let blanks = daysBetween(mondayOf(first), first), length = daysBetween(first, addMonths(month, 1) + "-01")
    return Array(repeating: nil, count: blanks) + (1...length).map { String(format: "%@-%02d", month, $0) }
}

func addMonths(_ month: String, _ n: Int) -> String {
    let p = month.split(separator: "-").map { Int($0)! }
    let t = p[0] * 12 + p[1] - 1 + n
    return String(format: "%04d-%02d", t / 12, t % 12 + 1)
}

private let ATT_MONTH_NAMES = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
func monthLabel(_ month: String) -> String { "\(ATT_MONTH_NAMES[Int(month.dropFirst(5))! - 1]) \(month.prefix(4))" }

/// Something unsaved: any group change, the day's Tätigkeit or the Fahrten.
func hasEdits(_ diff: [GroupDiff], _ dayChanged: Bool, _ driversChanged: Bool) -> Bool { dayChanged || driversChanged || !diff.isEmpty }

/// What the unsaved-changes dialog will write: «Ti 4: 1 anwesend · Leitung bei 1 Gruppe». One group is named; several are summed.
func saveSummary(_ groups: [AttGroup], _ diff: [GroupDiff], _ dayChanged: Bool, _ driversChanged: Bool) -> String {
    let lead = diff.filter { $0.leaders != nil }.count
    let added = diff.reduce(0) { $0 + $1.added.count }, removed = diff.reduce(0) { $0 + $1.removed.count }
    let empty = diff.filter(\.empty).count, skipped = diff.filter(\.skipped).count
    let parts = [
        added > 0 ? "\(added) anwesend" : nil, removed > 0 ? "\(removed) abwesend" : nil, empty > 0 ? "Kein Training" : nil, skipped > 0 ? "Nicht erfasst" : nil,
        lead > 0 ? "Leitung bei \(lead) \(lead == 1 ? "Gruppe" : "Gruppen")" : nil,
        dayChanged ? "Tätigkeit" : nil, driversChanged ? "Fahrten" : nil,
    ].compactMap { $0 }
    let who = diff.count == 1 ? groups.first { entryKey($0) == diff[0].key }!.group.name + ": " : ""
    return parts.isEmpty ? "Keine Änderungen" : who + parts.joined(separator: " · ")
}

enum GroupTone { case changed, done, empty, need, none }

/// One group's status line: `text` is empty when `action` (the «Kein Training / niemand da» link) shows instead, never both.
struct GroupStatus: Equatable { var tone: GroupTone; var text: String; var action: Bool }

/// With names: «✓ Erfasst: N von M da» (or the unsaved count). Nobody there: the saved «Kein Training / niemand da», or «Nicht erfasst», or the actions that mark them.
/// The server never keeps a group recorded with nobody and not marked empty (it returns to not recorded), so the action always covers that case.
func groupStatus(_ recorded: Bool, _ empty: Bool, _ there: Int, _ total: Int, _ changed: Bool, _ need: Bool, _ skipped: Bool = false) -> GroupStatus {
    if there > 0 && changed { return GroupStatus(tone: .changed, text: "\(there) von \(total) da · noch nicht gespeichert", action: false) }
    if there > 0 && recorded { return GroupStatus(tone: .done, text: "✓ Erfasst: \(there) von \(total) da", action: false) }
    if there > 0 { return GroupStatus(tone: .none, text: "\(there) von \(total) da", action: false) }
    if recorded && skipped && !empty { return GroupStatus(tone: .empty, text: "Nicht erfasst: Training fand statt", action: false) }
    if recorded && empty { return GroupStatus(tone: .empty, text: "Kein Training / niemand da", action: false) }
    return GroupStatus(tone: need ? .need : .none, text: "", action: true)
}

/// «vor 6 Std.» from the age in milliseconds.
func relTime(_ ms: Int) -> String {
    let m = ms / 60_000
    if m < 1 { return "gerade eben" }
    if m < 60 { return "vor \(m) Min." }
    return m < 1440 ? "vor \(m / 60) Std." : "vor \(m / 1440) Tg."
}

/// A log entry in plain language, built from the structured fields; `text` is shown only when they are missing.
func logSentence(_ e: AttLog) -> String {
    guard let kind = e.entryKind else { return e.text }
    if kind == V.drivers {
        guard let d = e.drivers else { return e.text }
        return d.isEmpty ? "Fahrt: keine Fahrt erfasst" : "Fahrt: \(d.joined(separator: ", "))"
    }
    guard let group = e.group?.name else { return e.text }
    let who = e.by.name
    var out: [String] = []
    if let a = e.added, !a.isEmpty { out.append("\(who) hat \(a.joined(separator: ", ")) (\(group)) als anwesend markiert") }
    if let r = e.removed, !r.isEmpty { out.append("\(who) hat \(r.joined(separator: ", ")) (\(group)) als abwesend markiert") }
    if e.empty == true { out.append("\(who) hat \(group) als «Kein Training» erfasst") }
    if e.skipped == true { out.append("\(who) hat \(group) als «Nicht erfasst» markiert") }
    if let l = e.leaders { out.append(l.isEmpty ? "\(who) hat die Leitung von \(group) entfernt" : "\(who) hat die Leitung von \(group) auf \(l.joined(separator: ", ")) gesetzt") }
    return out.isEmpty ? e.text : out.joined(separator: "; ")
}
