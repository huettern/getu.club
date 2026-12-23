import XCTest
@testable import GeTu

/// The shared vectors of `crypto/vectors/v1/fields.json` (crypto spec §5, §12), and the move rule of the sealed attendance lists.
final class FieldsTests: XCTestCase {
    private typealias Case = [String: Any]
    private lazy var root: Case = {
        let url = Bundle(for: Self.self).url(forResource: "fields", withExtension: "json")!
        return try! JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! Case
    }()
    private func cases(_ k: String) -> [Case] { root[k] as! [Case] }
    private func hex(_ c: Case, _ k: String) -> Bytes { Bytes(hex: c[k] as! String)! }
    private func failing(_ c: Case) -> Bool { c["fails"] as? Bool == true }
    private func field(_ c: Case) -> Field { Field(scope: c["scope"] as! Int, table: c["table"] as! String, column: c["column"] as! String) }

    /// `list_bad_*` open fine and break the rule; `refuse_*` stop at the header or the padding.
    private func opened(_ c: Case) -> String? { Fields.open(hex(c, "envelope"), field(c), key: hex(c, "key"), clubId: hex(c, "club_id"), row: hex(c, "row_id")) }

    func testEnvelopesSealAndOpenToTheSameBytes() {
        for c in cases("envelope") + cases("rename") {
            let name = c["name"] as! String
            // A failing case is sealed for another place than its `ad` names: opening with that `ad` (what a reader of the wrong row, column, club, scope or epoch builds) fails.
            if failing(c) { XCTAssertNil(Keys.open(hex(c, "key"), Bytes(hex(c, "envelope")[6...]), ad: hex(c, "ad")), name); continue }
            XCTAssertEqual(opened(c), c["value"] as? String, name)
            let sealed = Fields.seal(c["value"] as! String, field(c), key: hex(c, "key"), epoch: c["epoch"] as! Int, clubId: hex(c, "club_id"), row: hex(c, "row_id"), nonce: hex(c, "nonce"))
            XCTAssertEqual(sealed, hex(c, "envelope"), name)
            XCTAssertEqual(Fields.ad(field(c), clubId: hex(c, "club_id"), row: hex(c, "row_id"), scope: field(c).scope, epoch: c["epoch"] as! Int), hex(c, "ad"), name)
        }
    }

    func testListsMustBeCanonical() {
        for c in cases("list") {
            let name = c["name"] as! String
            let v = opened(c)
            XCTAssertNotNil(v, name)
            let ok = (c["column"] as! String) == "assignees" ? Fields.parseAssignees(v!) != nil : Fields.parseList(v!) != nil
            XCTAssertEqual(ok, !failing(c), name)
            if !failing(c) { XCTAssertEqual(v, c["canonical"] as? String, name) }
        }
        XCTAssertEqual(Fields.canonicalList(["B0E764F8-2E1F-DF5E-3084-0FB70E583E8E", "0e764f86-2e1f-df5e-3084-0fb70e583e8e", "0e764f86-2e1f-df5e-3084-0fb70e583e8e"]), "[\"0e764f86-2e1f-df5e-3084-0fb70e583e8e\",\"b0e764f8-2e1f-df5e-3084-0fb70e583e8e\"]")
    }

    func testRefusals() {
        for c in cases("refuse") {
            let name = c["name"] as! String
            if c["refuse_before_open"] as? Bool == true { XCTAssertNil(Fields.epoch(hex(c, "envelope"), field(c)), name) }
            XCTAssertNil(opened(c), name)
        }
    }

    // MARK: Move rule

    private typealias Member = AttGroup.membersPayloadPayload
    private func entry(_ g: String, _ session: String?, _ start: String?, _ end: String?, present: [String], readOnly: Bool = false) -> AttGroup {
        AttGroup(leaders: [], leadersPrefilled: false, openSlots: 0, group: .init(id: g, name: g, level: "", training: .init(id: "t", name: "T")), sessionId: session, readOnly: readOnly, startTime: start, endTime: end, mine: false, recordedBy: nil, recordedAt: nil, empty: false,
                 members: ["a", "b", "c"].map { Member(id: $0, name: $0, present: present.contains($0)) })
    }

