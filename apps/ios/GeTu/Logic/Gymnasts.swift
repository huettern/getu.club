import Foundation

// Port of apps/android/.../logic/Gymnasts.kt (itself a port of apps/web/src/gymnasts.ts).
typealias Gymnast = Components.Schemas.Gymnast
typealias Training = Components.Schemas.Training

struct GroupRef: Equatable { var id: String; var name: String; var level: String; var sub: String }

/// Active groups of all active trainings in plan order; `sub` is the training and its times.
func groupRefs(_ trainings: [Training], _ times: (Training) -> String) -> [GroupRef] {
    trainings.filter { !$0.archived }.flatMap { t in
        t.groups.filter { !$0.value1.archived }.map { GroupRef(id: $0.value1.id, name: $0.value1.name, level: $0.value1.level, sub: "\(t.name) · \(times(t))") }
    }
}

/// "Tu 1 · Rookies – K1"
func groupLabel(_ name: String, _ level: String) -> String { level.isEmpty ? name : "\(name) · \(level)" }

/// "Leitung · Login" when the person has more than the gymnast role.
func also(_ g: Gymnast) -> String { g.roles.contains { $0 != .gymnast } ? "Leitung · Login" : "" }

func movedText(_ name: String, _ group: String) -> String { "\(name) nach \(group) verschoben" }

/// Archived ones only when asked; `groupId` nil means all groups.
func visible(_ list: [Gymnast], _ groupId: String?, _ archived: Bool) -> [Gymnast] {
    list.filter { (archived || !$0.archived) && (groupId == nil || $0.groupId == groupId) }
}

/// Remembered filter if it still exists, else all groups.
func initialFilter(_ saved: String?, _ groupIds: [String]) -> String { saved.flatMap { groupIds.contains($0) ? $0 : nil } ?? "all" }

/// Label of the generate button: how many dates it writes.
func generateLabel(_ n: Int) -> String { n == 1 ? "1 Termin erzeugen" : "\(n) Termine erzeugen" }
