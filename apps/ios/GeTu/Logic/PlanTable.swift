import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/PlanTable.kt (itself a port of apps/web/src/planTable.ts). Dates are the plan's `Day.date` as YYYY-MM-DD strings.
// Table, Row, Week and Cell of PlanTable.kt are named Plan* here: SwiftUI owns the short names.

typealias Day = Components.Schemas.Day
typealias Session = Components.Schemas.Session
typealias GroupSession = Components.Schemas.GroupSession
typealias CoachSlot = Components.Schemas.CoachSlot
typealias TrainingStatus = Components.Schemas.TrainingStatus
typealias Training = Components.Schemas.Training

/// The generated `Session` is an allOf of a base (`value1`) and groups (`value2`); these read like the flat model in `api/openapi.yaml`.
extension Session {
    var id: String { value1.id }
    var training: Components.Schemas.TrainingRef { value1.training }
    var date: String { value1.date }
    var startTime: String { value1.startTime }
    var endTime: String { value1.endTime }
    var facility: Components.Schemas.FacilityRef { value1.facility }
    var status: TrainingStatus { value1.status }
    var groups: [GroupSession] {
        get { value2.groups }
        set { value2.groups = newValue }
    }
    var planned: Bool { status == V.planned }
}

extension GroupSession {
    func holds(_ meId: String) -> Bool { slots.contains { $0.person?.id == meId } }
}

/// "Tu 1 · Rookies – K1"
func groupLabel(_ name: String, _ level: String) -> String { level.isEmpty ? name : "\(name) · \(level)" }

/// Full name of a resource code (`apparatusName` in apps/web/src/icons.tsx).
func apparatusName(_ c: String) -> String? { resourceName(c) }
let LEGEND = "Geräte: " + RESOURCE_TYPES.map { "\($0.code) \($0.name)" }.joined(separator: " · ") + ". – = kein Training, frei = Training ohne Geräteplan."

/// A calendar entry as shown: an entry limited to groups names them (docs/adr/0029-planning-absences.md).
func calendarText(_ label: String, _ noTraining: Bool, _ groups: [String]) -> String {
    if groups.isEmpty { return label }
    let names = groups.joined(separator: ", ")
    return noTraining ? "\(label): kein Training für \(names)" : "\(label) (\(names))"
}
func calendarText(_ c: Day.calendarPayloadPayload) -> String { calendarText(c.label, c.noTraining, c.groups?.map(\.name) ?? []) }

/// Range of the two-week table and its navigator: "KW 48–49 · 23. Nov.–6. Dez.".
func tableRange(_ now: String) -> String {
    let m = mondayOf(now), end = addDays(m, 13)
    return "KW \(isoWeek(m))–\(isoWeek(end)) · \(formatDay(m).dropFirst(4))–\(formatDay(end).dropFirst(4))"
}

/// `f` is "all", "mine" or a training id.
func filterDays(_ days: [Day], _ f: String, _ meId: String) -> [Day] {
    if f == "all" { return days }
    return days.map { d in
        var d = d
        d.sessions = d.sessions.flatMap { s -> [Session] in
            if f != "mine" { return s.training.id == f ? [s] : [] }
            let g = s.groups.filter { $0.holds(meId) }
            if g.isEmpty { return [] }
            var s = s; s.groups = g
            return [s]
        }
        return d
    }
}

/// shortcut: digit runs compare as numbers, the rest case-insensitively (as `localeCompare` in apps/web/src/planTable.ts); upgrade when names with umlauts must sort by locale rules.
func naturalCompare(_ a: String, _ b: String) -> Int {
    func digit(_ c: Character) -> Bool { c.isASCII && c.isNumber }
    func runs(_ s: String) -> [String] { // Split into digit runs and the rest: "Tu 12" gives "Tu " and "12".
        var out: [String] = []
        for ch in s {
            if let l = out.last, digit(l.first!) == digit(ch) { out[out.count - 1].append(ch) } else { out.append(String(ch)) }
        }
        return out
    }
    let x = runs(a), y = runs(b)
    for i in 0..<min(x.count, y.count) {
        let c: Int
        if digit(x[i].first!) && digit(y[i].first!) {
            let (p, q) = (String(x[i].drop { $0 == "0" }), String(y[i].drop { $0 == "0" }))
            c = p.count != q.count ? (p.count < q.count ? -1 : 1) : (p < q ? -1 : p > q ? 1 : 0)
        } else {
            c = x[i].caseInsensitiveCompare(y[i]).rawValue
        }
        if c != 0 { return c }
    }
    return x.count - y.count
}

