import SwiftUI
import XCTest
@testable import GeTu

/// The contest screens with invented data («TV Musterdorf», first names only), the clock pinned to Saturday 2027-03-20.
@MainActor
final class ContestsSnapshotTests: XCTestCase {
    override func setUp() { fixedNow = ISO8601DateFormatter().date(from: "2027-03-20T09:00:00Z") }
    override func tearDown() { fixedNow = nil }

    private func app(_ roles: [String] = [V.head_coach]) -> AppModel {
        let me = Schemas.Me(id: u(99), accountId: u(900), name: "Lea Muster", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: roles, platformAdmin: false)
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists", "contests"], status: "active")
        return AppModel(ready: true, me: me, club: club)
    }

    private let names = ["a": "Nadja H.", "b": "Vanessa L.", "c": "Miriam Z.", "d": "Elena M.", "e": "Moritz K.", "f": "Noel A."]
    private let groups = ["a": "Ti 1", "b": "Ti 1", "c": "Ti 1", "d": "Ti 1", "e": "Tu 1", "f": "Tu 1"]
    private func e(_ p: String, _ cat: String, _ ds: [String], _ g: [Int?]) -> CEntry {
        CEntry(id: u(1), personId: p, category: cat, disciplines: ds, scores: zip(ds, g).compactMap { d, v in v.map { CScore(id: u(2), discipline: d, value: $0) } })
    }
    private let four = ["RE", "BO", "SR", "SP"], five = ["RE", "BO", "SR", "SP", "BA"]
    private func live() -> CContest {
        CContest(id: "c1", name: "Vereinsmeisterschaft", date: "2027-03-20", status: V.live, disciplines: five, entries: [
            e("a", "K3", four, [935, 950, nil, nil]), e("b", "K3", four, [920, 945, 935, nil]), e("c", "K3", four, [915, 930, nil, nil]), e("d", "K3", four, [900, 925, nil, nil]),
            e("e", "K3", five, [nil, 920, 945, 940, nil]), e("f", "K3", five, [nil, 910, 925, 940, nil]),
        ])
    }
    private func closed(_ id: String, _ date: String, _ name: String, _ delta: Int) -> CContest {
        CContest(id: id, name: name, date: date, status: V.closed, disciplines: five, entries: [
            e("a", "K3", four, [930 + delta, 950, 945, 935]), e("b", "K3", four, [915 + delta, 940, 930, 940]), e("e", "K3", five, [920, 925, 940, 945, 915 + delta]),
        ])
    }
    private func model() -> ContestsModel {
        let year = [closed("c2", "2026-11-07", "Kantonaler Gerätewettkampf", 5), closed("c3", "2026-09-12", "Herbstwettkampf Musterdorf", 0)]
        return ContestsModel(contests: [live(), CContest(id: "c9", name: "Regionalmeisterschaft", date: "2027-05-08", status: "planned", disciplines: five, entries: [])] + year, year: year, names: names, groups: groups)
    }

    func testList() { shoot(NavigationStack { ContestsView(app: app(), model: model()) }, "wettkaempfe", tall: 1100) }
    func testListEmptyAndError() {
        shoot(NavigationStack { ContestsView(app: app(), model: ContestsModel(contests: [])) }, "wettkaempfe-leer")
        shoot(NavigationStack { ContestsView(app: app(), model: ContestsModel(error: CONTEST_KEYS)) }, "wettkaempfe-schluessel")
    }

    private func contest(_ m: ContestModel, ranking: Bool, disc: String = "", cat: String = "", roles: [String] = [V.head_coach]) -> some View {
        NavigationStack { ContestView(app: app(roles), contests: model(), model: m, ranking: ranking, disc: disc, cat: cat) }
    }

    func testGrades() { shoot(contest(ContestModel(live()), ranking: false, disc: "SR"), "noten", tall: 1000) }
    func testGradeStates() {
        let m = ContestModel(live(), drafts: [ContestModel.key("a", "SR"): GradeDraft(text: "10.5", state: .bad), ContestModel.key("b", "SR"): GradeDraft(text: "9.35", state: .failed), ContestModel.key("c", "SR"): GradeDraft(text: "9.4", state: .idle)])
        shoot(contest(m, ranking: false, disc: "SR"), "noten-zustaende", tall: 1000)
    }
    func testGradesLargestDynamicType() { shoot(contest(ContestModel(live()), ranking: false, disc: "SR"), "noten", a11y: true) }
    func testRankingLive() { shoot(contest(ContestModel(live(), loadedAt: currentDate().addingTimeInterval(-8)), ranking: true), "rangliste-live", tall: 1500) }
    func testRankingLiveCategory() { shoot(contest(ContestModel(live()), ranking: true, cat: "K3"), "rangliste-live-k3", tall: 1500) }
    func testRankingClosed() { shoot(contest(ContestModel(closed("c2", "2026-11-07", "Kantonaler Gerätewettkampf", 5)), ranking: true), "rangliste-geschlossen", tall: 900) }
    func testPlainCoachSeesNoGradesOutsideLive() { shoot(contest(ContestModel(closed("c2", "2026-11-07", "Kantonaler Gerätewettkampf", 5)), ranking: false, roles: [V.coach]), "rangliste-leitung") }

    func testYearByCategory() { shoot(NavigationStack { ContestsView(app: app(), model: model(), tab: 1, cat: "K3") }, "jahresrangliste", tall: 1100) }
    func testYearWholeClub() { shoot(NavigationStack { ContestsView(app: app(), model: model(), tab: 1, byClub: true) }, "verein", tall: 700) }

    func testGymnast() {
        let list = [closed("c2", "2026-11-07", "Kantonaler Gerätewettkampf", 5), closed("c3", "2026-09-12", "Herbstwettkampf Musterdorf", 0), closed("c1", "2025-05-10", "Regionalmeisterschaft", -10)]
        shoot(NavigationStack { GymnastView(app: app(), contests: model(), personId: "a", list: list) }, "turnerin", tall: 1300)
    }

    func testStartTile() {
        let a = app(); a.contests = model()
        shoot(StartView(app: a, model: StartModel(days: [], open: [])), "start-live", tall: 900)
    }
}
