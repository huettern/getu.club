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

/// The note of a day in the open list: the holiday that covers it, else how many other groups are recorded; nil for neither.
/// Same texts as `openNote` in `apps/web/src/attendance.ts`.
func openNote(_ holiday: String?, _ d: CalDay?) -> String? {
    if let holiday { return holiday.lowercased().hasSuffix("ferien") ? "Liegt in den \(holiday)" : holiday }
    guard let d, d.planned > d.open else { return nil }
    let n = d.planned - d.open
    return n == 1 ? "1 andere Gruppe ist erfasst" : "\(n) andere Gruppen sind erfasst"
}

/// The label of the «Kein Training» calendar entry of the day that covers every listed group; an entry limited to a facility cannot be matched, the list does not name it.
/// Same rule as `closedEntry` in `apps/web/src/attendance.ts`.
func holidayLabel(_ day: Day?, _ list: [Gap]) -> String? {
    for c in day?.calendar ?? [] where c.noTraining && c.facilityId == nil {
        let limited: [String] = (c.groups ?? []).map { $0.id }
        if list.allSatisfy({ (c.trainingId == nil || c.trainingId == $0.training.id) && (limited.isEmpty || limited.contains($0.group.id)) }) { return c.label }
    }
    return nil
}

/// Ranges of at most 62 days (the limit of `/plan` and `/attendance/calendar`) that hold all `dates`.
func dateWindows(_ dates: [String]) -> [(from: String, to: String)] {
    dates.sorted().reduce(into: []) { out, d in
        if let last = out.last, d <= last.to { return }
        out.append((d, addDays(d, 61)))
    }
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

/// Whether «Rückgängig» can still give the Leitung back (the API's `too_late`).
func canUndo(_ date: String, _ startTime: String, now: String = nowLocal()) -> Bool { canRelease(date, startTime, now: now) }

/// «Hoi Lea», or «Hoi» alone while no name is resolved (core «Sealed fields»).
func hoi(_ name: String) -> String { name.split(separator: " ").first.map { "Hoi \($0)" } ?? "Hoi" }