enum PlanCell: Equatable {
    case none
    case cancelled
    case ok([String])
}

struct TableGroup: Equatable { var id: String; var name: String; var level: String; var color: String? = nil }
struct TableTraining: Equatable {
    var id: String; var start: String; var name: String; var time: String
    var groups: [TableGroup] = []
}
struct PlanRow: Equatable { var date: String; var notes: [String]; var closed: String?; var cells: [String: PlanCell] }
struct PlanWeek: Equatable { var label: String; var rows: [PlanRow] }
struct PlanTable: Equatable { var trainings: [TableTraining]; var weeks: [PlanWeek] }

/// Columns (trainings with their groups, in order of appearance) and the rows of the current and the next ISO week.
func buildTable(_ days: [Day], _ now: String) -> PlanTable {
    var trainings: [TableTraining] = []
    for d in days { for s in d.sessions {
        var i = trainings.firstIndex { $0.id == s.training.id } ?? -1
        if i < 0 {
            trainings.append(TableTraining(id: s.training.id, start: s.startTime, name: s.training.name, time: "\(s.startTime)–\(s.endTime)"))
            i = trainings.count - 1
        }
        if s.startTime < trainings[i].start { trainings[i].start = s.startTime; trainings[i].time = "\(s.startTime)–\(s.endTime)" }
        for g in s.groups where !trainings[i].groups.contains(where: { $0.id == g.group.id }) {
            trainings[i].groups.append(TableGroup(id: g.group.id, name: g.group.name, level: g.group.level, color: g.group.color))
        }
    } }
    func rowOf(_ d: Day) -> PlanRow? {
        // A closure of everybody names the day better than one of single groups.
        let closing = d.calendar.filter(\.noTraining)
        let closed = d.sessions.isEmpty ? (closing.first { $0.groups?.isEmpty != false } ?? closing.first).map(calendarText) : nil
        if d.sessions.isEmpty && closed == nil { return nil }
        var cells: [String: PlanCell] = [:]
        for s in d.sessions { for g in s.groups {
            cells[g.group.id] = s.status == V.cancelled || g.status == V.cancelled ? .cancelled : .ok(g.resources)
        } }
        // With sessions on the day, a closure of single groups is a note: the other groups still train.
        let notes = d.calendar.filter { !$0.noTraining || (!d.sessions.isEmpty && $0.groups?.isEmpty == false) }.map(calendarText)
        return PlanRow(date: d.date, notes: notes, closed: closed, cells: cells)
    }
    let monday = mondayOf(now)
    let weeks = [monday, addDays(monday, 7)].map { m in
        PlanWeek(label: "KW \(isoWeek(m)) · \(formatWeek(m))", rows: days.filter { mondayOf($0.date) == m }.compactMap(rowOf))
    }
    let sorted = trainings.sorted { a, b in a.start != b.start ? a.start < b.start : naturalCompare(a.name, b.name) < 0 } // The plan has no position field to sort by.
    return PlanTable(trainings: sorted, weeks: weeks)
}

struct RotCell: Equatable { var cell: PlanCell; var gsId: String?; var mine: Bool }
struct RotWeek: Equatable { var label: String; var span: Int }
struct RotDate: Equatable { var date: String; var closed: String? }
struct RotGroup: Equatable { var id: String; var name: String; var color: String? = nil; var cells: [RotCell] }
struct RotTraining: Equatable { var id: String; var name: String; var time: String; var groups: [RotGroup] }
struct Rotated: Equatable { var weeks: [RotWeek]; var dates: [RotDate]; var trainings: [RotTraining] }

