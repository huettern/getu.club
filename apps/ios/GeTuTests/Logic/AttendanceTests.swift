import XCTest
@testable import GeTu

// The cases of apps/android/app/src/test/java/ch/getu/app/logic/AttendanceTest.kt (ids are the names themselves instead of name-based UUIDs).
final class AttendanceTests: XCTestCase {
    typealias Member = AttGroup.membersPayloadPayload

    private func grp(_ id: String, _ ms: [Member] = [], empty: Bool = false, skipped: Bool = false, leaders: [String] = [], prefilled: Bool = false, openSlots: Int = 0, startTime: String? = "18:00", sessionId: String? = nil, readOnly: Bool = false) -> AttGroup {
        AttGroup(
            leaders: leaders.map { .init(id: $0, name: $0, function: "leiter") }, leadersPrefilled: prefilled, openSlots: openSlots,
            group: .init(id: id, name: id, level: "", training: .init(id: "t", name: "T")), sessionId: sessionId, readOnly: readOnly, startTime: startTime, endTime: nil, mine: false, recordedBy: nil, recordedAt: nil, empty: empty, skipped: skipped, members: ms
        )
    }
    private func pk(_ g: String, _ id: String) -> String { "\(g)|\(id)" }
    private func m(_ id: String, _ present: Bool, _ moved: Bool = false) -> Member { .init(id: id, name: id, present: present, moved: moved) }

    private lazy var loaded = [grp("g1", [m("a", true), m("b", false), m("c", false)]), grp("g2", [m("d", true), m("e", false), m("m", true, true)])]

    func testAlleWithoutA() {
        var out = m("a", false), maybe = m("b", false), moved = m("d", false, true)
        out.absence = V.A; maybe.absence = V.E; moved.absence = V.A
        let ms = [out, maybe, m("c", false), moved]
        XCTAssertEqual(["b", "c"], allTargets(ms).map(\.id))
        XCTAssertEqual("1 abgemeldet, 1 eventuell. «Alle» lässt Abgemeldete aus.", absenceLine(ms))
        XCTAssertEqual("1 eventuell.", absenceLine([maybe]))
        XCTAssertEqual("", absenceLine([m("c", false)]))
        XCTAssertNil(absenceWord("X"))
        XCTAssertFalse(allMarked([out]) { _ in false }) // everybody announced absent, nobody there: «Alle»
        XCTAssertTrue(allMarked([out]) { _ in true })
        XCTAssertTrue(allMarked(ms) { ["b", "c"].contains($0) })
        XCTAssertFalse(allMarked(ms) { $0 == "b" })
    }

    func testDiffPerGroupUnchangedGroupsOmitted() {
        var p = presentIds(loaded)
        XCTAssertEqual([], attendanceDiff(loaded, p))
        p.insert(pk("g1", "b")); p.remove(pk("g1", "a"))
        XCTAssertEqual([GroupDiff(groupId: "g1", added: ["b"], removed: ["a"])], attendanceDiff(loaded, p))
        XCTAssertEqual(2, changeCount(attendanceDiff(loaded, p)))
    }

    func testMovedMembersAreIgnored() {
        var p = presentIds(loaded)
        p.remove(pk("g2", "m"))
        XCTAssertEqual([], attendanceDiff(loaded, p))
    }

    func testNoTrainingMarksAGroupWithNobodyPresentOnce() {
        let l = [grp("g1", [m("a", false), m("b", false)]), grp("g2", [m("d", false)], empty: true), grp("g3", [m("e", true)])]
        var p = presentIds(l)
        let empties: Set = ["g1", "g2", "g3"]
        XCTAssertEqual([GroupDiff(groupId: "g1", added: [], removed: [], empty: true)], attendanceDiff(l, p, empties)) // g2 already saved empty, g3 has someone present
        XCTAssertEqual(1, changeCount(attendanceDiff(l, p, empties)))
        p.insert(pk("g1", "a"))
        XCTAssertEqual([GroupDiff(groupId: "g1", added: ["a"], removed: [])], attendanceDiff(l, p, empties)) // names win over the mark
        var q = presentIds(l)
        q.remove(pk("g3", "e"))
        XCTAssertEqual([GroupDiff(groupId: "g1", added: [], removed: [], empty: true), GroupDiff(groupId: "g3", added: [], removed: ["e"], empty: true)], attendanceDiff(l, q, empties))
    }