    func testMoveRuleOverlapRowsOfTheDayAndCancelled() {
        let s1 = entry("g1", "s1", "18:00", "19:00", present: []), s2 = entry("g2", "s2", "18:30", "19:30", present: ["a", "b"]), s3 = entry("g3", "s3", "19:00", "20:00", present: ["a"])
        let day = entry("g4", nil, nil, nil, present: ["a", "c"]), cancelled = entry("g5", "s5", "18:00", "19:00", present: ["a"], readOnly: true)
        let groups = [s1, s2, s3, day, cancelled]
        let before: (AttGroup) -> Set<String> = { g in Set(g.members.filter(\.present).map(\.id)) }
        // a joins s1: leaves the overlapping s2 and the rows of the day, stays in the touching s3 and the cancelled session.
        var r = listsAfter(groups, [GroupDiff(groupId: "g1", sessionId: "s1", added: ["a"], removed: [])], before: before)
        XCTAssertEqual(Set(r.keys), ["g1:s1", "g2:s2", "g4"])
        XCTAssertEqual(r["g1:s1"]!.ids, ["a"]); XCTAssertEqual(r["g2:s2"]!.ids, ["b"]); XCTAssertEqual(r["g2:s2"]!.removed, ["a"]); XCTAssertEqual(r["g4"]!.ids, ["c"])
        // a joins the rows of the day: leaves every planned session, not the cancelled one.
        r = listsAfter(groups, [GroupDiff(groupId: "g4", added: ["b"], removed: [])], before: before)
        XCTAssertEqual(r["g4"]!.ids, ["a", "b", "c"]); XCTAssertEqual(r["g2:s2"]!.ids, ["a"]); XCTAssertNil(r["g3:s3"]); XCTAssertNil(r["g5:s5"])
        // Two cards without times do not overlap; a card without times overlaps a timed one, whatever its session id.
        let d2 = entry("g6", nil, nil, nil, present: ["b"]), u = entry("g7", "s7", nil, nil, present: [])
        r = listsAfter([day, d2, s1, u], [GroupDiff(groupId: "g4", added: ["b"], removed: [])], before: before)
        XCTAssertNil(r["g6"]); XCTAssertEqual(r["g4"]!.ids, ["a", "b", "c"])
        r = listsAfter([s1, u], [GroupDiff(groupId: "g7", sessionId: "s7", added: ["a"], removed: [])], before: before)
        XCTAssertEqual(r["g7:s7"]!.ids, ["a"])
        // A removal alone moves nobody; an unchanged list is left out.
        r = listsAfter(groups, [GroupDiff(groupId: "g2", sessionId: "s2", added: [], removed: ["a"])], before: before)
        XCTAssertEqual(Set(r.keys), ["g2:s2"])
    }

    @MainActor func testAValueThatDidNotOpenIsNeverSavedBack() {
        let b = listInput("list", UNREADABLE, nil, nil, [], [], [])
        XCTAssertThrowsError(try sealedList(b, row: newId(), create: false))
        XCTAssertThrowsError(try sealedList(listInput("list", "Ok", nil, nil, [(1, UNREADABLE)], [], []), row: newId(), create: false))
    }

    @MainActor func testAListThatDoesNotOpenIsUnreadableAndNeverSaved() async {
        let saved = KeyModel.current; defer { KeyModel.current = saved }
        let keys = KeyModel(); KeyModel.current = keys; defer { _ = keys }
        var g = entry("g1", "s1", "18:00", "19:00", present: ["a"])
        g.presentCt = "AAAA"; g.rowId = newId()
        let day = openedDay(AttendanceDay(date: "2026-01-05", kind: "Training", recorded: true, drivers: [], groups: [g], log: []))
        XCTAssertEqual(day.groups[0].readOnly, true)
        XCTAssertEqual(attendanceDiff(day.groups, presentIds(day.groups) .union(["g1:s1|b"])), [])
        XCTAssertEqual(UNREADABLE, "(nicht lesbar)")
        let r = await ElementModel().saveHint(1, nil, UNREADABLE)
        XCTAssertEqual(r, errText(ApiError(status: 0, code: "unreadable")))
    }
}
