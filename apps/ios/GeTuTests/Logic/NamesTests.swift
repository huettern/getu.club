import XCTest
@testable import GeTu

/// The cases of apps/api/test/names.test.ts, on the same rule as apps/web/src/names.ts.
final class NamesTests: XCTestCase {
    private func shown(_ p: [(String, String)]) -> [String] {
        let parts = p.enumerated().map { NameParts(id: String($0.offset), first: $0.element.0, last: $0.element.1) }
        let d = displayNames(parts)
        return parts.map { d[$0.id]! }
    }

    func testFirstNameAloneOrShortestDistinguishingStartOfTheLastName() {
        XCTAssertEqual(shown([("Mia", "Roth")]), ["Mia"])
        XCTAssertEqual(shown([("Noa", "Zimmer"), ("Noa", "Meier")]), ["Noa Z.", "Noa M."])
        XCTAssertEqual(shown([("Ida", "Zimmer"), ("Ida", "Zürcher")]), ["Ida Zi.", "Ida Zü."])
        XCTAssertEqual(shown([("Ynes", "Zi"), ("Ynes", "Zimmer")]), ["Ynes Zi", "Ynes Zim."])
    }

    func testEmptyLastNameAndIdenticalNames() {
        XCTAssertEqual(shown([("Evo", ""), ("Evo", "Keller")]), ["Evo", "Evo K."])
        XCTAssertEqual(shown([("Uma", "Roth"), ("Uma", "Roth")]), ["Uma Roth", "Uma Roth"])
    }

    func testCaseInsensitiveNfkcAndKeepsTheCaseShown() {
        XCTAssertEqual(shown([("ELI", "Brandt"), ("eli", "Bauer")]), ["ELI Br.", "eli Ba."])
        XCTAssertEqual(shown([("Ａnja", "Müller"), ("Anja", "Meier")]), ["Ａnja Mü.", "Anja Me."])
    }

    func testOrderByNameIsGerman() {
        XCTAssertEqual(["Zoe", "Äli", "Abel"].sorted(by: byName), ["Abel", "Äli", "Zoe"])
    }

    /// A participant missing from the club list falls back to its own parts; a person with an unreadable part shows the placeholder and sets nobody apart.
    @MainActor func testParticipantFallbackAndUnreadablePlaceholder() {
        let saved = KeyModel.current; defer { KeyModel.current = saved }
        let keys = KeyModel(); KeyModel.current = keys; defer { _ = keys } // `current` is weak: the defer keeps the key model alive
        let p = Components.Schemas.Participant(id: newId(), name: "x", firstName: "Mia", lastName: "Roth", roles: [], groupIds: [], archived: false, hasLogin: false)
        let q = Components.Schemas.Participant(id: newId(), name: "x", firstName: "Mia", lastName: "Zimmer", firstNameCt: "AAAA", roles: [], groupIds: [], archived: false, hasLogin: false)
        XCTAssertEqual(nameMap([p]), [p.id: "Mia"])
        XCTAssertEqual(nameMap([p, q]), [p.id: "Mia", q.id: UNREADABLE])
    }

    /// An assignees envelope that does not open leaves none, marks the draft and is never saved.
    @MainActor func testAssigneesThatDoNotOpenAreUnreadableAndNeverSaved() async {
        let saved = KeyModel.current; defer { KeyModel.current = saved }
        let keys = KeyModel(); KeyModel.current = keys; defer { _ = keys } // `current` is weak: the defer keeps the key model alive
        let l = ElementListDoc(id: newId(), kind: "list", name: "L", items: [], people: [.init(id: newId(), name: "Lea")], groups: [], assigneesCt: "AAAA", updatedAt: Date(), updatedBy: .init(id: newId(), name: "X"))
        let m = UebungModel(base: l)
        XCTAssertEqual(m.draft?.assigneesUnreadable, true)
        XCTAssertEqual(m.draft?.people.count, 0)
        await m.save()
        XCTAssertEqual(m.err, errText(ApiError(status: 0, code: "unreadable")))
        XCTAssertFalse(m.busy)
    }
}