    func testLeitungOnlyAnEditedListOrAPerGroupConfirmedPlanIsSentThePlanAloneNever() {
        let l = [grp("g1", [m("a", false)], leaders: ["x", "y"]), grp("g2", [m("d", false)], leaders: ["p"], prefilled: true), grp("g3", [m("e", false)], leaders: ["q"], prefilled: true)]
        var p = presentIds(l)
        XCTAssertEqual([], attendanceDiff(Array(l.prefix(1)), p, [], ["g1": ["y", "x"]])) // same people, other order: no change
        XCTAssertEqual([GroupDiff(groupId: "g1", added: [], removed: [], leaders: ["x"])], attendanceDiff(Array(l.prefix(1)), p, [], ["g1": ["x"]]))
        XCTAssertEqual([GroupDiff(groupId: "g1", added: [], removed: [], leaders: [])], attendanceDiff(Array(l.prefix(1)), p, [], ["g1": []])) // clearing a saved list
        p.insert(pk("g2", "d"))
        XCTAssertEqual([GroupDiff(groupId: "g2", added: ["d"], removed: [])], attendanceDiff(l, p)) // g2 prefilled: names only, no Leitung; g3 nothing
        XCTAssertEqual([], attendanceDiff(Array(l.suffix(1)), []))
        XCTAssertEqual([GroupDiff(groupId: "g3", added: [], removed: [], leaders: ["q"])], attendanceDiff(Array(l.suffix(1)), [], [], ["g3": ["q"]])) // «Leitung bestätigen»
        XCTAssertEqual(2, changeCount(attendanceDiff(l, p, [], ["g3": ["q"]])))
        XCTAssertEqual([GroupDiff(groupId: "g4", added: ["f"], removed: [])], attendanceDiff([grp("g4", [m("f", false)], prefilled: true, openSlots: 1)], [pk("g4", "f")])) // only open slots: nothing to confirm
    }

    func testTwoSessionsOfOneGroupToggleIndependentlyAndTheSaveNamesTheSession() {
        let l = [grp("g1", [m("a", false)], startTime: "17:00", sessionId: "s1"), grp("g1", [m("a", false)], startTime: "19:00", sessionId: "s2")]
        var p = presentIds(l)
        p.insert(presentKey(l[1], "a"))
        XCTAssertEqual([GroupDiff(groupId: "g1", sessionId: "s2", added: ["a"], removed: [])], attendanceDiff(l, p))
        XCTAssertEqual(["g1:s1", "g1:s2"], l.map(\.entryKey))
        // «Kein Training» is per card, too
        XCTAssertEqual([GroupDiff(groupId: "g1", sessionId: "s1", added: [], removed: [], empty: true)], attendanceDiff(l, presentIds(l), ["g1:s1"]))
    }

    func testReadOnlyCardsAreNeverInTheDiff() {
        let l = [grp("g1", [m("a", false)], startTime: nil, readOnly: true)]
        XCTAssertEqual([], attendanceDiff(l, [pk("g1", "a")], ["g1"], ["g1": ["x"]], ["g1"]))
    }

    func testDauerFollowsTheTaetigkeit() {
        XCTAssertNil(durationFor(V.Training, 90))
        XCTAssertNil(durationFor(V.Lagertag, 240))
        XCTAssertEqual([240, 240, 300], [nil, 180, 300].map { durationFor(V.Trainingstag, $0) })
        XCTAssertEqual([nil, nil, 180], [nil, 45, 180].map { durationFor(V.Wettkampf, $0) })
        XCTAssertEqual(["240 Min. · 4 Std.", "180 Min. · 3 Std.", "90 Min. · 1,5 Std."], [240, 180, 90].map(durationLabel))
    }

