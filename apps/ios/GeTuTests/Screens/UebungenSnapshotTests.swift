import SwiftUI
import XCTest
@testable import GeTu

/// Übungen und Listen with injected sample data (invented lists, «TV Musterdorf»).
@MainActor
final class UebungenSnapshotTests: XCTestCase {
    private let lea = Schemas.PersonRef(id: u(99), name: "Lea Muster"), marco = Schemas.PersonRef(id: u(5), name: "Marco Muster")

    override func setUp() {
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

    private var app: AppModel {
        let me = Schemas.Me(id: lea.id, name: lea.name, email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: [.coach], section: .Tu, platformAdmin: false)
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: Schemas.Feature.allCases, status: .active)
        return AppModel(ready: true, me: me, club: club)
    }

    private func at(_ d: Int, _ h: Int = 12) -> Date { ISO8601DateFormatter().date(from: "2026-11-\(String(format: "%02d", d))T\(h):00:00Z")! }
    private func el(_ id: Int, _ title: String, _ apparatus: String, _ difficulty: String? = nil, _ levels: [String] = [], _ groups: [String] = []) -> CatElement {
        CatElement(id: id, title: title, apparatus: .init(rawValue: apparatus), difficulty: difficulty, levels: levels, groups: groups, criteria: [], pictogram: "pic", withdrawn: false)
    }

    private func summaries() -> [ListSummary] { [
        .init(id: u(300), kind: .routine, name: "Aufwärmen K3", apparatus: .Bo, category: .K3, itemCount: 8, people: [], groups: [.init(id: u(7), name: "Tu 1")], updatedAt: at(24), updatedBy: marco),
        .init(id: u(302), kind: .routine, name: "Kür Jasmin", apparatus: .Re, category: .K5, itemCount: 6, people: [lea, marco, .init(id: u(6), name: "Noa Muster")], groups: [], updatedAt: at(22), updatedBy: lea),
        .init(id: u(301), kind: .list, name: "Bodenelemente Wettkampf", apparatus: nil, itemCount: 14, people: [], groups: [], updatedAt: at(10), updatedBy: lea),
    ] }

    private func lists(_ m: UebungenModel) -> some View { NavigationStack { UebungenList(app: app, m: m, tab: .constant(1)) } }

    func testLists() { shoot(lists(UebungenModel(lists: summaries())), "uebungen") }
    func testListsEmpty() { shoot(lists(UebungenModel(lists: [])), "uebungen-leer") }
    func testListsError() { shoot(lists(UebungenModel(error: "Das hat nicht geklappt. Versuche es nochmals.")), "uebungen-fehler") }
    func testListsLargestDynamicType() { shoot(lists(UebungenModel(lists: summaries())), "uebungen", a11y: true) }
    func testNewSheet() {
        let m = UebungenModel(lists: []); m.step = "kind"
        shoot(NewSheet(m: m, onCreate: { _ in }), "uebungen-neu")
        let n = UebungenModel(lists: []); n.step = "app"
        shoot(NewSheet(m: n, onCreate: { _ in }), "uebungen-neu-geraet")
    }

    // MARK: Editor

    private func item(_ e: CatElement, _ note: String? = nil) -> ElementListDoc.itemsPayloadPayload { .init(element: e, note: note) }

    /// A Kür on Boden with a Basiselement, a weak Abgang-less order and a duplicate, so the check has misses.
    private func routine() -> ElementListDoc {
        let els = [el(2, "Rad", "Bo", "SW5", ["K5-P"], ["Rotation"]), el(16, "Flick-Flack", "Bo", "SW5", [], ["Flugfiguren"]), el(38, "Handstand abrollen", "Bo", "SW6", [], ["Walzen"]),
                   el(5, "Salto rückwärts gehockt", "Bo", "SW6", [], ["Flugfiguren"]), el(12, "Rondat", "Bo", "SW4", [], ["Rotation"]), el(70, "Salto vorwärts gestreckt", "Bo", "SW7", [], ["Flugfiguren"]),
                   el(123, "Rolle rückwärts im Kreis", "Bo", nil, ["B"], ["Walzen"]), el(16, "Flick-Flack", "Bo", "SW5", [], ["Flugfiguren"])]
        return .init(id: u(300), kind: .routine, name: "Kür Jasmin", apparatus: .Bo, category: .K5,
                     items: els.enumerated().map { item($0.element, $0.offset == 2 ? "Schnell aus der Rolle" : nil) }, people: [lea], groups: [.init(id: u(7), name: "Tu 1")], updatedAt: at(24), updatedBy: marco)
    }

    private func list() -> ElementListDoc {
        .init(id: u(301), kind: .list, name: "Bodenelemente Wettkampf", apparatus: nil, category: nil,
              items: [item(el(2, "Rad", "Bo", "SW5")), item(el(474, "Hangkippe", "Re", "SW6", [], ["Schwungformen"]), "mit Hilfe"), item(el(1, "2 ½ Salto vorwärts", "Bo", "SW7"))], people: [], groups: [], updatedAt: at(22), updatedBy: lea)
    }

    private func page(_ m: UebungModel, id: String = u(300), open: Bool = false) -> some View { NavigationStack { UebungView(app: app, id: id, model: m, checkOpen: open) } }

    func testEditorRoutineCheckOpen() { shoot(page(UebungModel(base: routine()), open: true), "uebung-pruefung", tall: 2400) }

    func testEditorList() {
        let m = UebungModel(base: list(), stamp: "x"); m.edit { $0.name = "Bodenelemente Wettkampf 2" }
        shoot(page(m, id: u(301)), "uebung", tall: 1500)
    }

    func testEditorStaleAndError() {
        let m = UebungModel(base: routine()); m.edit { $0.name = "Kür Jasmin neu" }; m.stale = true; m.err = "Höchstens 60 Elemente."
        shoot(page(m), "uebung-konflikt", tall: 2200)
    }

    func testEditorLoadingAndError() {
        shoot(page(UebungModel()), "uebung-laedt")
        let m = UebungModel(); m.loadError = "Diese Übung gibt es nicht (mehr)."
        shoot(page(m), "uebung-fehler")
    }

    func testEditorLargestDynamicType() { shoot(page(UebungModel(base: routine()), open: true), "uebung", a11y: true) }

    // MARK: Plumbing

    func testParsesAListAndKeepsTheRawStamp() throws {
        let json = #"{"id":"a","kind":"list","name":"L","apparatus":null,"category":null,"items":[{"element":{"id":1,"title":"Rad","apparatus":"Bo","difficulty":"SW5","levels":[],"groups":[],"criteria":[],"pictogram":null,"withdrawn":false},"note":null}],"people":[],"groups":[],"updatedAt":"2026-11-24T12:00:00.123Z","updatedBy":{"id":"p","name":"M"}}"#
        let r = try parseList(Data(json.utf8))
        XCTAssertEqual("2026-11-24T12:00:00.123Z", r.stamp)
        XCTAssertEqual(1, r.list.items.count)
        XCTAssertEqual(0.123, r.list.updatedAt.timeIntervalSince1970.truncatingRemainder(dividingBy: 1), accuracy: 0.001)
    }

    func testPrintsTheWebsPrintPage() { XCTAssertEqual("/elemente/uebungen/abc/drucken", printURL("abc").path) }
}
