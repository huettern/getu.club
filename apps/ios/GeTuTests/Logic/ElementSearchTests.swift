import XCTest
@testable import GeTu

// The cases of apps/android/app/src/test/java/ch/getu/app/logic/ElementSearchTest.kt.
final class ElementSearchTests: XCTestCase {
    private func el(_ id: Int, _ title: String, _ apparatus: String, _ difficulty: String? = nil, _ levels: [String] = [], _ groups: [String] = []) -> CatElement {
        CatElement(id: id, title: title, apparatus: apparatus, difficulty: difficulty, levels: levels, groups: groups, criteria: [], pictogram: nil, withdrawn: false)
    }

    private let abbr: [Abbreviation] = [
        "rw": "rückwärts", "vw": "vorwärts", "sw": "seitwärts", "vl": "vorlings", "rl": "rücklings", "geh": "gehockt", "geb": "gebückt", "gegr": "gegrätscht", "ggr": "gegrätscht",
        "gestr": "gestreckt", "gest": "gestreckt", "hst": "handstand", "hs": "handstand", "dr": "drehung", "nsp": "niedersprung", "ns": "niedersprung", "halb": "½", "oah": "oberarmhang", "uschw": "unterschwung",
    ].map { Abbreviation(abbr: $0.key, expansion: $0.value) }

    private lazy var fix: [CatElement] = [
        el(125, "Rolle rückwärts im Stand", "BO", nil, ["K1-W"]),
        el(123, "Rolle rückwärts im Kreis", "BO", nil, ["B", "K1-W"], ["Walzen"]),
        el(135, "Rolle rückwärts mit gestreckter Haltung", "BO", nil, ["K1-W"]),
        el(144, "Rolle vorwärts ohne Hilfe der Arme", "BO", nil, ["B"], ["Walzen"]),
        el(54, "Wellenritt", "BO", "SW6", [], ["Sitzformen"]),
        el(1, "2 ½ Salto vorwärts", "BO", "SW7", [], ["Flugfiguren"]),
        el(115, "Kreisrad mit ¼ Drehung", "BO", nil, ["K2-W"]),
        el(474, "Hangkippe", "RE", "SW6", [], ["Schwungformen"]),
        el(735, "Schwebekippe zum Reitsitz", "BA", "SW5", ["K4-W"], ["Schwungformen"]),
        el(765, "Spreizstütz --", "BA", "SW5", ["K3-W"], ["Stützformen"]),
        el(379, "Hechtsalto vorwärts", "SP", "SW6", [], ["Flugfiguren"]),
    ]
    private lazy var idx = buildIndex(fix)
    private func ids(_ q: String, _ f: Filters = NO_FILTERS) -> [Int] { searchElements(idx, q, abbr, f).results.map(\.id) }

    func testExpandsAbbreviationsAndSaysSo() {
        let r = searchElements(idx, "rolle rw", abbr, NO_FILTERS)
        XCTAssertEqual([123, 125, 135], Array(r.results.map(\.id).prefix(3)))
        XCTAssertFalse(r.results.map(\.id).contains(144))
        XCTAssertEqual([Exp(from: "rw", to: "rückwärts")], r.exps)
    }

    func testFoldsCaseUmlautsAndSs() {
        XCTAssertEqual(ids("rueckwaerts"), ids("RÜCKWÄRTS"))
        XCTAssertEqual(ids("ruckwarts"), ids("rueckwaerts"))
        XCTAssertEqual(3, ids("ruckwarts").count)
        XCTAssertEqual(fold("graetsch"), fold("Grätsch"))
    }

    func testFindsInsideCompoundWords() { XCTAssertEqual([474, 735], ids("kippe")) }
    func testSw6FiltersTheDifficulty() { XCTAssertEqual([474, 54, 379].sorted(), ids("sw6").sorted()) }