    func testLineUnderLeitung() {
        XCTAssertEqual("Aus Plan", leaderStatus(grp("g", leaders: ["x"], prefilled: true)))
        XCTAssertEqual("Leitung offen", leaderStatus(grp("g", leaders: ["x"], prefilled: true, openSlots: 1)))
        XCTAssertEqual("2 Leitungen offen", leaderStatus(grp("g", openSlots: 2)))
        XCTAssertEqual("Gespeichert", leaderStatus(grp("g", leaders: ["x"])))
        XCTAssertEqual("", leaderStatus(grp("g", startTime: nil)))
    }

    func testFahrtenCardEverybodyWhoLeadsAGroupOnceWithTheGroups() {
        let gs = [grp("Tu 3"), grp("Ti 3", leaders: ["reto"])]
        let names = ["marco": "Marco", "timo": "Timo", "reto": "Reto"]
        XCTAssertEqual(
            [FahrtRow(id: "marco", name: "Marco", groups: "Tu 3, Ti 3"), FahrtRow(id: "reto", name: "Reto", groups: "Ti 3"), FahrtRow(id: "timo", name: "Timo", groups: "Tu 3")],
            fahrtRows(gs, ["Tu 3": ["timo", "marco"], "Ti 3": ["reto", "marco"]], names)
        )
        XCTAssertEqual(["reto"], fahrtRows(gs, [:], names).map(\.id)) // saved leaders when nothing was edited
    }

    func testGroupsStillToRecord() {
        let rec = grp("g")
        XCTAssertTrue(needsRecording(rec, false))
        XCTAssertFalse(needsRecording(rec, true)) // edited here, unsaved
        var noPlan = rec; noPlan.startTime = nil
        XCTAssertFalse(needsRecording(noPlan, false)) // no plan that day
    }

    func testCalendarDayStateMonthGridMonthNames() {
        let d = { (open: Int) in CalDay(date: "2026-11-10", planned: 2, open: open, recorded: 2 - open) }
        XCTAssertEqual([.none, .open, .tracked, .planned], [dayState(nil, "2026-11-10", "2026-11-20"), dayState(d(1), "2026-11-10", "2026-11-20"), dayState(d(0), "2026-11-10", "2026-11-20"), dayState(d(2), "2026-11-25", "2026-11-20")])
        let g = monthGrid("2026-11") // 1 Nov 2026 is a Sunday
        XCTAssertEqual(36, g.count)
        XCTAssertTrue(g.prefix(6).allSatisfy { $0 == nil })
        XCTAssertEqual("2026-11-01", g[6]); XCTAssertEqual("2026-11-30", g.last!)
        XCTAssertEqual("2027-01", addMonths("2026-12", 1))
        XCTAssertEqual("2025-12", addMonths("2026-01", -1))
        XCTAssertEqual("November 2026", monthLabel("2026-11"))
    }

