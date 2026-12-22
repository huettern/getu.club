import SwiftUI
import XCTest
@testable import GeTu

/// Elemente with injected sample data (invented hints and lists, «TV Musterdorf»); the titles are those of the Android test fixtures (apps/android/app/src/test).
@MainActor
final class ElementeSnapshotTests: XCTestCase {
    private let lea = Schemas.PersonRef(id: u(99), name: "Lea Muster"), marco = Schemas.PersonRef(id: u(5), name: "Marco Muster")

    override func setUp() {
        // one stick figure for every pictogram, so the rows show an image where the app would load one
        let img = UIGraphicsImageRenderer(size: CGSize(width: 240, height: 90)).image { c in
            let g = c.cgContext
            g.setStrokeColor(UIColor(red: 0x1c / 255, green: 0x24 / 255, blue: 0x22 / 255, alpha: 1).cgColor); g.setLineWidth(4); g.setLineCap(.round)
            g.strokeEllipse(in: CGRect(x: 40, y: 12, width: 18, height: 18))
            for (a, b) in [((49.0, 30.0), (95.0, 52.0)), ((70, 41), (50, 70)), ((70, 41), (110, 28)), ((95, 52), (140, 64)), ((95, 52), (150, 36)), ((20, 78), (220, 78))] {
                g.move(to: CGPoint(x: a.0, y: a.1)); g.addLine(to: CGPoint(x: b.0, y: b.1)); g.strokePath()
            }
        }
        for t in [true, false] { PictogramCache.shared.seed("pic", thumb: t, img) }
    }

    private func app(admin: Bool = false) -> AppModel {
        let me = Schemas.Me(id: lea.id, accountId: u(900), name: lea.name, email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: admin ? [V.coach, V.club_admin] : [V.coach], platformAdmin: false)
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists"], status: "active")
        return AppModel(ready: true, me: me, club: club)
    }

    private func el(_ id: Int, _ title: String, _ apparatus: String, _ difficulty: String? = nil, _ levels: [String] = [], _ groups: [String] = [], criteria: [String] = [], pic: Bool = true) -> CatElement {
        CatElement(id: id, title: title, apparatus: apparatus, difficulty: difficulty, levels: levels, groups: groups, criteria: criteria, pictogram: pic ? "pic" : nil, withdrawn: false)
    }

    private lazy var rolle = el(123, "Rolle rückwärts im Kreis", "BO", nil, ["B", "K1-W", "K2-P"], ["Walzen"], criteria: ["Hände neben den Schultern aufsetzen.", "Beine bleiben bis zum Ende gestreckt.", "Aufstehen ohne Hilfe der Hände."])
    private lazy var all: [CatElement] = [
        el(125, "Rolle rückwärts im Stand", "BO", nil, ["K1-W"]), rolle,
        el(135, "Rolle rückwärts mit gestreckter Haltung", "BO", nil, ["K1-W"]),
        el(144, "Rolle vorwärts ohne Hilfe der Arme", "BO", nil, ["B"], ["Walzen"]),
        el(54, "Wellenritt", "BO", "SW6", [], ["Sitzformen"], pic: false),
        el(1, "2 ½ Salto vorwärts", "BO", "SW7", [], ["Flugfiguren"]),
        el(474, "Hangkippe", "RE", "SW6", [], ["Schwungformen"]),
        el(735, "Schwebekippe zum Reitsitz", "BA", "SW5", ["K4-W"], ["Schwungformen"]),
        el(765, "Spreizstütz --", "BA", "SW5", ["K3-W", "K4-W", "K5-P"], ["Stützformen"]),
        el(379, "Hechtsalto vorwärts", "SP", "SW6", [], ["Flugfiguren"]),
    ]
    private let abbr = [Abbreviation(abbr: "rw", expansion: "rückwärts"), Abbreviation(abbr: "vw", expansion: "vorwärts"), Abbreviation(abbr: "geh", expansion: "gehockt")]

    private func catalogue(_ m: ElementeModel) -> some View { NavigationStack { ElementeCatalogue(app: app(), m: m) } }
    private func model(error: Bool = false) -> ElementeModel { ElementeModel(elements: error ? nil : all, abbr: abbr, error: error) }

    func testCatalogue() { shoot(catalogue(model()), "elemente") }

    func testCatalogueSearchFiltered() {
        let m = model(); m.q = "rolle rw"; m.level = "K1-W"
        shoot(catalogue(m), "elemente-gefiltert")
    }

