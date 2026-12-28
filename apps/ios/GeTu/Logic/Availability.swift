import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Availability.kt. No answer for a date is «keine Angabe» (nothing selected).
typealias AbsenceKind = Components.Schemas.AbsenceKind

/// Tapping an option sets it; tapping the selected one clears it (`nil`, DELETE).
func nextAnswer(_ current: AbsenceKind?, _ picked: AbsenceKind) -> AbsenceKind? { picked == current ? nil : picked }

/// The range of «Zeitraum abwesend»: both dates set, `to` not before `from`, at most 366 days (inclusive; the API's limit).
func rangeError(_ from: String, _ to: String) -> String? {
    if from.isEmpty || to.isEmpty { return "Wähle Von und Bis." }
    if to < from { return "Bis liegt vor Von." }
    return daysBetween(from, to) + 1 > 366 ? "Höchstens 366 Tage." : nil
}

func rangeMessage(_ days: Int, _ released: Int) -> String {
    "Abwesend gesetzt für \(days) \(days == 1 ? "Tag" : "Tage"). \(released) \(released == 1 ? "Training" : "Trainings") freigegeben."
}

/// «heute bis 18:00» when the 48-hour deadline for giving a session back falls on `now` (YYYY-MM-DD), else nil.
func deadlineToday(_ date: String, _ start: String, _ now: String) -> String? {
    let l = releaseBy(date, start)
    return l.prefix(10) == now ? "heute bis \(l.dropFirst(11).prefix(5))" : nil
}

/// True when `meId` holds a slot in a planned group session of the day (shown as «eingeteilt» in the availability list; no write).
func leadsOn(_ day: Day?, _ meId: String) -> Bool {
    day?.sessions.contains { $0.status == V.planned && $0.groups.contains { $0.status == V.planned && $0.holds(meId) } } == true
}
