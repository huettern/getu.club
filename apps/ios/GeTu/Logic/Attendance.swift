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

typealias AttMember = Components.Schemas.AttendanceDay.groupsPayloadPayload.membersPayloadPayload

/// The word under a member's name for a planned absence (docs/adr/0029-planning-absences.md); nil for none or an unknown kind.
func absenceWord(_ kind: String?) -> String? { kind == V.A ? "abgemeldet" : kind == V.E ? "eventuell" : nil }

/// Whom «Alle» marks: the members of the group except those announced as absent.
func allTargets(_ members: [AttMember]) -> [AttMember] { members.filter { $0.moved != true && $0.absence != V.A } }

/// True when the button reads «Keine»: all of `allTargets` are there, or, with everybody announced absent, somebody is (same rule as `allButton` in apps/web/src/attendance.ts).
func allMarked(_ members: [AttMember], _ present: (String) -> Bool) -> Bool {
    let targets = allTargets(members)
    return targets.isEmpty ? members.contains { $0.moved != true && present($0.id) } : targets.allSatisfy { present($0.id) }
}

/// «1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.», only the parts that apply; empty without planned absences.
func absenceLine(_ members: [AttMember]) -> String {
    let here = members.filter { $0.moved != true }
    let out = here.filter { $0.absence == V.A }.count, maybe = here.filter { $0.absence == V.E }.count
    let counts = [out > 0 ? "\(out) abgemeldet" : nil, maybe > 0 ? "\(maybe) eventuell" : nil].compactMap { $0 }
    if counts.isEmpty { return "" }
    return counts.joined(separator: ", ") + "." + (out > 0 ? " «Alle» lässt Abgemeldete aus." : "")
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

/// The presence marks of a day loaded again (`fresh`), with what was toggled here (`local` against `loaded`) applied on top.
func reapply(_ fresh: Set<String>, _ loaded: Set<String>, _ local: Set<String>) -> Set<String> { fresh.union(local.subtracting(loaded)).subtracting(loaded.subtracting(local)) }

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

/// A log entry in plain language (table in docs/adr/0012-server-written-text.md); `name` resolves a person id. Mirrors `logSentence` in apps/web/src/attendance.ts.
func logSentence(_ e: AttLog, _ name: (String) -> String) -> String {
    func names(_ ids: [String]) -> String { ids.map(name).sorted(by: byName).joined(separator: ", ") }
    if e.entryKind == V.drivers {
        let d = e.driverIds ?? []
        return d.isEmpty ? "Fahrt: keine Fahrt erfasst" : "Fahrt: \(names(d))"
    }
    let who = e.actingPersonId.map { "\(name(e.by.id)) als \(name($0))" } ?? name(e.by.id)
    let group = e.group?.name ?? "gelöschte Gruppe"
    var out: [String] = []
    if let n = e.present, n > 0 { out.append("\(who) hat \(group) erfasst: \(n) anwesend") }
    if e.present == 0 && e.empty != true && e.skipped != true { out.append("\(who) hat die Erfassung von \(group) aufgehoben") }
    if e.empty == true { out.append("\(who) hat \(group) als «Kein Training» erfasst") }
    if e.skipped == true { out.append("\(who) hat \(group) als «Nicht erfasst» markiert") }
    if let l = e.leaderIds { out.append(l.isEmpty ? "\(who) hat die Leitung von \(group) entfernt" : "\(who) hat die Leitung von \(group) auf \(names(l)) gesetzt") }
    return out.isEmpty ? "\(who) hat \(group) gespeichert" : out.joined(separator: "; ")
}

// MARK: Sealed lists (ADR 0020 pull request 10, crypto spec §5)

/// Whether adding someone to `g` moves them out of `h` (ADR 0015 decision 1): a card without times overlaps every card with times, two cards without times do not overlap each other, and timed cards overlap when their times do (touching is no overlap).
private func movesOut(_ g: AttGroup, of h: AttGroup) -> Bool {
    guard let gs = g.startTime, let ge = g.endTime else { return h.startTime != nil && h.endTime != nil }
    guard let hs = h.startTime, let he = h.endTime else { return true }
    return hs < ge && gs < he
}

/// For every entry whose present list this save changes: the list after it and who left. The server applies the move rule to its plaintext rows; a client that seals the lists applies it itself.
/// A `readOnly` entry (cancelled session) takes no part. `before` is the list as loaded.
func listsAfter(_ groups: [AttGroup], _ diff: [GroupDiff], before: (AttGroup) -> Set<String>) -> [String: (ids: Set<String>, removed: Set<String>)] {
    let live = groups.filter { $0.readOnly != true }
    var after = Dictionary(live.map { ($0.entryKey, before($0)) }, uniquingKeysWith: { a, _ in a })
    for d in diff {
        guard let g = live.first(where: { $0.entryKey == d.key }) else { continue }
        after[d.key]!.subtract(d.removed); after[d.key]!.formUnion(d.added)
        for p in d.added { for h in live where h.entryKey != d.key && movesOut(g, of: h) { after[h.entryKey]!.remove(p) } }
    }
    var out: [String: (ids: Set<String>, removed: Set<String>)] = [:]
    for g in live { let b = before(g), a = after[g.entryKey]!; if a != b { out[g.entryKey] = (a, b.subtracting(a)) } }
    return out
}

/// Who is present in an entry as loaded: the opened `presentCt`, else the members marked present; nil when the envelope does not open or breaks the list rule.
@MainActor
func presentBefore(_ g: AttGroup, _ k: KeyModel?) -> Set<String>? {
    guard let ct = g.presentCt else { return Set(g.members.filter(\.present).map(\.id)) }
    return g.rowId.flatMap { k?.open(ct, .present, row: $0) }.flatMap(Fields.parseList).map(Set.init)
}

/// A sealed present list that does not open: the card shows «(nicht lesbar)» in place of the members, never nobody present.
@MainActor
func presentUnreadable(_ g: AttGroup) -> Bool { KeyModel.current != nil && g.presentCt != nil && presentBefore(g, KeyModel.current) == nil }

/// Readers show the opened `Ct`, else the plaintext: the present flags of a card with a sealed list come from the list (a card whose list does not open is read-only), a Leitung's function from its envelope; the names of `o` replace the copies (core «Sealed fields»).
/// The served members are the active home members only: whoever else the list holds is shown as moved (ADR 0020 «Before the contract release»); a person the loaded people list lacks was deleted and drops out.
@MainActor
func openedDay(_ a: AttendanceDay, _ o: Owners = Owners()) -> AttendanceDay {
    var a = a
    if let k = KeyModel.current {
        for i in a.groups.indices {
            if a.groups[i].presentCt != nil {
                let ids = presentBefore(a.groups[i], k)
                let home = Set(a.groups[i].members.map(\.id))
                for j in a.groups[i].members.indices { a.groups[i].members[j].present = ids?.contains(a.groups[i].members[j].id) ?? false }
                for id in (ids ?? []).subtracting(home).sorted() where o.listed.map({ $0[id] != nil }) ?? true {
                    a.groups[i].members.append(.init(id: id, name: o.listed?[id] ?? UNREADABLE, present: true, moved: true))
                }
                if ids == nil { a.groups[i].readOnly = true }
            }
            for j in a.groups[i].leaders.indices {
                let l = a.groups[i].leaders[j]
                a.groups[i].leaders[j].function = k.text(l.functionCt, plain: l.function, .leaderFunction, row: l.rowId ?? "")
            }
        }
    }
    for i in a.log.indices { a.log[i].by = o.ref(a.log[i].by); a.log[i].group = a.log[i].group.map(o.groupRef) }
    for i in a.groups.indices {
        if let g = o.groups[a.groups[i].group.id] { a.groups[i].group.name = g.name; a.groups[i].group.level = g.level }
        a.groups[i].group.training = o.training(a.groups[i].group.training)
        for j in a.groups[i].members.indices {
            let n = o.people[a.groups[i].members[j].id] ?? a.groups[i].members[j].name
            a.groups[i].members[j].name = n.isEmpty ? "Ohne Namen" : n
        }
        if !o.people.isEmpty { a.groups[i].members.sort { byName($0.name, $1.name) } }
        for j in a.groups[i].leaders.indices { if let n = o.people[a.groups[i].leaders[j].id] { a.groups[i].leaders[j].name = n } }
        a.groups[i].recordedBy = a.groups[i].recordedBy.map(o.ref)
    }
    return a
}

typealias GroupItem = Operations.saveAttendance.Input.Body.jsonPayload.groupsPayloadPayload

/// The body of a save. Kind, duration and drivers go out only when they differ from the day as `loaded`, so an old screen keeps what others saved.
/// Kind and duration go together: a missing `durationMin` beside a `kind` means none.
func saveRequest(_ loaded: AttendanceDay, _ kind: AttendanceKind, _ duration: Int?, _ driving: [String], _ groups: [GroupItem]) -> Operations.saveAttendance.Input.Body.jsonPayload {
    let day = kind != loaded.kind || duration != loaded.durationMin
    // Only a Wettkampf has drivers: leaving it clears the saved ones with an empty list.
    let drivers = kind == V.Wettkampf ? driving : []
    return .init(kind: day ? kind : nil, durationMin: day ? duration : nil, drivers: Set(drivers) != Set(loaded.drivers.map(\.id)) ? drivers : nil, groups: groups)
}

/// The `groups` of a save: the entries of `diff` and every other entry the move rule changes, each with its sealed list where the scope has a key; the Leitung with the sealed function of each leader the card shows, a leader added here with the function (`functions`, person id to function) of the opened people list. Where it is not known (or does not open) no `functionCt` is sent for that leader, and the server stores the plaintext function it copies from the person.
@MainActor
func sealedGroups(_ l: AttendanceDay, _ diff: [GroupDiff], _ k: KeyModel?, functions: [String: String] = [:]) throws -> [GroupItem] {
    try k?.checkWritable(2)
    let lists = k == nil ? [:] : listsAfter(l.groups, diff, before: { presentBefore($0, k) ?? [] })
    func item(_ g: AttGroup, _ d: GroupDiff?) -> GroupItem {
        let key = g.entryKey
        var it = GroupItem(groupId: g.group.id, sessionId: g.sessionId, added: d?.added ?? [], removed: d?.removed ?? lists[key]?.removed.sorted() ?? [], empty: d?.empty == true ? true : nil, skipped: d?.skipped == true ? true : nil)
        if let k, let a = lists[key], !a.ids.isEmpty || d?.empty == true || d?.skipped == true {
            let row = g.rowId ?? newId()
            if let ct = k.seal(Fields.canonicalList(Array(a.ids)), .present, row: row) { it.rowId = row; it.presentCt = ct; it.presentCount = a.ids.count; it.recordedAt = g.recordedAt }
        } else if lists[key]?.ids.isEmpty == true {
            // An entry that ends up not recorded (nobody left, not marked) has no list: `presentCount` 0 says so (ADR 0020 «Before the contract release» decision 6).
            it.rowId = g.rowId ?? newId(); it.presentCount = 0; it.recordedAt = g.recordedAt
        }
        if let ids = d?.leaders {
            it.leaders = ids
            if let k {
                it.leaderFunctions = ids.compactMap { id in
                    let x = g.leaders.first { $0.id == id }
                    let course = g.courseFunctions?.first { $0.personId == id }.map { k.text($0.functionCt, plain: $0.function, .courseFunction, row: $0.rowId) }
                    guard let fn = x?.rowId != nil ? x?.function : course ?? functions[id], fn != UNREADABLE else { return nil }
                    let row = x?.rowId ?? newId()
                    return k.seal(fn, .leaderFunction, row: row).map { .init(personId: id, rowId: row, functionCt: $0) }
                }
            }
        }
        return it
    }
    let named = Set(diff.map(\.key))
    return diff.compactMap { d in l.groups.first { $0.entryKey == d.key }.map { item($0, d) } }
        + l.groups.filter { lists[$0.entryKey] != nil && !named.contains($0.entryKey) }.map { item($0, nil) }
}
