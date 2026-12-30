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

/// The list with the display names of `names`, ordered by them. Without names (a club that seals none) it keeps the server's order.
func renamed<P: NamedPerson>(_ l: [P], _ names: [String: String]) -> [P] {
    if names.isEmpty { return l }
    return l.map { var p = $0; p.name = names[p.id] ?? p.name; return p }.sorted { byName($0.name, $1.name) || ($0.name == $1.name && $0.id < $1.id) }
}

/// Names of the whole club for the names other answers only copy; empty for a club that seals none, when a list does not load, or when the club changes meanwhile (the server's names stay).
@MainActor
func peopleNames() async -> [String: String] { await peopleLists().names }

/// `peopleNames`, and everybody listed with the served name by id; `listed` is nil while the lists are not loaded.
@MainActor
func peopleLists() async -> (names: [String: String], listed: [String: String]?) {
    await KeyModel.current?.clubLoaded()
    let club = KeyModel.current?.wantedClub
    async let listed = try? Api.call { try await Api.client.listPeople().ok.body.json }
    // Archived participants set names apart too, and stay assigned.
    async let listedParts = try? Api.call { try await Api.client.listParticipants(query: .init(archived: true)).ok.body.json }
    // Half the club would shorten names that are not unique, and another club's lists must not meet these keys.
    guard let people = await listed, let parts = await listedParts, club == KeyModel.current?.wantedClub else { return ([:], nil) }
    let all: [any NamedPerson] = people + parts
    let served = Dictionary(all.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
    guard all.contains(where: { $0.firstNameCt != nil || $0.lastNameCt != nil }) else { return ([:], served) }
    return (nameMap(all), served)
}

typealias PersonRef = Components.Schemas.PersonRef
typealias GroupBase = Components.Schemas.GroupBase

@MainActor
func openedGroup(_ g: GroupBase) -> GroupBase {
    guard let k = KeyModel.current else { return g }
    var g = g
    g.name = k.text(g.nameCt, plain: g.name, .groupName, row: g.id); g.level = k.text(g.levelCt, plain: g.level, .groupLevel, row: g.id)
    return g
}

/// The opened names of the lists that own a sealed value, by id: the copies in other answers carry no envelope (core «Sealed fields»).
struct Owners {
    var people: [String: String] = [:]
    var groups: [String: GroupBase] = [:]
    var trainings: [String: String] = [:]
    var facilities: [String: String] = [:]
    /// The people lists as served, by id; nil while they are not loaded.
    var listed: [String: String]?

    func ref(_ p: PersonRef) -> PersonRef { var p = p; p.name = people[p.id] ?? p.name; return p }
    func groupRef(_ p: PersonRef) -> PersonRef { var p = p; p.name = groups[p.id]?.name ?? p.name; return p }
    func training(_ t: Components.Schemas.TrainingRef) -> Components.Schemas.TrainingRef { var t = t; t.name = trainings[t.id] ?? t.name; return t }
    func facility(_ f: Components.Schemas.FacilityRef) -> Components.Schemas.FacilityRef { var f = f; f.name = facilities[f.id] ?? f.name; return f }
    func groupSession(_ s: GroupSession) -> GroupSession {
        var s = s
        if let g = groups[s.group.id] { s.group.name = g.name; s.group.level = g.level }
        for i in s.slots.indices { s.slots[i].person = s.slots[i].person.map(ref) }
        return s
    }
}

/// An owning list this role may not read (403), or that does not load, gives nothing: the copies keep what the server sent.
@MainActor
func owners() async -> Owners {
    let k = KeyModel.current
    await k?.clubLoaded()
    let club = k?.wantedClub
    async let people = peopleLists()
    async let groups = try? Api.call { try await Api.client.listGroups().ok.body.json }
    async let trainings = try? Api.call { try await Api.client.listTrainings().ok.body.json }
    async let facilities = try? Api.call { try await Api.client.listFacilities().ok.body.json }
    var o = Owners()
    (o.people, o.listed) = await people
    let (gs, ts, fs) = await (groups, trainings, facilities)
    guard club == k?.wantedClub else { return Owners() }
    for g in gs ?? [] where g.nameCt != nil || g.levelCt != nil { o.groups[g.id] = openedGroup(g) }
    for t in ts ?? [] where t.nameCt != nil { o.trainings[t.id] = k?.text(t.nameCt, plain: t.name, .trainingName, row: t.id) ?? t.name }
    for f in fs ?? [] where f.nameCt != nil { o.facilities[f.id] = k?.text(f.nameCt, plain: f.name, .facilityName, row: f.id) ?? f.name }
    return o
}

/// A plan day with the opened names; `labels` are those of the calendar entries by id.
func named(_ d: Day, _ o: Owners, labels: [String: String] = [:]) -> Day {
    var d = d
    for i in d.calendar.indices {
        d.calendar[i].label = labels[d.calendar[i].id] ?? d.calendar[i].label
        d.calendar[i].groups = d.calendar[i].groups?.map { var g = $0; g.name = o.groups[g.id]?.name ?? g.name; return g }
    }
    d.participantAbsences = d.participantAbsences?.map { var a = $0; a.person = o.ref(a.person); return a }
    // The server sorted by the names it holds; without opened names its order stays.
    if !o.people.isEmpty { d.participantAbsences?.sort { byName($0.person.name, $1.person.name) } }
    for i in d.absences.indices { d.absences[i].person = o.ref(d.absences[i].person) }
    for i in d.sessions.indices {
        d.sessions[i].value1.training = o.training(d.sessions[i].training)
        d.sessions[i].value1.facility = o.facility(d.sessions[i].facility)
        d.sessions[i].groups = d.sessions[i].groups.map(o.groupSession)
    }
    for i in d.clashes.indices {
        d.clashes[i].facility = o.facility(d.clashes[i].facility)
        for j in d.clashes[i].groups.indices { if let n = d.clashes[i].groups[j].groupId.flatMap({ o.groups[$0]?.name }) { d.clashes[i].groups[j].group = n } }
    }
    return d
}

/// The plan of `from` to `to` with the names opened; a calendar label opens from its entry.
@MainActor
func planDays(_ from: String, _ to: String, _ o: Owners) async throws -> [Day] {
    let days = try await Api.call { try await Api.client.getPlan(query: .init(from: from, to: to)).ok.body.json }
    let k = KeyModel.current
    let club = k?.wantedClub
    var labels: [String: String] = [:]
    let entries = (try? await Api.call { try await Api.client.listCalendar(query: .init(from: from, to: to)).ok.body.json }) ?? []
    for e in club == k?.wantedClub ? entries : [] where e.labelCt != nil { labels[e.id] = k?.text(e.labelCt, plain: e.label, .calendarLabel, row: e.id) ?? e.label }
    return days.map { named($0, o, labels: labels) }
}

func named(_ e: BoardEntry, _ o: Owners) -> BoardEntry {
    var e = e
    e.slot.person = e.slot.person.map(o.ref)
    e.session.training = o.training(e.session.training)
    e.session.facility = o.facility(e.session.facility)
    e.groupSession = o.groupSession(e.groupSession)
    if let n = (e.myConflict?.group.id).flatMap({ o.groups[$0]?.name }) { e.myConflict?.group.name = n }
    return e
}

func named(_ t: Gap, _ o: Owners) -> Gap {
    var t = t
    t.group.name = o.groups[t.group.id]?.name ?? t.group.name
    t.training.name = o.trainings[t.training.id] ?? t.training.name
    return t
}
