import SwiftUI

typealias ApiContest = Components.Schemas.Contest

/// The contest screens ask for the keys the sealed-only fields need (ADR 0019 amendment 7); without them the list says so instead of showing a raw 409.
let CONTEST_KEYS = "Die Schlüssel deines Vereins sind noch nicht eingerichtet. Ein Admin kann das in der Web-App tun."

func contestErrText(_ e: Error) -> String { (e as? ApiError)?.code == "key_setup_required" ? CONTEST_KEYS : errText(e) }

/// A grade as the server stores it: decimal digits, no sign, no leading zero, 0 to 1000 (crypto spec §5); nil for anything else.
func storedGrade(_ s: String) -> Int? { Int(s).flatMap { $0 >= 0 && $0 <= 1000 && String($0) == s ? $0 : nil } }

/// The contest with its sealed fields opened; a grade or category that does not open is not counted and said (`unreadable`).
@MainActor
func openContest(_ c: ApiContest) -> CContest {
    let k = KeyModel.current
    var bad = 0
    let entries = c.entries.map { e in
        CEntry(id: e.id, personId: e.personId, category: k?.open(e.categoryCt, .contestCategory, row: e.id) ?? UNREADABLE, disciplines: e.disciplines, scores: e.scores.compactMap { s in
            guard let v = k?.open(s.valueCt, .contestScore, row: s.id).flatMap(storedGrade) else { bad += 1; return nil }
            return CScore(id: s.id, discipline: s.discipline, value: v, valueCt: s.valueCt)
        })
    }
    return CContest(id: c.id, name: k?.open(c.nameCt, .contestName, row: c.id) ?? UNREADABLE, date: c.date, status: c.status, disciplines: c.disciplines, entries: entries, unreadable: bad)
}

/// Where the Start tile sends «Mehr»: a contest, on its grades or its ranking.
struct ContestWish: Hashable { var id: String; var ranking: Bool; var year = false }

/// The contests of the current season (list, Start tile) and of the season picked in the Jahresrangliste; names of the gymnasts and their groups.
@Observable @MainActor
final class ContestsModel {
    var contests: [CContest]?
    var year: [CContest]?
    var yearBack = 0
    var names: [String: String] = [:]
    var groups: [String: String] = [:]
    var startMonth = 8
    var startDay = 1
    var error = ""
    /// One model per opened contest, kept so a grade that did not save is still there on the way back.
    @ObservationIgnored var models: [String: ContestModel] = [:]

    func model(_ id: String) -> ContestModel {
        let m = models[id] ?? ContestModel(contests?.first { $0.id == id } ?? CContest(id: id, date: "", status: "", disciplines: [], entries: []))
        models[id] = m
        return m
    }
    var unsavedGrades: Bool { models.values.contains { !$0.drafts.isEmpty } }

    init(contests: [CContest]? = nil, year: [CContest]? = nil, names: [String: String] = [:], groups: [String: String] = [:], error: String = "") {
        self.contests = contests; self.year = year; self.names = names; self.groups = groups; self.error = error
    }

    var live: [CContest] { (contests ?? []).filter { $0.status == V.live } }
    func season(_ back: Int = 0) -> (from: String, to: String) { seasonRange(startMonth: startMonth, startDay: startDay, day: today(), back: back) }
    func name(_ id: String) -> String { names[id] ?? "–" }

    private func fetch(_ from: String, _ to: String) async throws -> [CContest] {
        await KeyModel.current?.clubLoaded()
        try Task.checkCancellation()
        return try await Api.call { try await Api.client.listContests(query: .init(from: from, to: to)).ok.body.json }.map(openContest)
    }

    func reload() async {
        do {
            if let s = try? await Api.call({ try await Api.client.getSeason().ok.body.json }) { startMonth = s.startMonth; startDay = s.startDay }
            let s = season()
            contests = try await fetch(s.from, s.to)
            error = ""
            await loadPeople()
            if yearBack != 0 || year != nil { await loadYear(yearBack) }
        } catch { if !Task.isCancelled { self.error = contestErrText(error) } }
    }

    func loadYear(_ back: Int) async {
        yearBack = back
        let s = season(back)
        do { year = try await fetch(s.from, s.to); error = "" } catch { if !Task.isCancelled { self.error = contestErrText(error) } }
    }

    /// Every contest of one gymnast, all seasons, with only their entry.
    func gymnast(_ id: String) async -> [CContest]? {
        await KeyModel.current?.clubLoaded()
        do { return try await Api.call { try await Api.client.listContests(query: .init(personId: id)).ok.body.json }.map(openContest) }
        catch { if !Task.isCancelled { self.error = contestErrText(error) }; return nil }
    }