    func testSaveSummarySaysWhatIsWritten() {
        let l = [grp("Ti 4", [m("a", false), m("b", true)], leaders: ["x", "y"], prefilled: true), grp("Tu 1", [m("c", false)], leaders: ["z"])]
        var p = presentIds(l)
        XCTAssertEqual("Keine Änderungen", saveSummary(l, attendanceDiff(l, p), false, false)) // the plan alone is nothing to save
        XCTAssertEqual("Ti 4: Leitung bei 1 Gruppe", saveSummary(l, attendanceDiff(l, p, [], ["Ti 4": ["x", "y"]]), false, false))
        p.insert(pk("Ti 4", "a")); p.insert(pk("Tu 1", "c"))
        XCTAssertEqual("2 anwesend", saveSummary(l, attendanceDiff(l, p), false, false))
        XCTAssertEqual("Tu 1: 1 anwesend · Leitung bei 1 Gruppe · Tätigkeit · Fahrten", saveSummary(Array(l.dropFirst()), attendanceDiff(Array(l.dropFirst()), p, [], ["Tu 1": []]), true, true))
        XCTAssertEqual("Keine Änderungen", saveSummary(l, [], false, false))
        var q = presentIds(l)
        XCTAssertFalse(hasEdits(attendanceDiff(l, q), false, false)) // the plan alone is no edit
        XCTAssertEqual([true, true], [hasEdits(attendanceDiff(l, q), true, false), hasEdits(attendanceDiff(l, q), false, true)])
        q.insert(pk("Ti 4", "a"))
        XCTAssertTrue(hasEdits(attendanceDiff(l, q), false, false))
        XCTAssertTrue(hasEdits(attendanceDiff(Array(l.dropFirst()), presentIds(l), [], ["Tu 1": []]), false, false)) // an edited Leitung
        XCTAssertTrue(hasEdits(attendanceDiff(l, q, [], ["Ti 4": ["x", "y"]]), false, false)) // a confirmed plan Leitung is the user's action
    }

    func testGroupStatusOneLineNeverNextToTheKeinTrainingAction() {
        XCTAssertEqual(GroupStatus(tone: .done, text: "✓ Erfasst: 5 von 8 da", action: false), groupStatus(true, false, 5, 8, false, false))
        XCTAssertEqual(GroupStatus(tone: .empty, text: "Kein Training / niemand da", action: false), groupStatus(true, true, 0, 8, false, false))
        XCTAssertEqual(GroupStatus(tone: .none, text: "", action: true), groupStatus(true, false, 0, 8, false, false)) // saved with nobody and not marked empty: names not recorded
        XCTAssertEqual(GroupStatus(tone: .need, text: "", action: true), groupStatus(false, false, 0, 8, false, true))
        XCTAssertEqual(GroupStatus(tone: .none, text: "", action: true), groupStatus(false, false, 0, 8, false, false))
        XCTAssertEqual(GroupStatus(tone: .empty, text: "Kein Training / niemand da", action: false), groupStatus(true, true, 0, 8, true, false)) // an unsaved Leitung change does not hide it
        XCTAssertEqual(GroupStatus(tone: .changed, text: "3 von 8 da · noch nicht gespeichert", action: false), groupStatus(true, false, 3, 8, true, false))
    }

    func testNichtErfasstIsSentOnceAndNeverWithNames() {
        let l = [grp("g1", [m("a", false)]), grp("g2", [m("d", false)], skipped: true), grp("g3", [m("e", true)])]
        let p = presentIds(l), skips: Set = ["g1", "g2", "g3"]
        XCTAssertEqual([GroupDiff(groupId: "g1", added: [], removed: [], skipped: true)], attendanceDiff(l, p, [], [:], skips)) // g2 already saved, g3 has someone present
        XCTAssertEqual(1, changeCount(attendanceDiff(l, p, [], [:], skips)))
        XCTAssertEqual("g1: Nicht erfasst", saveSummary(l, attendanceDiff(l, p, [], [:], ["g1"]), false, false))
        XCTAssertEqual(GroupStatus(tone: .empty, text: "Nicht erfasst: Training fand statt", action: false), groupStatus(true, false, 0, 8, false, false, true))
        XCTAssertEqual(GroupStatus(tone: .done, text: "✓ Erfasst: 2 von 8 da", action: false), groupStatus(true, false, 2, 8, false, false, true)) // names win
    }

