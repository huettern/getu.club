import Foundation

// Port of apps/android/.../logic/Calendar.kt (itself a port of apps/web/src/calendar.ts).
typealias CalendarEntry = Components.Schemas.CalendarEntry
typealias CalendarKind = Components.Schemas.CalendarKind

let CALENDAR_KINDS: [(CalendarKind, String)] = [
    (.school_holidays, "Schulferien"), (.public_holiday, "Feiertag"), (.hall_closed, "Halle gesperrt"), (.competition, "Wettkampf"), (.event, "Anlass"),
]

/// Holidays default to «Kein Training» (the trainings are skipped when generating); the rest keeps its effect.
func defaultNoTraining(_ k: CalendarKind) -> Bool { k == .school_holidays || k == .public_holiday }

enum Period { case upcoming, past, all }

/// "Gilt für" value: `all`, `t:<trainingId>` or `h:<hallId>`.
func scopeValue(_ trainingId: String?, _ hallId: String?) -> String { trainingId.map { "t:\($0)" } ?? hallId.map { "h:\($0)" } ?? "all" }

/// Inverse of scopeValue as (trainingId, hallId); both are always given so switching scope clears the other.
func scopeBody(_ v: String) -> (String?, String?) { (v.hasPrefix("t:") ? String(v.dropFirst(2)) : nil, v.hasPrefix("h:") ? String(v.dropFirst(2)) : nil) }

func filterEntries(_ list: [CalendarEntry], _ period: Period, _ kind: CalendarKind?, _ today: String) -> [CalendarEntry] {
    list.filter { e in
        (period == .all || (period == .past ? e.to < today : e.to >= today)) && (kind == nil || e.kind == kind)
    }
}