    func loadPeople() async {
        guard let parts = try? await Api.call({ try await Api.client.listParticipants(query: .init(archived: true)).ok.body.json }) else { return }
        let people = (try? await Api.call { try await Api.client.listPeople().ok.body.json }) ?? []
        let groupList = (try? await Api.call { try await Api.client.listGroups().ok.body.json }) ?? []
        if Task.isCancelled { return }
        names = nameMap(parts + people)
        let gs = groupList.map { ($0.id, openedGroup($0).name) }
        let byId = Dictionary(gs, uniquingKeysWith: { a, _ in a })
        groups = Dictionary(parts.compactMap { p in p.groupIds.first.flatMap { byId[$0] }.map { (p.id, $0) } }, uniquingKeysWith: { a, _ in a })
    }
}

/// One rank line of a list: rank, name with a line below, the score, and optionally the grades per apparatus.
struct RankLine: View {
    let rank: Int?
    let name: String
    let sub: String
    let score: String
    var cells: [(code: String, text: String)] = []
    @ScaledMetric private var scoreSize: CGFloat = 26
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            HStack(spacing: 12) {
                Text(rank.map(String.init) ?? "–").tok("label").fontWeight(.bold).foregroundStyle(rank == 1 ? .white : Tok.ink)
                    .frame(width: 32, height: 32).background(rank == 1 ? Tok.petrol : Tok.petrolSoft, in: Circle())
                VStack(alignment: .leading, spacing: 0) {
                    Text(name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                    if !sub.isEmpty { Muted(sub) }
                }
                Spacer(minLength: 0)
                Text(score).font(.system(size: scoreSize, weight: .bold)).monospacedDigit().foregroundStyle(Tok.ink)
            }
            if !cells.isEmpty {
                HStack(spacing: 0) {
                    ForEach(cells, id: \.code) { c in
                        VStack(spacing: 0) { Apparatus(code: c.code); Text(c.text).tok("label").monospacedDigit().foregroundStyle(Tok.ink) }.frame(maxWidth: .infinity)
                    }
                }
            }
        }
        .padding(.horizontal, Tok.space4).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// «Wettkämpfe» and «Jahresrangliste» under «Mehr» (boards Wettkaempfe-iOS, Jahresrangliste-iOS, Verein-iOS).
struct ContestsView: View {
    let app: AppModel
    @State private var tab: Int
    @State private var go: ContestWish?
    @State private var byClub = false
    @State private var cat = ""
    let model: ContestsModel

    init(app: AppModel, model: ContestsModel? = nil, tab: Int = 0, byClub: Bool = false, cat: String = "") {
        self.app = app; self.model = model ?? app.contests; _tab = State(initialValue: tab); _byClub = State(initialValue: byClub); _cat = State(initialValue: cat)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                Picker("Bereich", selection: $tab) { Text("Wettkämpfe").tag(0); Text("Jahresrangliste").tag(1) }.pickerStyle(.segmented)
                ErrorBox(model.error)
                if tab == 0 { list } else { yearList }
            }
            .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .background(Tok.surface)
        .navigationTitle("Wettkämpfe").navigationBarTitleDisplayMode(.inline)
        .refreshable { await app.retryFailedKeys(); await model.reload() }
        .onChange(of: app.day) { Task { await model.reload() } }
        .navigationDestination(item: $go) { w in ContestView(app: app, contests: model, id: w.id, ranking: w.ranking) }
        .task {
            if let w = app.contestWish { app.contestWish = nil; if w.year { tab = 1 } else { go = w } }
            if model.contests == nil || tab == 0 { await model.reload() }
        }
        .task(id: tab) { if tab == 1 && model.year == nil { await model.loadYear(model.yearBack) } }
    }

    // MARK: Wettkämpfe