    func testChangeLogInPlainLanguage() {
        let lea = Schemas.PersonRef(id: "u", name: "x"), tu1 = Schemas.PersonRef(id: "g1", name: "Tu 1")
        func e(_ group: Schemas.PersonRef? = tu1, kind: String? = V.group, present: Int? = nil, empty: Bool? = nil, skipped: Bool? = nil, leaderIds: [String]? = nil, driverIds: [String]? = nil, acting: String? = nil) -> AttLog {
            AttLog(at: Date(timeIntervalSince1970: 1_780_000_000), by: lea, actingPersonId: acting, group: group, text: "anderer Text", entryKind: kind, present: present, leaderIds: leaderIds, driverIds: driverIds, empty: empty, skipped: skipped)
        }
        func s(_ e: AttLog) -> String { logSentence(e) { ["u": "Lea Muster", "m": "Marco", "t": "Timo"][$0] ?? "gelöschte Person" } }
        XCTAssertEqual("Lea Muster hat Tu 1 erfasst: 12 anwesend", s(e(present: 12)))
        XCTAssertEqual("Lea Muster hat die Erfassung von Tu 1 aufgehoben", s(e(present: 0, empty: false, skipped: false)))
        XCTAssertEqual("Lea Muster hat Tu 1 als «Kein Training» erfasst; Lea Muster hat die Leitung von Tu 1 auf Marco, Timo gesetzt", s(e(present: 0, empty: true, leaderIds: ["t", "m"])))
        XCTAssertEqual("Lea Muster hat die Leitung von Tu 1 entfernt", s(e(leaderIds: [])))
        XCTAssertEqual("Fahrt: keine Fahrt erfasst", s(e(nil, kind: V.drivers, driverIds: [])))
        XCTAssertEqual("Fahrt: gelöschte Person, Timo", s(e(nil, kind: V.drivers, driverIds: ["t", "gone"])))
        XCTAssertEqual("Lea Muster hat gelöschte Gruppe erfasst: 1 anwesend", s(e(nil, present: 1)))
        XCTAssertEqual("Lea Muster hat Tu 1 gespeichert", s(e()))
        XCTAssertEqual("Lea Muster als Marco hat Tu 1 erfasst: 3 anwesend", s(e(present: 3, acting: "m")))
        XCTAssertEqual("Lea Muster hat Tu 1 als «Nicht erfasst» markiert", s(e(present: 0, skipped: true)))
    }

    func testRelativeTimeAndOpenCountOfADay() {
        XCTAssertEqual(["gerade eben", "vor 5 Min.", "vor 6 Std.", "vor 2 Tg."], [relTime(10_000), relTime(5 * 60_000), relTime(6 * 3_600_000), relTime(50 * 3_600_000)])
        let d = { (open: Int) in CalDay(date: "2026-11-10", planned: 8, open: open, recorded: 8 - open) }
        XCTAssertEqual(["", "2 offen", ""], [openLabel(nil), openLabel(d(2)), openLabel(d(0))])
        // «Nur meine Gruppen»: openMine counts, an older server without it falls back to open
        let mine = CalDay(date: "2026-11-10", planned: 8, open: 5, recorded: 3, openMine: 1)
        var noMine = mine; noMine.openMine = nil
        XCTAssertEqual([5, 1, 5], [dayFor(mine, false)!.open, dayFor(mine, true)!.open, dayFor(noMine, true)!.open])
        XCTAssertNil(dayFor(nil, true))
        XCTAssertEqual("1 offen", openLabel(dayFor(mine, true)))
        var pm = mine; pm.plannedMine = 3
        XCTAssertEqual("1 offen", openLabel(dayFor(pm, true)))
        XCTAssertEqual("1 offen", openLabel(dayFor(mine, true))) // an older server without plannedMine
        pm.plannedMine = 0
        XCTAssertNil(dayFor(pm, true)) // none of my groups: no day
    }

    private func cd(_ date: String, _ planned: Int = 1, _ open: Int = 0) -> CalDay { CalDay(date: date, planned: planned, open: open, recorded: planned - open) }

    func testDefaultDateTodayWithTrainingElseLatestOpenDayElseToday() {
        XCTAssertEqual("2026-11-28", defaultDate([cd("2026-11-26", 2, 0), cd("2026-11-28", 2, 2)], "2026-11-28"))
        XCTAssertEqual("2026-11-26", defaultDate([cd("2026-11-24", 2, 1), cd("2026-11-26", 2, 2), cd("2026-11-25", 2, 0)], "2026-11-28"))
        XCTAssertEqual("2026-11-28", defaultDate([cd("2026-11-26", 2, 0)], "2026-11-28"))
        XCTAssertEqual("2026-11-28", defaultDate([], "2026-11-28"))
    }

