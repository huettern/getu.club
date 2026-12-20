import XCTest
@testable import GeTu

// The cases of apps/android/app/src/test/java/ch/getu/app/logic/SearchTest.kt.
final class SearchTests: XCTestCase {
    private func gym(_ name: String, _ sub: String) -> Item { Item(id: name, name: name, sub: sub) }
    private var people: [Item] {
        [
            gym("Pascal", "Tu 1 · Rookies – K1"), gym("Rafael", "Tu 2 · K1 – K2"), gym("Gregor", "Tu 3 · K3 – K4"), gym("Hugo", "Tu 3 · K3 – K4"),
            gym("Kelvin", "Tu/Ti K5+ · Aktive"), gym("Amélin", "Ti 2 · K2"), gym("Mona", "Ti 1"),
            Item(id: "a", name: "Marco", sub: "Leitung"), Item(id: "b", name: "Ueli", sub: "Leitung"), Item(id: "n", name: "Lea", sub: "Leitung · Admin"),
        ]
    }
    private func first(_ q: String) -> String? { search(people, q).first?.name }

    func testMatches() {
        for (q, name) in [("mar", "Marco"), ("mraco", "Marco"), ("amelin", "Amélin"), ("ueri", "Ueli"), ("kln", "Kelvin"), ("zzz", nil)] as [(String, String?)] { XCTAssertEqual(name, first(q), q) }
    }

    func testBothWordsMustMatchTheGroupLineCounts() { XCTAssertEqual(["Gregor", "Hugo"], search(people, "tu 3").map(\.name).sorted()) }

    func testFoldsSzAndCase() { XCTAssertEqual(1, search([gym("Strauß", "")], "STRAUSS").count) }

    func testOrdersByScoreThenName() {
        XCTAssertEqual(["Anna", "Hanna"], search([gym("Zara", ""), gym("Anna", ""), gym("Hanna", "")], "an").map(\.name))
        XCTAssertEqual(["Bea", "Bert"], search([gym("Bert", ""), gym("Bea", "")], "be").map(\.name))
    }

    func testEmptyQueryReturnsEverythingInOrder() { XCTAssertEqual(people, search(people, "  ")) }

    func testHighlightSplitsAtTheFirstHitIgnoringAccents() { XCTAssert(highlight("Amélin", "mel") == ("A", "mél", "in")) }

    func testHighlightNoHit() { XCTAssert(highlight("Rafael", "xyz") == ("Rafael", "", "")) }
}