    @ViewBuilder private var list: some View {
        let all = model.contests
        let live = model.live
        let planned = (all ?? []).filter { $0.status == "planned" }
        let closed = (all ?? []).filter { $0.status == V.closed }.sorted { $0.date > $1.date }
        if all == nil && model.error.isEmpty { ProgressView().frame(maxWidth: .infinity).padding(.top, Tok.space6) }
        else if all?.isEmpty == true { Muted("In dieser Saison gibt es noch keinen Wettkampf.") }
        ForEach(live, id: \.id) { c in
            let p = progress(c)
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("Heute, \(formatDate(c.date))").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                GCard(edge: Tok.petrol, edgeWidth: 2) {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        LivePill()
                        Text(c.name ?? "").tok("heading").foregroundStyle(Tok.ink)
                        Muted("\(p.done) von \(p.of) Noten")
                        GButton("Noten erfassen", primary: true) { go = ContestWish(id: c.id, ranking: false) }
                        GButton("Rangliste ansehen") { go = ContestWish(id: c.id, ranking: true) }
                    }
                    .padding(Tok.space4)
                }
            }
        }
        if !planned.isEmpty { section("Geplant", planned) }
        if !closed.isEmpty { section("Abgeschlossen, \(seasonLabel(model.season().from))", closed) }
        if all != nil { Muted("Anlegen und Turner:innen einteilen geht im Web am Computer.") }
    }

    private func section(_ title: String, _ l: [CContest]) -> some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text(title).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard {
                ForEach(Array(l.enumerated()), id: \.element.id) { i, c in
                    if i > 0 { Divider().overlay(Tok.line) }
                    Button { go = ContestWish(id: c.id, ranking: true) } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.name ?? "").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink).multilineTextAlignment(.leading)
                                Muted("\(formatDate(c.date)), " + (c.entries.isEmpty ? "noch keine Turner:innen" : "\(c.entries.count) Turner:innen"))
                            }
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color(.tertiaryLabel)).accessibilityHidden(true)
                        }
                        .frame(minHeight: 72).padding(.horizontal, Tok.space4).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: Jahresrangliste

    @ViewBuilder private var yearList: some View {
        let s = model.season(model.yearBack)
        let r = rankSeason(model.year ?? [], from: s.from, to: s.to)
        let cats = Array(Set(r.lists.map(\.category))).sorted { (CONTEST_PRESET.categories.firstIndex(of: $0) ?? 99, $0) < (CONTEST_PRESET.categories.firstIndex(of: $1) ?? 99, $1) }
        let shownCat = cats.contains(cat) ? cat : cats.first ?? ""
        let byId = Dictionary((model.year ?? []).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        Menu {
            ForEach(0..<4, id: \.self) { b in Button(seasonLabel(model.season(b).from)) { Task { await model.loadYear(b) } } }
        } label: {
            HStack { Text(seasonLabel(s.from)); Spacer(); Image(systemName: "chevron.down") }.tok("body").foregroundStyle(Tok.ink)
                .padding(.horizontal, Tok.space4).frame(minHeight: 48).background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).stroke(Tok.inkMuted, lineWidth: 1))
        }
        .accessibilityLabel("Saison, \(seasonLabel(s.from))")
        Picker("Ansicht", selection: $byClub) { Text("Nach Kategorie").tag(false); Text("Ganzer Verein").tag(true) }.pickerStyle(.segmented)
        if model.year == nil && model.error.isEmpty { ProgressView().frame(maxWidth: .infinity) }
        else if byClub {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("Ganzer Verein").tok("heading").foregroundStyle(Tok.ink)
                Muted("Bester Durchschnitt pro Gerät. So zählen 4 und 5 Geräte gleich viel.")
                if r.club.isEmpty { Muted("In dieser Saison gibt es noch keine Noten.") }
                else { GCard { ForEach(Array(r.club.enumerated()), id: \.element.personId) { i, row in
                    if i > 0 { Divider().overlay(Tok.line) }
                    NavigationLink { GymnastView(app: app, contests: model, personId: row.personId) } label: {
                        RankLine(rank: row.rank, name: model.name(row.personId), sub: [row.category, model.groups[row.personId]].compactMap { $0 }.joined(separator: ", "), score: formatGrade(row.average))
                    }.buttonStyle(.plain)
                } } }
            }
        } else {
            if cats.isEmpty { Muted("In dieser Saison gibt es noch keine Noten.") }
            else { ScrollView(.horizontal, showsIndicators: false) { HStack { ForEach(cats, id: \.self) { c in GChip(label: c, selected: c == shownCat) { cat = c } } } } }
            ForEach(r.lists.filter { $0.category == shownCat }, id: \.count) { l in
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Text("\(l.category), \(l.count) Geräte").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    Muted("Bestes Total der Saison")
                    GCard { ForEach(Array(l.rows.enumerated()), id: \.element.personId) { i, row in
                        if i > 0 { Divider().overlay(Tok.line) }
                        let c = byId[row.contestId]
                        NavigationLink { GymnastView(app: app, contests: model, personId: row.personId) } label: {
                            RankLine(rank: row.rank, name: model.name(row.personId), sub: [c?.name, c.map { String(formatDate($0.date).prefix(6)) }].compactMap { $0 }.joined(separator: ", "), score: formatGrade(row.total),
                                     cells: (c?.disciplines ?? []).map { d in (d, c?.entries.first { $0.personId == row.personId }?.grade(d).map(formatGrade) ?? "–") })
                        }.buttonStyle(.plain)
                    } }
                }
            }
        }
    }
}

/// The black «Live» pill of the boards.
struct LivePill: View {
    var body: some View {
        HStack(spacing: 6) { Circle().fill(.white).frame(width: 8, height: 8); Text("Live").tok("label").fontWeight(.bold) }
            .foregroundStyle(.white).padding(.horizontal, 10).padding(.vertical, 4).background(Tok.ink, in: Capsule()).accessibilityLabel("Live")
    }
}