/// Phone table: trainings → groups → one cell per date column. `onlyMine` keeps only groups where `meId` holds a slot on any of the dates.
func buildRotated(_ days: [Day], _ now: String, _ meId: String, onlyMine: Bool = false) -> Rotated {
    let t = buildTable(days, now)
    let rows = t.weeks.flatMap(\.rows)
    let dates = rows.map { RotDate(date: $0.date, closed: $0.closed) }
    var info: [String: (String, Bool)] = [:] // Keyed by "date|groupId".
    var times: [String: [(String, String)]] = [:] // training → weekday → "18:00–20:00", in order of appearance
    var mineGroups = Set<String>()
    for d in days where dates.contains(where: { $0.date == d.date }) { for s in d.sessions {
        let wd = String(formatDay(d.date).prefix(2)), time = "\(s.startTime)–\(s.endTime)"
        var m = times[s.training.id] ?? []
        if let i = m.firstIndex(where: { $0.0 == wd }) { m[i].1 = time } else { m.append((wd, time)) }
        times[s.training.id] = m
        for g in s.groups {
            let mine = g.holds(meId)
            if mine { mineGroups.insert(g.group.id) }
            info["\(d.date)|\(g.group.id)"] = (g.id, mine)
        }
    } }
    let colDays = Set(dates.map { String(formatDay($0.date).prefix(2)) })
    func timeLabel(_ id: String) -> String {
        let m = times[id] ?? []
        let distinct = Set(m.map(\.1))
        return distinct.count == 1 && m.count == colDays.count ? distinct.first! : m.map { "\($0.0) \($0.1)" }.joined(separator: " · ")
    }
    return Rotated(
        weeks: t.weeks.filter { !$0.rows.isEmpty }.map { RotWeek(label: "KW \(isoWeek(mondayOf($0.rows[0].date)))", span: $0.rows.count) },
        dates: dates,
        trainings: t.trainings.compactMap { x in
            let groups = x.groups.filter { !onlyMine || mineGroups.contains($0.id) }.map { g in
                RotGroup(id: g.id, name: g.name, color: g.color, cells: rows.map { r in
                    let i = info["\(r.date)|\(g.id)"]
                    return RotCell(cell: r.cells[g.id] ?? .none, gsId: i?.0, mine: i?.1 ?? false)
                })
            }
            return groups.isEmpty ? nil : RotTraining(id: x.id, name: x.name, time: timeLabel(x.id), groups: groups)
        }
    )
}

struct Upcoming { var day: Day; var session: Session; var group: GroupSession }

/// Your planned group sessions from `now` on, in time order.
func myUpcoming(_ days: [Day], _ now: String, _ meId: String) -> [Upcoming] {
    days.filter { $0.date >= now }.sorted { $0.date < $1.date }.flatMap { day in
        day.sessions.sorted { $0.startTime < $1.startTime }.flatMap { s in
            s.groups.filter { s.planned && $0.status == V.planned && $0.holds(meId) }.map { Upcoming(day: day, session: s, group: $0) }
        }
    }
}

/// Your next planned group session from `now` on.
func nextTraining(_ days: [Day], _ now: String, _ meId: String) -> Upcoming? { myUpcoming(days, now, meId).first }

struct SessionGroup { var session: Session; var group: GroupSession }
struct NextDay { var day: Day; var rows: [SessionGroup] }

/// The first date from `now` with a planned group session, with every planned group of it in time order.
func nextTrainingDay(_ days: [Day], _ now: String) -> NextDay? {
    for day in days.filter({ $0.date >= now }).sorted(by: { $0.date < $1.date }) {
        let rows = day.sessions.sorted { $0.startTime < $1.startTime }.flatMap { s in
            s.planned ? s.groups.filter { $0.status == V.planned }.map { SessionGroup(session: s, group: $0) } : []
        }
        if !rows.isEmpty { return NextDay(day: day, rows: rows) }
    }
    return nil
}

/// «Ganzen Tag absagen» (or «Tag findet statt» when all are cancelled): the wanted status and the sessions still to change.
/// Nil unless at least two sessions of the unfiltered day are not over.
func dayToggle(_ day: Day, now: String = nowLocal()) -> (status: TrainingStatus, sessions: [Session])? {
    let open = day.sessions.filter { !hasEnded($0.date, $0.endTime, now: now) }
    if open.count < 2 { return nil }
    let status = open.allSatisfy { $0.status == V.cancelled } ? V.planned : V.cancelled
    return (status, open.filter { $0.status != status })
}

/// Mirrors the API's `already_coaching`: an open slot, and you hold no slot in any session of that day that overlaps in time (the same session included).
func canTake(_ day: Day, _ s: Session, _ g: GroupSession, _ meId: String) -> Bool {
    s.planned && g.status == V.planned && g.slots.contains { $0.person == nil }
        && !day.sessions.contains { x in x.startTime < s.endTime && x.endTime > s.startTime && x.groups.contains { $0.holds(meId) } }
}
