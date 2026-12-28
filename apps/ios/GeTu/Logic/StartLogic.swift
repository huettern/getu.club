import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/StartLogic.kt (apps/web/src/startLogic.ts).
enum Phase { case upcoming, running, over }

/// Where a session stands at `nowDate` / `nowTime` (YYYY-MM-DD, HH:mm): the start is running, the end is over.
func phaseOf(_ date: String, _ start: String, _ end: String, _ nowDate: String, _ nowTime: String) -> Phase {
    let now = "\(nowDate)T\(nowTime)"
    return now < "\(date)T\(start)" ? .upcoming : now < "\(date)T\(end)" ? .running : .over
}

/// Label of the Start's training card. «Vorbei» (over) asks for the attendance only when the club has Anwesenheit.
func nextLabel(_ phase: Phase, _ isToday: Bool, _ attendance: Bool) -> String {
    switch phase {
    case .running: "Läuft gerade"
    case .over: attendance ? "Vorbei – Anwesenheit erfassen" : "Vorbei"
    case .upcoming: "Nächstes Training" + (isToday ? " · heute" : "")
    }
}

typealias Gap = Components.Schemas.Tasks.attendancePayloadPayload

/// «Training · 18:00 · nicht erfasst»: the line of a gap; the time tells apart two sessions of one group.
func gapLine(_ t: Gap) -> String { [t.training.name, t.startTime, "nicht erfasst"].compactMap { $0 }.joined(separator: " · ") }

/// Open attendances by date (API order), your groups (`mine`) first within a day; `onlyMine` keeps only your groups.
func groupGaps(_ gaps: [Gap], _ onlyMine: Bool) -> [(String, [Gap])] {
    groupByDate(onlyMine ? gaps.filter { $0.mine == true } : gaps) { $0.date }
        .map { d, l in (d, l.filter { $0.mine == true } + l.filter { $0.mine != true }) }
}

/// The Leitung of a group: names (yours as «Du») and the number of open slots.
struct CoachParts: Equatable { var names: [String]; var open: Int }

func coachParts(_ g: GroupSession, _ meId: String) -> CoachParts {
    CoachParts(names: g.slots.compactMap { x in x.person.map { $0.id == meId ? "Du" : $0.name } }, open: g.slots.filter { $0.person == nil }.count)
}

/// The one name of a group on the Start: «Name – Stufe» (just the name when there is no level).
func startGroupLabel(_ name: String, _ level: String?) -> String { level.map { $0.isEmpty } ?? true ? name : "\(name) – \(level!)" }

/// Consecutive rows of the same time slot, so the time is shown once per slot.
func slotGroups<T>(_ rows: [T], _ time: (T) -> String) -> [(String, [T])] {
    rows.reduce(into: []) { acc, r in
        let t = time(r)
        if acc.last?.0 == t { acc[acc.count - 1].1.append(r) } else { acc.append((t, [r])) }
    }
}

/// Mirrors the API's `too_late`: a Leitung can be released only more than 48 h before the session starts.
func canUndo(_ date: String, _ startTime: String, now: String = nowLocal()) -> Bool {
    "\(date)T\(startTime):00" > plusHours(now, 48)
}

/// `now` ("YYYY-MM-DDTHH:mm:ss") plus whole hours on the wall clock; daylight saving time is ignored (see the shortcut in Dates.swift).
private func plusHours(_ now: String, _ h: Int) -> String {
    var u = Calendar(identifier: .gregorian); u.timeZone = TimeZone(identifier: "UTC")!
    let f = DateFormatter(); f.calendar = u; f.timeZone = u.timeZone; f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
    return f.string(from: f.date(from: now)!.addingTimeInterval(Double(h) * 3600))
}

/// «Hoi Lea», or «Hoi» alone while no name is resolved (core «Sealed fields»).
func hoi(_ name: String) -> String { name.split(separator: " ").first.map { "Hoi \($0)" } ?? "Hoi" }
