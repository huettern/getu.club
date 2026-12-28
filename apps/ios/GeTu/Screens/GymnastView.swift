import Charts
import SwiftUI

/// One gymnast (Turnerin-iOS): personal and season best per category, best grades per apparatus, all contests. A coach shows it on the screen; gymnasts have no login.
struct GymnastView: View {
    let app: AppModel
    let contests: ContestsModel
    @ScaledMetric private var bestSize: CGFloat = 32
    @ScaledMetric private var totalSize: CGFloat = 22
    let personId: String
    @State private var list: [CContest]?
    @State private var cat = ""

    init(app: AppModel, contests: ContestsModel, personId: String, list: [CContest]? = nil, cat: String = "") {
        self.app = app; self.contests = contests; self.personId = personId; _list = State(initialValue: list); _cat = State(initialValue: cat)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                ErrorBox(contests.error)
                if let list { content(list) } else if contests.error.isEmpty { ProgressView().frame(maxWidth: .infinity).padding(.top, Tok.space6) }
            }
            .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .background(Tok.surface)
        .navigationTitle(contests.name(personId)).navigationBarTitleDisplayMode(.inline)
        .refreshable { list = await contests.gymnast(personId) ?? list }
        .task { if list == nil { list = await contests.gymnast(personId) } }
    }

    @ViewBuilder private func content(_ all: [CContest]) -> some View {
        let s = contests.season()
        let b = gymnastBests(all, personId: personId, from: s.from, to: s.to)
        let closed = all.filter { $0.status == V.closed && $0.entries.contains { $0.personId == personId && $0.started } }.sorted { ($0.date, $0.id) > ($1.date, $1.id) }
        let byId = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let cats = b.bests.reduce(into: [String]()) { if !$0.contains($1.category) { $0.append($1.category) } }
        // the category of the newest contest is the one the gymnast starts in now
        let now = closed.first?.entries.first { $0.personId == personId }?.category ?? ""
        let shown = cats.contains(cat) ? cat : cats.contains(now) ? now : cats.first ?? ""
        Muted([contests.groups[personId].map { "Gruppe \($0)" }, shown.isEmpty ? nil : "startet in \(shown)"].compactMap { $0 }.joined(separator: ", "))
        if closed.isEmpty { Muted("Noch kein abgeschlossener Wettkampf.") }
        if cats.count > 1 { ScrollView(.horizontal, showsIndicators: false) { HStack { ForEach(cats, id: \.self) { c in GChip(label: c, selected: c == shown) { cat = c } } } } }
        ForEach(b.bests.filter { $0.category == shown }, id: \.count) { x in
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("Bestleistung \(x.category), \(x.count) Geräte").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                GCard {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        Text(formatGrade(x.personal.total)).font(.system(size: bestSize, weight: .bold)).monospacedDigit().foregroundStyle(Tok.ink)
                        Muted([byId[x.personal.contestId]?.name, byId[x.personal.contestId].map { formatDate($0.date) }].compactMap { $0 }.joined(separator: ", "))
                        if let s = x.season {
                            Divider().overlay(Tok.line)
                            Text("Saisonbest \(formatGrade(s.total))").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                            Muted(byId[s.contestId].map { formatDate($0.date) } ?? "")
                        } else { Muted("Noch kein Start in dieser Saison.") }
                    }
                    .padding(Tok.space4)
                }
            }
        }
        let ds = b.disciplines.filter { $0.category == shown }
        if !ds.isEmpty {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("Bestnoten pro Gerät").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                GCard { ForEach(Array(ds.enumerated()), id: \.element.discipline) { i, d in
                    if i > 0 { Divider().overlay(Tok.line) }
                    HStack {
                        Apparatus(code: d.discipline, style: "label", color: Tok.ink)
                        Spacer()
                        Text(formatGrade(d.personal.value)).tok("body").fontWeight(.bold).monospacedDigit().foregroundStyle(Tok.ink)
                        Text(d.season.map { formatGrade($0.value) } ?? "–").tok("body").monospacedDigit().foregroundStyle(Tok.inkMuted).frame(width: 56, alignment: .trailing)
                    }
                    .padding(.horizontal, Tok.space4).frame(minHeight: 48)
                } }
                Muted("Gross die Bestnote in \(shown), daneben das Saisonbest.")
            }
        }
        chart(closed, byId)
        if !closed.isEmpty {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("Alle Wettkämpfe").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                GCard { ForEach(Array(closed.enumerated()), id: \.element.id) { i, c in
                    if i > 0 { Divider().overlay(Tok.line) }
                    if let e = c.entries.first(where: { $0.personId == personId }) {
                        VStack(alignment: .leading, spacing: Tok.space2) {
                            HStack {
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(c.name ?? "").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                                    Muted("\(formatDate(c.date)), \(e.category)")
                                }
                                Spacer(minLength: 0)
                                Text(formatGrade(e.total)).font(.system(size: totalSize, weight: .bold)).monospacedDigit().foregroundStyle(Tok.ink)
                            }
                            let tags = b.bests.filter { $0.personal.contestId == c.id && $0.category == e.category && $0.count == e.count }.map { "Bestleistung \($0.category)" }
                                + b.bests.filter { $0.season?.contestId == c.id && $0.category == e.category && $0.count == e.count }.map { _ in "Saisonbest" }
                            if !tags.isEmpty { HStack(spacing: 4) { ForEach(tags.sorted { $0 > $1 }, id: \.self) { Text($0).tok("caption").foregroundStyle(Tok.petrol).padding(.horizontal, 8).padding(.vertical, 2).background(Tok.petrolSoft, in: Capsule()) } } }
                            HStack(spacing: 0) { ForEach(e.disciplines, id: \.self) { d in
                                // the grade that is the personal best of its category is the strong one
                                let top = b.disciplines.contains { $0.category == e.category && $0.discipline == d && $0.personal.contestId == c.id }
                                VStack(spacing: 0) { Apparatus(code: d); Text(e.grade(d).map(formatGrade) ?? formatGrade(0)).tok("label").fontWeight(top ? .bold : .regular).monospacedDigit().foregroundStyle(Tok.ink) }.frame(maxWidth: .infinity)
                            } }
                        }
                        .padding(Tok.space4).accessibilityElement(children: .combine)
                    }
                } }
            }
        }
    }

    private struct Point: Identifiable { var id: String; var date: Date; var total: Int; var category: String; var label: String }

    /// «Entwicklung»: the total per contest at the latest apparatus count, one line per category, a dashed rule where the category changes.
    @ViewBuilder private func chart(_ closed: [CContest], _ byId: [String: CContest]) -> some View {
        let mine = closed.compactMap { c in c.entries.first { $0.personId == personId }.map { (c, $0) } }
        if let count = mine.first?.1.count {
            let pts = mine.filter { $0.1.count == count }.reversed().map { c, e in Point(id: c.id, date: dateOf(c.date), total: e.total, category: e.category, label: "\(c.name ?? ""), \(formatDate(c.date)): \(formatGrade(e.total))") }
            let cats = pts.reduce(into: [String]()) { if !$0.contains($1.category) { $0.append($1.category) } }
            let changes = zip(pts, pts.dropFirst()).filter { $0.category != $1.category }.map { Date(timeIntervalSince1970: ($0.date.timeIntervalSince1970 + $1.date.timeIntervalSince1970) / 2) }
            if pts.count > 1 {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Text("Entwicklung").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    GCard {
                        Chart {
                            ForEach(pts) { p in
                                LineMark(x: .value("Datum", p.date), y: .value("Total", Double(p.total) / 100), series: .value("Kategorie", p.category)).foregroundStyle(Tok.color("sport-getu"))
                                PointMark(x: .value("Datum", p.date), y: .value("Total", Double(p.total) / 100)).foregroundStyle(Tok.color("sport-getu"))
                                    .annotation(position: .top) { if p.id == pts.first?.id || p.id == pts.last?.id { Text(formatGrade(p.total)).tok("caption").foregroundStyle(Tok.ink) } }
                            }
                            ForEach(changes, id: \.self) { d in RuleMark(x: .value("Wechsel", d)).lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 4])).foregroundStyle(Tok.inkMuted) }
                        }
                        .chartYScale(domain: .automatic(includesZero: false))
                        .chartYAxis { AxisMarks(position: .leading) }
                        .chartXAxis { AxisMarks(values: pts.map(\.date)) { _ in AxisValueLabel(format: .dateTime.month(.twoDigits).year(.twoDigits), centered: false) } }
                        .frame(height: 190).padding(Tok.space4)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Total pro Wettkampf: " + cats.map { c in c + " " + pts.filter { $0.category == c }.map { formatGrade($0.total) }.joined(separator: ", ") }.joined(separator: ", danach "))
                    }
                }
            }
        }
    }
}