    func testCatalogueSelecting() {
        let m = model(); m.setSelecting(true); m.selected = [123, 144]
        shoot(catalogue(m), "elemente-auswahl")
    }

    func testCatalogueEmptyResult() { let m = model(); m.q = "xyz"; shoot(catalogue(m), "elemente-leer") }
    func testCatalogueError() { shoot(catalogue(model(error: true)), "elemente-fehler") }
    func testCatalogueLargestDynamicType() { shoot(catalogue(model()), "elemente", a11y: true) }

    func testFilterSheets() {
        let m = model()
        shoot(ElementeCatalogue(app: app(), m: m).sheet(.stufe, m.result()), "elemente-stufe")
        shoot(ElementeCatalogue(app: app(), m: m).sheet(.geraet, m.result()), "elemente-geraet")
        shoot(ElementeCatalogue(app: app(), m: m).sheet(.sw, m.result()), "elemente-schwierigkeit")
    }

    // MARK: Element

    private func hint(_ n: Int, _ by: Schemas.PersonRef, _ body: String, edited: Bool = false) -> ElementHint {
        let t = ISO8601DateFormatter().date(from: "2026-11-2\(n)T16:40:00Z")!
        return .init(id: u(700 + n), elementId: 123, body: body, author: by, createdAt: t, updatedAt: edited ? t.addingTimeInterval(3600) : t, mine: by.id == lea.id)
    }

    private func detail(hints: Bool = true, lists: Bool = true) -> ElementDetail {
        .init(element: rolle, hints: hints ? [
            hint(1, marco, "**Hände zuerst** neben die Ohren.\n\n- Kinn auf die Brust\n- Beine eng halten\n\nDazu *langsam* anrollen."),
            hint(2, lea, "Zuerst an der schiefen Ebene üben.", edited: true),
        ] : [], lists: lists ? [.init(id: u(300), kind: V.routine, name: "Aufwärmen K3", position: 2), .init(id: u(301), kind: V.list, name: "Bodenelemente Wettkampf", position: 5)] : [])
    }

    private func page(_ m: ElementModel, admin: Bool = true) -> some View { NavigationStack { ElementView(app: app(admin: admin), id: 123, model: m) } }

    func testElement() { shoot(page(ElementModel(detail: detail())), "element", tall: 1700) }
    func testElementWithoutHints() { shoot(page(ElementModel(detail: detail(hints: false, lists: false))), "element-leer", tall: 1500) }
    func testElementNotFound() { shoot(page(ElementModel(error: "Dieses Element gibt es nicht.")), "element-fehler") }
    func testElementLargestDynamicType() { shoot(page(ElementModel(detail: detail())), "element", a11y: true) }

    // MARK: Add-to

    private func lists() -> [ListSummary] {
        func at(_ d: Int) -> Date { ISO8601DateFormatter().date(from: "2026-11-\(d)T12:00:00Z")! }
        return [
            .init(id: u(300), kind: V.routine, name: "Aufwärmen K3", apparatus: "BO", itemCount: 8, people: [], groups: [], updatedAt: at(24), updatedBy: marco),
            .init(id: u(301), kind: V.list, name: "Bodenelemente Wettkampf", apparatus: nil, itemCount: 14, people: [], groups: [], updatedAt: at(22), updatedBy: lea),
            .init(id: u(302), kind: V.routine, name: "Reck Kür", apparatus: "RE", itemCount: 1, people: [], groups: [], updatedAt: at(10), updatedBy: lea),
        ]
    }

    func testAddTo() {
        let m = AddToModel(lists: lists()); m.picked = u(300)
        shoot(AddToSheet(ids: [123, 144], model: m, onClose: {}), "element-hinzufuegen")
    }

    func testAddToNewRoutine() {
        let m = AddToModel(lists: lists()); m.newName = "Wettkampfübung Boden"; m.newRoutine = true; m.newApp = "BO"
        shoot(AddToSheet(ids: [123], model: m, onClose: {}), "element-hinzufuegen-neu")
    }

    func testAddToEmptyAndError() {
        shoot(AddToSheet(ids: [123], model: AddToModel(lists: []), onClose: {}), "element-hinzufuegen-leer")
        let m = AddToModel(lists: lists()); m.picked = u(301); m.err = "Eine Liste hat höchstens 60 Elemente."
        shoot(AddToSheet(ids: [123], model: m, onClose: {}), "element-hinzufuegen-fehler")
    }
}