    func testNearestTrainingClosestDayUpToMaxTieGoesEarlier() {
        XCTAssertEqual("2026-11-26", nearestTraining([cd("2026-11-24"), cd("2026-11-26")], "2026-11-28", "2026-11-28"))
        XCTAssertEqual("2026-11-26", nearestTraining([cd("2026-11-26"), cd("2026-11-30")], "2026-11-28", "2026-11-28"))
        XCTAssertEqual("2026-11-24", nearestTraining([cd("2026-11-24"), cd("2026-11-28", 0), cd("2026-11-30")], "2026-11-28", "2026-11-29"))
        XCTAssertNil(nearestTraining([], "2026-11-28", "2026-11-28"))
    }

    /// The same cases as in SerializerTest of apps/android: a field the save leaves out keeps the saved value.
    func testAttendanceRequestHoldsOnlyWhatChanged() throws {
        let day = AttendanceDay(date: "2026-11-25", kind: V.Training, recorded: false, drivers: [], groups: [], log: [])
        var contest = day
        contest.kind = V.Wettkampf; contest.durationMin = 90; contest.drivers = [.init(id: "d", name: "Reto")]
        func sent(_ l: AttendanceDay, _ kind: AttendanceKind? = nil, _ duration: Int?? = nil, _ driving: [String]? = nil) throws -> NSDictionary {
            let b = saveRequest(l, kind ?? l.kind, duration ?? l.durationMin, driving ?? l.drivers.map(\.id), [])
            return try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(b)) as? NSDictionary)
        }
        let none: [String] = []
        XCTAssertEqual(try sent(day), ["groups": none])
        XCTAssertEqual(try sent(contest), ["groups": none])
        XCTAssertEqual(try sent(day, V.Trainingstag, 240), ["groups": none, "kind": "Trainingstag", "durationMin": 240])
        XCTAssertEqual(try sent(contest, nil, 120), ["groups": none, "kind": "Wettkampf", "durationMin": 120])
        XCTAssertEqual(try sent(contest, nil, .some(nil)), ["groups": none, "kind": "Wettkampf"]) // no `durationMin` beside a kind: none
        XCTAssertEqual(try sent(contest, nil, nil, []), ["groups": none, "drivers": none]) // also a driver whose Leitung was removed
        XCTAssertEqual(try sent(contest, V.Training, .some(nil), []), ["groups": none, "kind": "Training", "drivers": none])
        XCTAssertEqual(try sent(day, V.Wettkampf, 90), ["groups": none, "kind": "Wettkampf", "durationMin": 90])
    }

    @MainActor func testRefreshKeepsPendingEdits() async {
        let model = AnwesendModel(loaded: AttendanceDay(date: "2026-11-25", kind: V.Training, recorded: false, drivers: [], groups: [grp("g1", [m("a", false)])], log: []))
        model.toggle(model.loaded!.groups[0], "a")
        XCTAssertTrue(model.edits)
        await model.refresh() // returns before any request while edits are pending
        XCTAssertTrue(model.present.contains(pk("g1", "a")))
        XCTAssertFalse(model.loading)
    }

    /// A new leader's function is sealed from the covering course's function, else from the person's own.
    @MainActor func testLeaderFunctionSealedFromCourseOverCoachFunction() throws {
        let saved = KeyModel.current; defer { KeyModel.current = saved }
        let k = KeyModel(); KeyModel.current = k
        let key = Keys.random(32), club = newId(), course = newId(), lea = newId(), mia = newId()
        k.setTestKeys(clubId: uuidBytes(club)!, scope: 2, epoch: 1, key: key)
        var g = grp("g1", [m("a", false)], prefilled: true)
        g.courseFunctions = [.init(personId: lea, rowId: course, function: "hilfsleiter", functionCt: k.seal("hilfsleiter", .courseFunction, row: course))]
        let day = AttendanceDay(date: "2026-11-25", kind: V.Training, recorded: false, drivers: [], groups: [g], log: [])
        let out = try sealedGroups(day, [GroupDiff(groupId: "g1", added: [], removed: [], leaders: [lea, mia])], k, functions: [lea: "leiter", mia: "leiter"])
        let fns = try XCTUnwrap(out[0].leaderFunctions)
        XCTAssertEqual(k.open(fns[0].functionCt, .leaderFunction, row: fns[0].rowId), "hilfsleiter")
        XCTAssertEqual(k.open(fns[1].functionCt, .leaderFunction, row: fns[1].rowId), "leiter")
    }

    /// ADR 0020 «Before the contract release»: an entry left with nobody says so with `presentCount` 0 and names the row it read.
    @MainActor func testAClearedEntrySendsCountZero() throws {
        let saved = KeyModel.current; defer { KeyModel.current = saved }
        let k = KeyModel(); KeyModel.current = k
        k.setTestKeys(clubId: uuidBytes(newId())!, scope: 2, epoch: 1, key: Keys.random(32))
        let a = newId()
        var g = grp("g1")
        g.rowId = newId(); g.recordedAt = Date(timeIntervalSince1970: 0)
        g.members = [m(a, true)]; g.presentCt = k.seal(Fields.canonicalList([a]), .present, row: g.rowId!)
        let day = AttendanceDay(date: "2026-11-25", kind: V.Training, recorded: true, drivers: [], groups: [g], log: [])
        let out = try sealedGroups(day, [GroupDiff(groupId: "g1", added: [], removed: [a])], k)
        XCTAssertEqual(out[0].presentCount, 0)
        XCTAssertNil(out[0].presentCt)
        XCTAssertEqual(out[0].rowId, g.rowId)
        XCTAssertEqual(out[0].recordedAt, g.recordedAt)
        XCTAssertEqual(out[0].removed, [a])
    }

    @MainActor func testADayShowsMovedPeopleAndDropsDeletedOnes() {
        let saved = KeyModel.current; defer { KeyModel.current = saved }
        let k = KeyModel(); KeyModel.current = k
        k.setTestKeys(clubId: uuidBytes(newId())!, scope: 2, epoch: 1, key: Keys.random(32))
        let home = newId(), guest = newId(), gone = newId(), row = newId()
        var g = grp("g1", [.init(id: home, name: "", present: false)])
        g.rowId = row; g.presentCt = k.seal(Fields.canonicalList([home, guest, gone]), .present, row: row)
        let day = AttendanceDay(date: "2026-11-25", kind: V.Training, recorded: true, drivers: [], groups: [g], log: [])
        let o = Owners(people: [home: "Lina", guest: "Juna"], listed: [home: "", guest: ""])
        let ms = openedDay(day, o).groups[0].members
        XCTAssertEqual(ms.map(\.name), ["Juna", "Lina"])
        XCTAssertEqual(ms.map { $0.moved == true }, [true, false])
        XCTAssertEqual(ms.map(\.present), [true, true])
        // Without the people list nobody can be told apart from a deleted person: every id stays.
        let blind = openedDay(day).groups[0].members
        XCTAssertEqual(blind.count, 3)
        XCTAssertEqual(blind[0].name, "Ohne Namen")
        XCTAssertEqual(Set(blind.dropFirst().map(\.name)), [UNREADABLE])
    }
    /// The same case as in AttendanceTest of apps/android.
    func testAReloadedDayKeepsTheTogglesMadeHere() {
        // Loaded: a and b present. Here: b off, c on. The other coach's day: a off, b and d present.
        XCTAssertEqual(["c", "d"], reapply(["b", "d"], ["a", "b"], ["a", "c"]))
    }
}
