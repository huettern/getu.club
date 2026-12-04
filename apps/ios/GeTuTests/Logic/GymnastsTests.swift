import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/GymnastsTest.kt.
final class GymnastsTests: XCTestCase {
    private func g(_ id: String, _ groupId: String?, _ archived: Bool = false, _ roles: [Schemas.Role] = [.gymnast]) -> Gymnast {
        Gymnast(id: id, name: id, roles: roles, groupId: groupId, archived: archived, hasLogin: false)
    }

    func testVisibleFiltersByGroupAndArchived() {
        let l = [g("a", "x"), g("b", "y"), g("c", "x", true)]
        XCTAssertEqual(["a"], visible(l, "x", false).map(\.id))
        XCTAssertEqual(["a", "c"], visible(l, "x", true).map(\.id))
        XCTAssertEqual(["a", "b"], visible(l, nil, false).map(\.id))
    }

    func testLabels() {
        XCTAssertEqual("Tu 1 · Rookies – K1", groupLabel("Tu 1", "Rookies – K1"))
        XCTAssertEqual("Tu 1", groupLabel("Tu 1", ""))
        XCTAssertEqual("", also(g("a", "x")))
        XCTAssertEqual("Leitung · Login", also(g("a", "x", false, [.coach, .gymnast])))
        XCTAssertEqual("Pascal nach Tu 2 verschoben", movedText("Pascal", "Tu 2"))
    }

    func testGroupRefsSkipsArchivedTrainingsAndGroups() {
        func grp(_ id: String, _ archived: Bool = false) -> Schemas.Group {
            .init(value1: .init(id: id, trainingId: "t", name: id, level: "", coachesNeeded: 1, rotation: [], perSession: 0, pos: 0, archived: archived, gymnastCount: 0), value2: .init(regularCoaches: []))
        }
        func t(_ id: String, _ archived: Bool, _ groups: [Schemas.Group]) -> Training { Training(id: id, name: "T\(id)", color: .petrol, pos: 0, archived: archived, times: [], groups: groups) }
        let r = groupRefs([t("1", false, [grp("a"), grp("b", true)]), t("2", true, [grp("c")])]) { _ in "Mo" }
        XCTAssertEqual([GroupRef(id: "a", name: "a", level: "", sub: "T1 · Mo")], r)
    }

    func testInitialFilterKeepsRememberedGroupThatStillExists() {
        XCTAssertEqual("all", initialFilter(nil, ["a"]))
        XCTAssertEqual("a", initialFilter("a", ["a", "b"]))
        XCTAssertEqual("all", initialFilter("gone", ["a"]))
        XCTAssertEqual("all", initialFilter("all", ["a"]))
    }

    func testGenerateLabelCountsDates() {
        XCTAssertEqual("42 Termine erzeugen", generateLabel(42))
        XCTAssertEqual("1 Termin erzeugen", generateLabel(1))
    }
}
