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

/// The assignees an envelope names, with the names of `o`; an id that neither the served copy nor a list names shows `UNREADABLE`, which blocks a save. nil: the envelope does not open.
@MainActor
func assignees(_ ct: String?, row: String, people: [PersonRef], groups: [PersonRef], _ o: Owners) -> (people: [PersonRef], groups: [PersonRef])? {
    guard let ct, let k = KeyModel.current else { return (people.map(o.ref), groups.map(o.groupRef)) }
    guard let a = k.open(ct, .listAssignees, row: row).flatMap(Fields.parseAssignees) else { return nil }
    func pick(_ ids: [String], _ served: [PersonRef]) -> [PersonRef] {
        let kept = served.filter { ids.contains($0.id) }
        return kept + ids.filter { id in !kept.contains { $0.id == id } }.map { PersonRef(id: $0, name: UNREADABLE) }
    }
    return (pick(a.people, people).map(o.ref), pick(a.groups, groups).map(o.groupRef))
}

/// A summary with the name and the assignees its envelopes hold (readers show the opened `Ct`, else the plaintext).
@MainActor
func opened(_ l: ListSummary, _ o: Owners) -> ListSummary {
    var x = l
    x.name = KeyModel.current?.text(l.nameCt, plain: l.name, .listName, row: l.id) ?? l.name
    let a = assignees(l.assigneesCt, row: l.id, people: l.people, groups: l.groups, o)
    x.people = a?.people ?? [PersonRef(id: "", name: UNREADABLE)]; x.groups = a?.groups ?? []
    x.updatedBy = o.ref(l.updatedBy)
    return x
}

/// A list with its name opened for the title; `assigneesCt` and the items stay as served, `toDraft` opens them.
@MainActor
func opened(_ l: ElementListDoc, _ o: Owners) -> ElementListDoc {
    var x = l
    x.name = KeyModel.current?.text(l.nameCt, plain: l.name, .listName, row: l.id) ?? l.name
    if let a = assignees(l.assigneesCt, row: l.id, people: l.people, groups: l.groups, o) { x.people = a.people; x.groups = a.groups }
    x.updatedBy = o.ref(l.updatedBy)
    return x
}

/// The Übungen and Listen of the club, opened.
@MainActor
func elementLists() async throws -> [ListSummary] {
    let l = try await Api.call { try await Api.client.listElementLists().ok.body.json }
    let o = await owners()
    return l.map { opened($0, o) }
}
