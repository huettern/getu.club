import Foundation

// Display names and name order, computed here because the server no longer sees names (ADR 0020 decision 6). Same rule as apps/web/src/names.ts, migration 039 and the cases of apps/api/test/names.test.ts.

struct NameParts { var id: String, first: String, last: String }

/// The order of every list by name.
func byName(_ a: String, _ b: String) -> Bool { a.compare(b, locale: Locale(identifier: "de")) == .orderedAscending }

private func key(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCompatibilityMapping }

/// The first name alone, or with the shortest start of the last name that sets it apart from everybody with the same first name («Noa M.»). Whole name when the start reaches it, so identical names show in full. Starts count in code points, as on web and Android.
func displayNames(_ people: [NameParts]) -> [String: String] {
    let rows = people.map { (p: $0, l: Array(key($0.last).unicodeScalars), fk: key($0.first).lowercased()) }
    let byFirst = Dictionary(grouping: rows, by: \.fk)
    func lcp(_ a: [Unicode.Scalar], _ b: [Unicode.Scalar]) -> Int {
        var i = 0
        while i < a.count, i < b.count, a[i].properties.lowercaseMapping == b[i].properties.lowercaseMapping { i += 1 }
        return i
    }
    func str(_ s: ArraySlice<Unicode.Scalar>) -> String { String(String.UnicodeScalarView(s)) }
    return Dictionary(rows.map { r in
        let others = byFirst[r.fk]!.filter { $0.p.id != r.p.id }
        let m = others.map { lcp(r.l, $0.l) }.max() ?? 0
        let n = others.isEmpty || r.l.isEmpty ? r.p.first : m + 1 >= r.l.count ? "\(r.p.first) \(str(r.l[...]))" : "\(r.p.first) \(str(r.l[..<(m + 1)]))."
        return (r.p.id, n)
    }, uniquingKeysWith: { a, _ in a })
}

/// What both people lists carry of a person.
protocol NamedPerson {
    var id: String { get }
    var name: String { get set }
    var firstName: String? { get }
    var lastName: String? { get }
    var firstNameCt: String? { get }
    var lastNameCt: String? { get }
}
extension Components.Schemas.Person: NamedPerson {}
extension Components.Schemas.Participant: NamedPerson {}

/// Whether there are keys to open names with. Without (not unlocked, or none held), the server's names stay, as on web and Android.
@MainActor private var haveKeys: Bool { KeyModel.current.map { !$0.scopeKeys.isEmpty } ?? false }

/// Person id to display name over everybody listed (each person once, the first list wins), ordered by nothing: a person with a part that does not open maps to `UNREADABLE` and sets nobody apart.
@MainActor
func nameMap(_ all: [any NamedPerson]) -> [String: String] {
    let k = KeyModel.current
    var seen = Set<String>()
    func parts(_ p: any NamedPerson) -> NameParts? {
        let f = k?.text(p.firstNameCt, plain: p.firstName ?? p.name, .personFirst, row: p.id) ?? p.firstName ?? p.name
        let s = k?.text(p.lastNameCt, plain: p.lastName ?? "", .personLast, row: p.id) ?? p.lastName ?? ""
        return f == UNREADABLE || s == UNREADABLE ? nil : NameParts(id: p.id, first: f, last: s)
    }
    let once = all.filter { seen.insert($0.id).inserted }
    let d = displayNames(once.compactMap(parts))
    return Dictionary(once.map { ($0.id, d[$0.id] ?? UNREADABLE) }, uniquingKeysWith: { a, _ in a })
}

/// The list with the opened display names, ordered by them. `club` are more people the rule must see (a participant missing from it falls back to its own parts). Without keys the list stays as sent.
@MainActor
func openPeople<P: NamedPerson>(_ l: [P], club: [any NamedPerson] = []) -> [P] {
    guard haveKeys else { return l }
    let d = nameMap(l + club)
    return l.map { var p = $0; p.name = d[p.id] ?? p.name; return p }.sorted { byName($0.name, $1.name) || ($0.name == $1.name && $0.id < $1.id) }
}

/// Names of the whole club for the names embedded in plan, board and absences; empty without keys or when the lists do not load (the server's names stay).
@MainActor
func peopleNames() async -> [String: String] {
    guard haveKeys else { return [:] }
    let people = (try? await Api.call { try await Api.client.listPeople().ok.body.json }) ?? []
    let parts = (try? await Api.call { try await Api.client.listParticipants().ok.body.json }) ?? []
    return nameMap(people + parts)
}

private func ref(_ p: Components.Schemas.PersonRef, _ n: [String: String]) -> Components.Schemas.PersonRef { var p = p; p.name = n[p.id] ?? p.name; return p }
private func slots(_ g: GroupSession, _ n: [String: String]) -> GroupSession { var g = g; for i in g.slots.indices { g.slots[i].person = g.slots[i].person.map { ref($0, n) } }; return g }

/// A day with the opened names on its coach slots and absences.
func named(_ d: Day, _ n: [String: String]) -> Day {
    if n.isEmpty { return d }
    var d = d
    for i in d.absences.indices { d.absences[i].person = ref(d.absences[i].person, n) }
    for i in d.sessions.indices { for j in d.sessions[i].groups.indices { d.sessions[i].groups[j] = slots(d.sessions[i].groups[j], n) } }
    return d
}

/// A board entry with the opened names on its slot and its group session.
func named(_ e: BoardEntry, _ n: [String: String]) -> BoardEntry {
    if n.isEmpty { return e }
    var e = e
    e.slot.person = e.slot.person.map { ref($0, n) }
    e.groupSession = slots(e.groupSession, n)
    return e
}
