import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Leiterplanung.kt.

/// Section label by ISO calendar week (KW): "Diese Woche", "Nächste Woche", else "KW 50". The days carry their own date.
func weekLabel(_ date: String, _ now: String) -> String {
    let week = mondayOf(date), here = mondayOf(now)
    if week == here { return "Diese Woche" }
    return week == addDays(here, 7) ? "Nächste Woche" : "KW \(isoWeek(date))"
}

func conflictQuestion(_ group: String) -> String { "Du leitest gleichzeitig \(group) – trotzdem übernehmen?" }

/// Who else leads the group session an open slot belongs to.
func coLeadersLine(_ slots: [Components.Schemas.CoachSlot]) -> String {
    let names = slots.compactMap { $0.person?.name }
    return names.isEmpty ? "Sonst niemand eingeteilt" : "Mit \(names.joined(separator: ", "))"
}

/// Open days start expanded when the range holds at most 3 days.
func expandAll(_ days: Int) -> Bool { days <= 3 }

/// Fold state of a day or of «Spätere Termine»: the default by day count, flipped when the user toggled it.
func isOpen(_ days: Int, _ toggled: Bool) -> Bool { expandAll(days) != toggled }

/// shortcut: device time is read as Europe/Zurich, as in `canRelease` in apps/ios/GeTu/Logic/Dates.swift, the API stays the authority; upgrade when a club or its coaches work outside the Europe/Zurich time zone.
func hasEnded(_ date: String, _ end: String, now: String = nowLocal()) -> Bool { "\(date)T\(end):00" <= now }

/// «Leitung nur bis 19:15» while the leader leaves before the session ends (`HH:MM` compares as text).
func untilWarning(_ until: String?, _ end: String) -> String? { until.flatMap { $0 < end ? "Leitung nur bis \($0)" : nil } }

/// The holder, head coaches and club admins set or clear `until`; the API refuses everybody else.
func canSetUntil(_ holder: Bool, _ roles: [Components.Schemas.Role]) -> Bool { holder || roles.contains(V.head_coach) || roles.contains(V.club_admin) }

/// `until` must lie strictly between the start and the end of the session (the API answers 400 otherwise).
func untilError(_ until: String, _ start: String, _ end: String) -> String? { until > start && until < end ? nil : "Zwischen \(start) und \(end) Uhr." }

/// The time the picker opens on: the current `until`, else 15 minutes before the end.
func untilInitial(_ until: String?, _ end: String) -> String {
    if let until { return until }
    let p = end.split(separator: ":").map { Int($0)! }
    let m = max(0, p[0] * 60 + p[1] - 15) // Minutes never go below 0: no session ends before 00:15, so max() is enough.
    return String(format: "%02d:%02d", m / 60, m % 60)
}
