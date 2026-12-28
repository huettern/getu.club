import XCTest
@testable import GeTu

/// Grade entry of `ContestModel` against stubbed answers: each grade alone, sealed before it is sent, a failed save keeps the text, a refresh never replaces a draft.
@MainActor
final class ContestModelTests: XCTestCase {
    private var saved: URLSession!
    private var savedKeys: KeyModel?
    private let k = KeyModel()
    private let club = u(900), cid = u(1), p1 = u(11), p2 = u(12), e1 = u(21), e2 = u(22), s1 = u(31)

    override func setUp() {
        saved = Api.session; savedKeys = KeyModel.current
        let c = URLSessionConfiguration.ephemeral; c.protocolClasses = [StubURLProtocol.self]
        Api.session = URLSession(configuration: c)
        StubURLProtocol.log = []; StubURLProtocol.handler = nil
        KeyModel.current = k
        k.setTestKeys(clubId: uuidBytes(club)!, scope: 1, epoch: 1, key: Keys.random(32))
        k.setTestKeys(clubId: uuidBytes(club)!, scope: 2, epoch: 1, key: Keys.random(32))
    }

    override func tearDown() { Api.session = saved; KeyModel.current = savedKeys; StubURLProtocol.handler = nil }

    private func model(scores1: [CScore] = []) -> ContestModel {
        ContestModel(CContest(id: cid, name: "Vereinsmeisterschaft", date: "2027-03-20", status: V.live, disciplines: ["RE", "BO"], entries: [
            CEntry(id: e1, personId: p1, category: "K3", disciplines: ["RE", "BO"], scores: scores1),
            CEntry(id: e2, personId: p2, category: "K3", disciplines: ["RE", "BO"], scores: []),
        ]))
    }

    private func json(_ o: Any) -> Data { try! JSONSerialization.data(withJSONObject: o) }
    private func put(_ sent: Data, _ d: String) -> StubURLProtocol.Reply {
        // The test host app's own start-up calls can reach the stub too; they have no body.
        guard let o = (try? JSONSerialization.jsonObject(with: sent)) as? [String: Any], let id = o["id"] as? String, let ct = o["valueCt"] as? String else { return .init(status: 500) }
        return .init(body: json(["id": id, "discipline": d, "valueCt": ct, "updatedAt": "2027-03-20T10:00:00.000Z"]))
    }
    private func serverContest(p2RE: Int?) -> Data {
        func sc(_ id: String, _ d: String, _ v: Int) -> [String: Any] { ["id": id, "discipline": d, "valueCt": k.seal(String(v), .contestScore, row: id)!, "updatedAt": "2027-03-20T10:00:00.000Z"] }
        return json(["id": cid, "packet": "getu", "nameCt": k.seal("Vereinsmeisterschaft", .contestName, row: cid)!, "date": "2027-03-20", "disciplines": ["RE", "BO"], "status": V.live, "updatedAt": "2027-03-20T10:00:00.000Z", "entries": [
            ["id": e1, "personId": p1, "categoryCt": k.seal("K3", .contestCategory, row: e1)!, "disciplines": ["RE", "BO"], "scores": [sc(s1, "RE", 900)]],
            ["id": e2, "personId": p2, "categoryCt": k.seal("K3", .contestCategory, row: e2)!, "disciplines": ["RE", "BO"], "scores": p2RE.map { [sc(u(32), "RE", $0)] } ?? []],
        ] as [[String: Any]]])
    }

