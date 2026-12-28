import XCTest
@testable import GeTu

/// The agreement screen, account deletion, the empty name and the handout; cases of apps/android/.../HandoutTest.kt among them.
final class AccountTests: XCTestCase {
    func testTheAgreementIsDueUntilTheCurrentVersionIsAccepted() {
        XCTAssertNil(agreementDue(current: nil, accepted: nil))
        XCTAssertNil(agreementDue(current: "2", accepted: "2"))
        XCTAssertEqual(agreementDue(current: "2", accepted: "1"), "2")
        XCTAssertEqual(agreementDue(current: "2", accepted: nil), "2")
    }

    func testARefusedDeletionSaysWhyAndNamesTheClubs() {
        let e = Api.problem(status: 409, Data(#"{"code":"last_admin","clubs":[{"id":"c1","name":"TV Musterdorf"}]}"#.utf8))
        XCTAssertEqual(e.clubs, [ProblemClub(id: "c1", name: "TV Musterdorf")])
        XCTAssertEqual(deleteError(e), "Du bist der einzige Admin. Wähle unten, was mit dem Verein passieren soll.")
        XCTAssertEqual(deleteError(ApiError(status: 401, code: "invalid_credentials")), "Das Passwort stimmt nicht.")
        XCTAssertEqual(deleteError(ApiError(status: 500, code: "internal")), GENERIC_ERROR)
    }

    @MainActor func testEveryClubWithoutAnotherAdminMustBeTickedToDelete() {
        let m = DeleteAccountModel()
        XCTAssertFalse(m.ready)
        m.password = "x"
        XCTAssertTrue(m.ready)
        m.clubs = [ProblemClub(id: "c1", name: "TV Musterdorf")]
        XCTAssertFalse(m.ready)
        m.chosen = ["c1"]
        XCTAssertTrue(m.ready)
    }

    func testAnEmptyNameIsGreetedWithoutOne() {
        XCTAssertEqual(hoi("Lea Muster"), "Hoi Lea")
        XCTAssertEqual(hoi(""), "Hoi")
        XCTAssertEqual(endedText(lost: false, me: ""), "Du bist wieder du selbst.")
        XCTAssertEqual(endedTitle(""), "Die Ansicht ist beendet.")
    }

    func testTheHandoutEscapesEveryTextAndGivesEachAssigneeAPage() {
        let x = #"<img src=x onerror="a('&')">"#
        let who = Schemas.PersonRef(id: u(1), name: x)
        let e = Schemas.Element(id: 1002, title: "Kippe -- \(x)", apparatus: "RE", difficulty: x, levels: [x], groups: [], criteria: [x], pictogram: "abc", withdrawn: false)
        let l = Schemas.ElementList(id: u(2), kind: "routine", name: x, category: "K5", items: [.init(element: e, note: x)], people: [who], groups: [who], updatedAt: Date(timeIntervalSince1970: 0), updatedBy: who)
        let html = handoutHtml(l, leader: x, club: x, today: x, pictograms: ["abc": "data:image/png;base64,AA=="])
        XCTAssertFalse(html.contains("<img src=x"))
        XCTAssertTrue(html.contains("&lt;img src=x onerror=&quot;a(&#39;&amp;&#39;)&quot;&gt;"))
        XCTAssertTrue(html.contains(#"<img alt="" src="data:image/png;base64,AA==">"#))
        XCTAssertTrue(html.contains("default-src 'none'; img-src data:; style-src 'unsafe-inline'"))
        XCTAssertEqual(html.components(separatedBy: "<article").count - 1, 2)
    }
}
