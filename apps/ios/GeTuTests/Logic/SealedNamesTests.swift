import XCTest
@testable import GeTu

/// Names open from the owning lists where an answer only carries a copy (ADR 0020, core «Sealed fields»); the cases of apps/android/.../SealedNamesTest.kt.
@MainActor
final class SealedNamesTests: XCTestCase {
    private var saved: URLSession!
    private var savedKeys: KeyModel?
    private let k = KeyModel()
    private let club = u(900), lea = u(1), marcel = u(2), jasmin = u(3), training = u(60), group = u(70), entry = u(80), list = u(300)

    override func setUp() {
        saved = Api.session; savedKeys = KeyModel.current
        let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [StubURLProtocol.self]
        Api.session = URLSession(configuration: c)
        StubURLProtocol.log = []; StubURLProtocol.handler = nil
        KeyModel.current = k
    }

    override func tearDown() { Api.session = saved; KeyModel.current = savedKeys; StubURLProtocol.handler = nil }

    private func unlock() {
        k.setTestKeys(clubId: uuidBytes(club)!, scope: 1, epoch: 1, key: Keys.random(32))
        k.setTestKeys(clubId: uuidBytes(club)!, scope: 2, epoch: 1, key: Keys.random(32))
    }

    private func json(_ o: Any) -> Data { try! JSONSerialization.data(withJSONObject: o) }
    private func ct(_ f: Field, _ row: String, _ v: String) -> String { k.seal(v, f, row: row)! }
    private func person(_ id: String, _ first: String, _ last: String, sealed: Bool, lastRow: String? = nil) -> [String: Any] {
        var p: [String: Any] = ["id": id, "name": "server \(first)", "firstName": first, "lastName": last, "roles": ["coach"], "groupIds": [String](), "hasLogin": true, "archived": false, "coachFunction": "leiter"]
        if sealed { p["firstNameCt"] = ct(.personFirst, id, first); p["lastNameCt"] = ct(.personLast, lastRow ?? id, last) }
        return p
    }

