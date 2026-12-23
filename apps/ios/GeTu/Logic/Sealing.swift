import Foundation

/// A fresh row id, chosen by the client where a create seals (the `ad` of an envelope names the row, core «Sealed fields»).
func newId() -> String { UUID().uuidString.lowercased() }

extension KeyModel {
    /// A read-only scope takes no write at all (ADR 0023): the client decides before any request.
    func checkWritable(_ scopes: Int...) throws {
        if scopes.contains(where: readOnly.contains) { throw ApiError(status: 0, code: "read_only") }
    }
}

/// Adds the sealed copies to a list write (crypto spec §5): a create also carries the client-chosen `id` (`create`), an item its `id` as read (`itemIds`, nil or empty for a new one) and a note its `noteCt`.
/// Without a key for a scope that value goes plaintext only; a read-only scope throws.
@MainActor
func sealedList(_ b: ListInput, row: String, create: Bool, itemIds: [String] = []) throws -> ListInput {
    if b.name == UNREADABLE || b.items.contains(where: { $0.note == UNREADABLE }) { throw ApiError(status: 0, code: "unreadable") }
    guard let k = KeyModel.current else { return b }
    try k.checkWritable(1, 2)
    var b = b
    if create { b.id = row }
    b.nameCt = k.seal(b.name, .listName, row: row)
    b.assigneesCt = k.seal(Fields.canonicalAssignees(groups: b.groups, people: b.people), .listAssignees, row: row)
    for i in b.items.indices {
        let id = i < itemIds.count && !itemIds[i].isEmpty ? itemIds[i] : newId()
        b.items[i].id = id
        if let n = b.items[i].note { b.items[i].noteCt = k.seal(n, .itemNote, row: id) }
    }
    return b
}

/// The summaries with the names their envelopes hold (readers show the opened `Ct`, else the plaintext).
@MainActor
func openNames(_ l: [ListSummary]) -> [ListSummary] {
    guard let k = KeyModel.current else { return l }
    return l.map { var x = $0; x.name = k.text(x.nameCt, plain: x.name, .listName, row: x.id); return x }
}
