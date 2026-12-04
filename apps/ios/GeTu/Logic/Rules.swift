import Foundation

// Port of apps/android/.../logic/Rules.kt (itself a port of apps/web/src/rules.ts).
/// "Mo, Fr 18:00–20:00"
func trainingTimes(_ t: Training) -> String {
    var order: [String] = [], days: [String: [Int]] = [:]
    for x in t.times.sorted(by: { $0.weekday < $1.weekday }) {
        let k = "\(x.startTime)–\(x.endTime)"
        if days[k] == nil { order.append(k) }
        days[k, default: []].append(x.weekday)
    }
    let s = order.map { k in "\(days[k]!.map(weekdayShort).joined(separator: ", ")) \(k)" }.joined(separator: " / ")
    return s.isEmpty ? "Keine Trainingszeiten" : s
}

/// "Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen" for the collapsed training row.
func trainingSummary(_ t: Training) -> String {
    let n = t.groups.filter { !$0.value1.archived }.count
    var halls: [String] = []
    for x in t.times where !halls.contains(x.hall.name) { halls.append(x.hall.name) }
    return [trainingTimes(t), halls.joined(separator: ", "), n == 1 ? "1 Gruppe" : "\(n) Gruppen"].filter { !$0.isEmpty }.joined(separator: " · ")
}