    func testHashAndBareNumberMatchTheStvNumberFirst() {
        XCTAssertEqual(123, ids("#123")[0])
        XCTAssertEqual([123], ids("123"))
        XCTAssertEqual([123, 125], ids("#12"))
    }

    func testHalfIsOneSlashTwoIsHalb() {
        XCTAssertEqual([1], ids("½"))
        XCTAssertEqual([1], ids("1/2"))
        XCTAssertEqual([1], ids("halb"))
    }

    func testAndsTokensInAnyOrder() {
        XCTAssertEqual(ids("rolle rw"), ids("rw rolle"))
        XCTAssertEqual([135], ids("rolle gestr"))
        XCTAssertEqual([], ids("rolle salto"))
    }

    func testMatchesTheElementgruppe() { XCTAssertEqual([54], ids("sitzformen")) }

    func testGeraetCountsIgnoreTheGeraetFilterTheGroupListNeedsTheGeraet() {
        var f = NO_FILTERS; f.app = "SP"
        let r = searchElements(idx, "salto", abbr, f)
        XCTAssertEqual([379], r.results.map(\.id))
        XCTAssertEqual(["BO": 1, "SP": 1], r.counts)
        f = NO_FILTERS; f.app = "BO"; f.group = "Walzen"
        XCTAssertEqual([123, 144], searchElements(idx, "", abbr, f).results.map(\.id))
    }

    func testDifficultyChipsAreMultiAndOhneSwWorks() {
        var f = NO_FILTERS; f.sw = ["SW5", "SW7"]
        XCTAssertEqual([1, 735, 765], ids("", f).sorted())
        f = NO_FILTERS; f.sw = [NO_SW]; f.app = "BO"
        XCTAssertEqual([115, 123, 125, 135, 144], ids("", f))
    }

    func testLevelFilter() { var f = NO_FILTERS; f.level = "K4-W"; XCTAssertEqual([735], ids("", f)) }
    func testWithoutAQuerySortsByGeraetSwTitle() { XCTAssertEqual(115, ids("")[0]) }

    func testRealCatalogue() throws {
        guard let all = testCatalogue() else { throw XCTSkip("seed/stv-elements/elements.json is not in the repository; each club imports its own copy of the STV catalogue") }
        let big = buildIndex(all)
        XCTAssertEqual(888, all.count)
        let t = Date()
        let r = searchElements(big, "salto vw geh", abbr, NO_FILTERS)
        let ms = Date().timeIntervalSince(t) * 1000
        print("3-token query over \(all.count) elements: \(ms) ms, \(r.results.count) hits")
        XCTAssertFalse(r.results.isEmpty)
        XCTAssertLessThan(ms, 200)
        XCTAssertTrue(searchElements(big, "rolle rw", abbr, NO_FILTERS).results.map(\.id).contains(123))
        XCTAssertEqual(123, searchElements(big, "#123", abbr, NO_FILTERS).results[0].id)
    }

    func testCleanTitleDropsHeldElementDashesOnly() {
        XCTAssertEqual("Spreizstütz", cleanTitle("Spreizstütz --"))
        XCTAssertEqual("Kerze (Halten), Stand", cleanTitle("Kerze -- (Halten), Stand"))
        XCTAssertEqual("Rolle - vorwärts", cleanTitle("Rolle - vorwärts"))
    }

    func testIsHeldMarksHeldElements() {
        XCTAssertTrue(isHeld("Spreizstütz --"))
        XCTAssertTrue(isHeld("Kerze -- (Halten), Stand"))
        XCTAssertFalse(isHeld("Rolle - vorwärts"))
    }

    func testLevelNameNamesTheCatalogueLevelTags() {
        XCTAssertEqual("Basiselement", levelName("B"))
        XCTAssertEqual("Wahlelement im K1", levelName("K1-W"))
        XCTAssertEqual("Pflichtelement im K4", levelName("K4-P"))
        XCTAssertNil(levelName("L"))
    }
}
