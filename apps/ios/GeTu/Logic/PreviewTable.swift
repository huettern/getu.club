import Foundation

// Port of apps/android/.../logic/PreviewTable.kt (itself a port of apps/web/src/previewTable.ts).
typealias PlanPreview = Components.Schemas.PlanPreview
typealias PlanAction = Components.Schemas.PlanItem.groupsPayloadPayload.actionPayload

struct PCell: Equatable { let action: PlanAction; let now: [DisciplineCode]; let before: [DisciplineCode]? }
struct PRow: Equatable { let date: String; let cells: [String: PCell]; let labels: [String]; let closed: Bool }
struct PGroup: Equatable { let key: String; let name: String }
struct PCol: Equatable { let name: String; let color: TrainingColor; var time: String; var start: String; var groups: [PGroup] = [] }
struct PreviewTable: Equatable { let columns: [PCol]; let rows: [PRow] }

let STATUS: [PlanAction: String] = [
    .create: "+ Neu", .update: "≠ Wird überschrieben", .unchanged: "= Bleibt", .kept: "Von Hand geändert, bleibt", .remove: "− Entfällt",
]

/// Columns in the order of the plan table and one row per date of the range. Cells are keyed `training|group`.
func buildPreview(_ p: PlanPreview, _ from: String, _ to: String) -> PreviewTable {
    var order: [String] = []
    var cols: [String: PCol] = [:]
    var cells: [String: [String: PCell]] = [:]
    for it in p.items {
        if cols[it.training] == nil { order.append(it.training); cols[it.training] = PCol(name: it.training, color: it.color, time: "\(it.startTime)–\(it.endTime)", start: it.startTime) }
        if it.startTime < cols[it.training]!.start { cols[it.training]!.start = it.startTime; cols[it.training]!.time = "\(it.startTime)–\(it.endTime)" }
        for g in it.groups {
            let key = "\(it.training)|\(g.group)"
            if !cols[it.training]!.groups.contains(where: { $0.key == key }) { cols[it.training]!.groups.append(PGroup(key: key, name: g.group)) }
            // shortcut: two sessions of one training on one date show only the last, upgrade if the club trains twice a day
            cells[it.date, default: [:]][key] = PCell(action: g.action, now: g.disciplines, before: g.before?.disciplines)
        }
    }
    var rows: [PRow] = []
    var d = from
    while d <= to {
        let skipped = p.skipped.filter { $0.date == d }
        let own = cells[d] ?? [:]
        if !own.isEmpty || !skipped.isEmpty { rows.append(PRow(date: d, cells: own, labels: skipped.map(\.label), closed: own.isEmpty && skipped.contains { $0.training == nil })) }
        d = addDays(d, 1)
    }
    let sorted = order.map { cols[$0]! }.sorted { a, b in a.start != b.start ? a.start < b.start : naturalCompare(a.name, b.name) < 0 }
    return PreviewTable(columns: sorted, rows: rows)
}

struct Sub: Equatable { let text: DisciplineCode?; var old: DisciplineCode? = nil }

/// Discipline sub-cells of one group cell; on `update` a changed one carries the old discipline, `remove` shows only old ones.
func subCells(_ c: PCell) -> [Sub] {
    if c.action == .remove { return (c.before ?? c.now).map { Sub(text: nil, old: $0) } }
    guard c.action == .update, let before = c.before else { return c.now.map { Sub(text: $0) } }
    return (0..<max(c.now.count, before.count)).map { i in
        let now = i < c.now.count ? c.now[i] : nil, old = i < before.count ? before[i] : nil
        return Sub(text: now, old: old != now ? old : nil)
    }
}
