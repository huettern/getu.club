import Foundation
@testable import GeTu

// Builders for the plan models of the generated client; ids are the UUIDs of Android's tests (`UUID(0, n)`).
func u(_ n: Int) -> String { String(format: "00000000-0000-0000-0000-%012x", n) }

func mkPerson(_ id: String, _ name: String) -> Schemas.PersonRef { .init(id: id, name: name) }
func mkSlot(_ n: Int = 1, _ gs: Int = 2, person: Schemas.PersonRef? = nil, until: String? = nil) -> CoachSlot {
    .init(id: u(n), groupSessionId: u(gs), person: person, origin: nil, until: until)
}
func mkGroup(_ id: Int, _ disciplines: [DisciplineCode], slots: [CoachSlot], status: TrainingStatus = .planned, name: String? = nil, level: String = "L") -> GroupSession {
    .init(id: u(100 + id), group: .init(id: u(id), name: name ?? "Tu \(id)", level: level), disciplines: disciplines, status: status, slots: slots)
}
func mkSession(_ t: Int, _ groups: [GroupSession], status: TrainingStatus = .planned, date: String = "2026-11-09", start: String = "18:00", end: String = "20:00", name: String? = nil, color: TrainingColor = .petrol, hall: String = "H") -> Session {
    .init(
        value1: .init(id: u(300 + t), training: .init(id: u(t), name: name ?? "T\(t)", color: color), date: date, startTime: start, endTime: end, hall: .init(id: u(500), name: hall), status: status),
        value2: .init(groups: groups)
    )
}
func mkDay(_ date: String, _ sessions: [Session], calendar: [Day.calendarPayloadPayload] = []) -> Day {
    .init(date: date, calendar: calendar, absences: [], sessions: sessions, clashes: [])
}
func mkNote(_ label: String, _ noTraining: Bool) -> Day.calendarPayloadPayload { .init(label: label, noTraining: noTraining) }