    /// The owning lists. Marcel's last name is sealed for another row: it does not open. `forbidden` answers 403, as to a plain coach.
    private func serve(sealed: Bool, forbidden: Set<String> = []) {
        var people = [person(lea, "Lina", "Offen", sealed: sealed)]
        // Unsealed, the second person sorts before the first: the served order is not the sorted one.
        people.append(sealed ? person(marcel, "Moritz", "Fremd", sealed: true, lastRow: lea) : person(marcel, "Anna", "Zuletzt", sealed: false))
        var jas = person(jasmin, "Juna", "Siegel", sealed: sealed); jas["archived"] = true
        var g: [String: Any] = ["id": group, "name": "Gruppe A", "level": "K1", "color": "blue", "pos": 1, "archived": false, "trainingId": training, "coachesNeeded": 1, "participantCount": 0]
        var t: [String: Any] = ["id": training, "name": "server", "pos": 1, "archived": false, "times": [String](), "groups": [String]()]
        var e: [String: Any] = ["id": entry, "from": "2027-10-04", "to": "2027-10-04", "label": "server", "noTraining": false, "kind": "other"]
        if sealed { g["nameCt"] = ct(.groupName, group, "Adler"); t["nameCt"] = ct(.trainingName, training, "Jugendriege"); e["labelCt"] = ct(.calendarLabel, entry, "Herbstferien") }
        let plan: [[String: Any]] = [["date": "2027-10-04", "calendar": [["id": entry, "label": "server Ferien", "noTraining": false]], "absences": [["person": ["id": lea, "name": "server Lina"], "kind": "A"]], "sessions": [String](), "clashes": [String]()]]
        let bodies: [String: Data] = ["people": json(people), "participants": json([jas]), "groups": json([g]), "trainings": json([t]), "facilities": json([String]()), "calendar": json([e]), "plan": json(plan)]
        // @Sendable: the stub answers on a URL loading thread, off the main actor.
        StubURLProtocol.handler = { @Sendable _, path, _ in
            let name = String(path.split(separator: "/").last!)
            if forbidden.contains(name) { return .init(status: 403, body: Data(#"{"code":"forbidden","title":"x","status":403}"#.utf8)) }
            return bodies[name].map { .init(body: $0) } ?? .init(status: 500)
        }
    }

    func testPersonAndParticipantNamesOpenAndAnUnreadableOneStaysSo() async {
        unlock(); serve(sealed: true)
        let names = await peopleNames()
        XCTAssertEqual([lea, marcel, jasmin].map { names[$0] }, ["Lina", UNREADABLE, "Juna"])
    }

    func testOwnersNameTheCopiesAndACalendarLabelOpensFromItsEntry() async throws {
        unlock(); serve(sealed: true)
        let o = await owners()
        XCTAssertEqual(o.groups[group]?.name, "Adler")
        XCTAssertEqual(o.training(.init(id: training, name: "server")).name, "Jugendriege")
        let day = try await planDays("2027-10-04", "2027-10-04", o)[0]
        XCTAssertEqual(day.calendar.map(\.label), ["Herbstferien"])
        XCTAssertEqual(day.absences.map(\.person.name), ["Lina"])
    }

    func testAFailedPeopleListOfTheDayFallsBackToTheOwnersNames() async throws {
        unlock(); serve(sealed: true)
        nonisolated(unsafe) let answer = StubURLProtocol.handler!
        let day = json(["date": "2027-10-04", "kind": "Training", "recorded": false, "drivers": [String](), "groups": [String](), "log": [String]()])
        // The day's own call for the people comes first; the one of `owners` gets through.
        StubURLProtocol.handler = { @Sendable m, p, b in
            if p.hasSuffix("/attendance") { return .init(body: day) }
            if p.hasSuffix("/people") && StubURLProtocol.log.filter({ $0.path == p }).count == 1 { return .init(status: 500) }
            return answer(m, p, b)
        }
        let model = AnwesendModel()
        model.date = "2027-10-04"
        model.load(model.date)
        var polls = 0
        while model.loading {
            polls += 1
            if polls > 500 { return XCTFail("the day never loaded") }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(model.people?[lea], "Lina")
        XCTAssertFalse(model.loadError)
    }

    /// The ids come from the envelope, the names from the owning lists; an id nobody names is unreadable.
    func testAssigneesResolveByIdAndAnUnknownIdBlocksASave() async {
        unlock(); serve(sealed: true)
        let gone = u(99)
        let l = ElementListDoc(id: list, kind: "list", name: "server", items: [], people: [.init(id: jasmin, name: "server")], groups: [], assigneesCt: ct(.listAssignees, list, Fields.canonicalAssignees(groups: [group], people: [jasmin, gone])), updatedAt: Date(), updatedBy: .init(id: lea, name: "server"))
        let x = opened(l, await owners())
        XCTAssertEqual(x.people.map(\.name), ["Juna", UNREADABLE])
        XCTAssertEqual(x.groups.map(\.name), ["Adler"])
        XCTAssertEqual(x.updatedBy.name, "Lina")
        let m = UebungModel(base: x)
        await m.save()
        XCTAssertEqual(m.err, errText(ApiError(status: 0, code: "unreadable")))
        XCTAssertFalse(StubURLProtocol.log.contains { $0.method == "PUT" })
    }

    func testAForbiddenListLeavesTheCopiesAndTheOthersOpen() async throws {
        unlock(); serve(sealed: true, forbidden: ["trainings", "calendar"])
        let o = await owners()
        XCTAssertTrue(o.trainings.isEmpty)
        XCTAssertEqual(o.people[lea], "Lina")
        let day = try await planDays("2027-10-04", "2027-10-04", o)[0]
        XCTAssertEqual(day.calendar.map(\.label), ["server Ferien"])
    }

    func testPlainNamesStayAsTheServerSendsThem() async throws {
        serve(sealed: false)
        let o = await owners()
        XCTAssertTrue(o.people.isEmpty && o.groups.isEmpty && o.trainings.isEmpty && o.facilities.isEmpty)
        let day = try await planDays("2027-10-04", "2027-10-04", o)[0]
        XCTAssertEqual(day.calendar.map(\.label), ["server Ferien"])
        XCTAssertEqual(day.absences.map(\.person.name), ["server Lina"])
    }

    /// A list the club has switched off answers 403 `feature_off`, which replaces the screen: it is never asked for.
    func testAnElementDoesNotAskForListsWhenTheFeatureIsOff() async {
        unlock(); serve(sealed: true)
        let answer = StubURLProtocol.handler!
        let detail = json(["element": ["id": 1, "title": "T", "levels": [String](), "groups": [String](), "criteria": [String](), "withdrawn": false], "hints": [String](), "lists": [["id": list, "name": "server", "kind": "list", "position": 1]]])
        StubURLProtocol.handler = { m, p, b in p.hasSuffix("/elements/1") ? .init(body: detail) : answer(m, p, b) }
        let model = ElementModel()
        await model.load(1)
        XCTAssertNotNil(model.detail, model.error)
        XCTAssertFalse(StubURLProtocol.log.contains { $0.path.hasSuffix("/element-lists") })
    }

    /// The server's order stays where nothing is sealed, also for a club that already has keys.
    func testAClubWithoutCiphertextKeepsTheServersOrder() async throws {
        unlock(); serve(sealed: false)
        let names = await peopleNames()
        XCTAssertTrue(names.isEmpty)
        let people = try await Api.call { try await Api.client.listPeople().ok.body.json }
        XCTAssertEqual(renamed(people, names).map(\.name), ["server Lina", "server Anna"])
    }

    /// Names of half the club would be shortened as if the other half did not exist.
    func testOneFailedPeopleListGivesNoNames() async {
        for list in ["people", "participants"] {
            unlock(); serve(sealed: true, forbidden: [list])
            let names = await peopleNames()
            XCTAssertTrue(names.isEmpty, list)
        }
    }

    func testAClubSwitchWhileTheListsLoadGivesNoNames() async throws {
        k.wantedClub = club
        unlock(); serve(sealed: true)
        let answer = StubURLProtocol.handler!
        StubURLProtocol.handler = { m, p, b in
            Thread.sleep(forTimeInterval: 0.2)
            return answer(m, p, b)
        }
        let load = Task { await owners() }
        var polls = 0
        while !StubURLProtocol.log.contains(where: { $0.path.hasSuffix("/people") }) {
            polls += 1
            if polls > 500 { return XCTFail("the people were never asked for") }
            try await Task.sleep(for: .milliseconds(10))
        }
        k.wantedClub = u(901)
        let o = await load.value
        XCTAssertTrue(o.people.isEmpty && o.groups.isEmpty && o.trainings.isEmpty)
    }

    func testAMalformedIdInsideAnEnvelopeIsUnreadableNotACrash() {
        unlock()
        let bad = ct(.listAssignees, list, #"{"groups":[],"people":["nope"]}"#)
        XCTAssertNil(assignees(bad, row: list, people: [], groups: [], Owners()))
    }

    /// Screens wait for the keys of the club in view, and only while somebody can still load them.
    func testNobodyWaitsForKeysWithoutAnAccount() async {
        k.wantedClub = club
        await k.clubLoaded() // returns at once: a locked or keyless account never loads any
    }
}