    func testAGradeIsSealedAndSavedAlone() async throws {
        StubURLProtocol.handler = { _, _, b in self.put(b, "RE") }
        let m = model()
        m.edit(p1, "RE", "9,35")
        await m.commit(p1, "RE")
        XCTAssertEqual(1, StubURLProtocol.log.count)
        let r = StubURLProtocol.log[0]
        XCTAssertEqual("PUT", r.method); XCTAssertTrue(r.path.hasSuffix("/contests/\(cid)/entries/\(p1)/scores/RE"), r.path)
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: r.body) as? [String: Any]).compactMapValues { $0 as? String }
        XCTAssertTrue(String(decoding: r.body, as: UTF8.self).contains("\"expectedValueCt\":null"), "a new grade expects none")
        XCTAssertEqual("935", k.open(try XCTUnwrap(body["valueCt"]), .contestScore, row: try XCTUnwrap(body["id"])))
        XCTAssertNil(m.drafts[ContestModel.key(p1, "RE")])
        XCTAssertEqual(935, m.entry(p1)?.grade("RE")); XCTAssertEqual("9.35", m.text(p1, "RE"))
    }

    func testAFailedSaveKeepsTheTypedValueAndRetries() async {
        StubURLProtocol.handler = { _, _, _ in .init(status: 500, body: self.json(["code": "internal", "title": "x", "status": 500])) }
        let m = model()
        m.edit(p1, "RE", "9.35"); await m.commit(p1, "RE")
        XCTAssertEqual(GradeDraft(text: "9.35", state: .failed), m.drafts[ContestModel.key(p1, "RE")])
        XCTAssertNil(m.entry(p1)?.grade("RE"))
        StubURLProtocol.handler = { _, _, b in self.put(b, "RE") }
        await m.commit(p1, "RE")
        XCTAssertTrue(m.drafts.isEmpty); XCTAssertEqual(935, m.entry(p1)?.grade("RE"))
    }

    func testAGradeOutOfRangeIsNotSent() async {
        let m = model()
        for t in ["10.01", "abc", "1001"] { m.edit(p1, "RE", t); await m.commit(p1, "RE"); XCTAssertEqual(GradeDraft(text: t, state: .bad), m.drafts[ContestModel.key(p1, "RE")], t) }
        XCTAssertTrue(StubURLProtocol.log.isEmpty)
    }

    func testAnEmptyFieldClearsTheStoredGrade() async {
        StubURLProtocol.handler = { _, _, _ in .init(status: 204) }
        let m = model(scores1: [CScore(id: s1, discipline: "RE", value: 900)])
        m.edit(p1, "RE", ""); await m.commit(p1, "RE")
        XCTAssertEqual("DELETE", StubURLProtocol.log[0].method)
        XCTAssertNil(m.entry(p1)?.grade("RE")); XCTAssertTrue(m.drafts.isEmpty)
    }

    func testAnUnchangedGradeSendsNothing() async {
        let m = model(scores1: [CScore(id: s1, discipline: "RE", value: 900)])
        m.edit(p1, "RE", "900"); await m.commit(p1, "RE")
        XCTAssertTrue(StubURLProtocol.log.isEmpty); XCTAssertTrue(m.drafts.isEmpty)
    }

    func testTheRefreshNeverReplacesAGradeBeingTyped() async {
        // bodies are built here: the stub answers on another thread
        let body = serverContest(p2RE: 910), fail = json(["code": "internal", "title": "x", "status": 500])
        StubURLProtocol.handler = { _, _, _ in .init(headers: ["ETag": "\"1\""], body: body) }
        let m = model(scores1: [CScore(id: s1, discipline: "RE", value: 900)])
        m.edit(p1, "RE", "9.5")  // typed, not saved
        await m.refresh()
        XCTAssertEqual("9.5", m.text(p1, "RE"))
        XCTAssertEqual("9.10", m.text(p2, "RE")) // somebody else's grade arrives
        // a grade that failed to save stays too
        StubURLProtocol.handler = { method, _, _ in method == "PUT" ? .init(status: 500, body: fail) : .init(body: body) }
        m.edit(p2, "RE", "9.2"); await m.commit(p2, "RE"); await m.refresh()
        XCTAssertEqual("9.20", m.text(p2, "RE"))
    }

    // The save cases of apps/web/src/gradeSave.test.ts.

    private func sentIds() -> [String] { StubURLProtocol.log.compactMap { sentBody($0.body)["id"] } }
    private nonisolated func sentBody(_ b: Data) -> [String: String] { ((try? JSONSerialization.jsonObject(with: b)) as? [String: Any] ?? [:]).compactMapValues { $0 as? String } }
    private func row(_ id: String, _ ct: String) -> [String: Any] { ["id": id, "discipline": "RE", "valueCt": ct, "updatedAt": "2027-03-20T10:00:00.000Z"] }
    private func stale(_ current: [String: Any]?) -> StubURLProtocol.Reply { .init(status: 409, body: json(["code": "list_stale", "title": "x", "status": 409, "current": current.map { $0 as Any } ?? NSNull()])) }
    private var fail: StubURLProtocol.Reply { .init(status: 500, body: json(["code": "internal", "title": "x", "status": 500])) }
    private func stored(_ value: Int, _ id: String) -> CScore { CScore(id: id, discipline: "RE", value: value, valueCt: k.seal(String(value), .contestScore, row: id)!) }

    func testACorrectionGoesAfterTheSaveUnderWayUnderTheSameId() async throws {
        StubURLProtocol.handler = { _, _, b in Thread.sleep(forTimeInterval: 0.3); return self.put(b, "RE") }
        let m = model()
        m.edit(p1, "RE", "935")
        let first = Task { await m.commit(p1, "RE") }
        try await Task.sleep(for: .milliseconds(100))
        m.edit(p1, "RE", "945")
        await m.commit(p1, "RE"); await first.value
        XCTAssertEqual(2, sentIds().count); XCTAssertEqual(1, Set(sentIds()).count)
        XCTAssertEqual(945, m.entry(p1)?.grade("RE")); XCTAssertTrue(m.drafts.isEmpty)
    }

    func testLeavingTheFieldAgainDoesNotResendButLeavingTheScreenDoesUnderTheSameId() async {
        let fail = json(["code": "internal", "title": "x", "status": 500])
        StubURLProtocol.handler = { _, _, _ in .init(status: 500, body: fail) }
        let m = model()
        m.edit(p1, "RE", "935"); await m.leaveField(p1, "RE"); await m.leaveField(p1, "RE")
        XCTAssertEqual(1, StubURLProtocol.log.count)
        StubURLProtocol.handler = { _, _, b in self.put(b, "RE") }
        await m.commitAll()
        XCTAssertEqual(2, sentIds().count); XCTAssertEqual(1, Set(sentIds()).count)
        XCTAssertTrue(m.drafts.isEmpty)
    }

    func testAFocusedFieldNobodyEditedSendsNothingAfterARefresh() async {
        let body = serverContest(p2RE: 910)
        StubURLProtocol.handler = { _, _, _ in .init(body: body) }
        let m = model()
        m.edit(p2, "RE", m.text(p2, "RE"))
        await m.refresh()
        m.edit(p2, "RE", m.text(p2, "RE"))
        await m.leaveField(p2, "RE"); await m.commitAll()
        XCTAssertEqual(["GET"], StubURLProtocol.log.map(\.method)); XCTAssertEqual(910, m.entry(p2)?.grade("RE"))
    }

    func testDiscardedGradesAreNotSent() async throws {
        StubURLProtocol.handler = { _, _, b in Thread.sleep(forTimeInterval: 0.3); return self.put(b, "RE") }
        let m = model()
        m.edit(p1, "RE", "935")
        let first = Task { await m.commit(p1, "RE") }
        try await Task.sleep(for: .milliseconds(100))
        m.edit(p1, "RE", "945")
        let second = Task { await m.commit(p1, "RE") }
        m.drafts = [:]
        await first.value; await second.value
        XCTAssertEqual(1, StubURLProtocol.log.count)
    }

    func testAGradeTypedAfterADiscardIsADraftAgain() async {
        StubURLProtocol.handler = { _, _, b in self.put(b, "RE") }
        let m = model()
        m.edit(p1, "RE", "935"); m.drafts = [:]
        m.edit(p1, "RE", "945"); await m.commitAll()
        XCTAssertEqual(945, m.entry(p1)?.grade("RE"))
    }

    func testTheEnvelopeTheUserSawIsExpectedAndARetrySendsTheSameOne() async {
        let seen = stored(900, s1)
        let m = model(scores1: [seen])
        m.edit(p1, "RE", "8.00")
        m.contest.entries[0].scores = [stored(950, s1)] // a refresh
        StubURLProtocol.handler = { _, _, _ in self.fail }
        await m.commit(p1, "RE"); await m.commit(p1, "RE")
        let bodies = StubURLProtocol.log.map { sentBody($0.body) }
        XCTAssertEqual(2, bodies.count)
        XCTAssertEqual([seen.valueCt!, seen.valueCt!], bodies.map { $0["expectedValueCt"] })
        XCTAssertEqual(bodies[0], bodies[1])
    }

    func testANewerGradeIsShownAndOverwrittenOnlyWhenTheUserSaysSo() async {
        let seen = stored(900, s1), theirs = stored(950, s1), key = ContestModel.key(p1, "RE")
        let m = model(scores1: [seen])
        let conflict = stale(row(s1, theirs.valueCt!))
        StubURLProtocol.handler = { _, _, _ in conflict }
        m.edit(p1, "RE", "8.00"); await m.commit(p1, "RE")
        XCTAssertEqual(Theirs(score: theirs), m.drafts[key]?.theirs)
        XCTAssertEqual("8.00", m.text(p1, "RE"))
        await m.leaveField(p1, "RE"); await m.commitAll() // leaving the screen sends nothing over theirs
        XCTAssertEqual(seen.valueCt, sentBody(StubURLProtocol.log.last!.body)["expectedValueCt"])
        XCTAssertTrue(m.drafts[key] != nil)
        StubURLProtocol.handler = { _, _, b in self.put(b, "RE") }
        await m.keepMine(p1, "RE")
        XCTAssertEqual(theirs.valueCt, sentBody(StubURLProtocol.log.last!.body)["expectedValueCt"])
        XCTAssertEqual(800, m.entry(p1)?.grade("RE")); XCTAssertTrue(m.drafts.isEmpty)
        let gone = stale(nil)
        StubURLProtocol.handler = { _, _, _ in gone }
        m.edit(p1, "RE", "7.00"); await m.commit(p1, "RE")
        XCTAssertEqual(Theirs(score: nil), m.drafts[key]?.theirs)
        m.keepTheirs(p1, "RE")
        XCTAssertTrue(m.drafts.isEmpty); XCTAssertNil(m.entry(p1)?.grade("RE"))
    }

    func testAStoredGradeThatDoesNotOpenIsNotOfferedForOverwriting() async {
        let conflict = stale(row(s1, "AAAA")), m = model()
        StubURLProtocol.handler = { _, _, _ in conflict }
        m.edit(p1, "RE", "8.00"); await m.commit(p1, "RE")
        await m.keepMine(p1, "RE")
        XCTAssertEqual(true, m.drafts[ContestModel.key(p1, "RE")]?.theirs?.unreadable)
        XCTAssertEqual(1, StubURLProtocol.log.count)
    }

    func testOurOwnSaveWhoseAnswerWasLostIsTakenForOurs() async {
        let m = model()
        StubURLProtocol.handler = { _, _, _ in self.fail }
        m.edit(p1, "RE", "935"); await m.commit(p1, "RE")
        let first = sentBody(StubURLProtocol.log[0].body)
        let conflict = stale(row(first["id"]!, first["valueCt"]!))
        StubURLProtocol.handler = { _, _, b in self.sentBody(b)["expectedValueCt"] == nil ? conflict : self.put(b, "RE") }
        m.edit(p1, "RE", "945"); await m.commit(p1, "RE")
        XCTAssertEqual(first["valueCt"], sentBody(StubURLProtocol.log.last!.body)["expectedValueCt"])
        XCTAssertEqual(945, m.entry(p1)?.grade("RE")); XCTAssertTrue(m.drafts.isEmpty)
    }

    func testAFirstGradeWhoseAnswerWasLostIsClearedUnderItsOwnEnvelope() async {
        let m = model()
        StubURLProtocol.handler = { _, _, _ in self.fail }
        m.edit(p1, "RE", "935"); await m.commit(p1, "RE")
        let ct = sentBody(StubURLProtocol.log[0].body)["valueCt"]!
        StubURLProtocol.handler = { _, _, _ in .init(status: 204) }
        m.edit(p1, "RE", ""); await m.commit(p1, "RE")
        XCTAssertEqual("DELETE", StubURLProtocol.log.last?.method)
        XCTAssertEqual(ct, StubURLProtocol.queries.last?.removingPercentEncoding?.replacingOccurrences(of: "expectedValueCt=", with: ""))
        XCTAssertTrue(m.drafts.isEmpty)
        m.edit(p1, "RE", ""); await m.commit(p1, "RE")
        XCTAssertEqual(2, StubURLProtocol.log.count)
    }

    func testTheContestKeepsItsDraftsAfterTheScreenIsLeft() {
        let contests = ContestsModel()
        contests.model(cid).drafts[ContestModel.key(p1, "RE")] = GradeDraft(text: "9.35", state: .failed)
        XCTAssertEqual("9.35", contests.model(cid).text(p1, "RE")); XCTAssertTrue(contests.unsavedGrades)
    }
}
