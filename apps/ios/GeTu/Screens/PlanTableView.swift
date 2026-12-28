import SwiftUI

private func short(_ date: String) -> String { "\(formatDay(date).prefix(2)) \(Int(date.suffix(2))!)." }

/// Phone table: rows are groups, columns dates. The group column stays pinned; when the date columns do not fit (min. 110 pt, three apparatus codes side by side; it grows with the text) they scroll and open at the next training day,
/// on a wide screen (iPad) they share the full width. The pinned layer (group names, training banners) lies over the scrolling cells; both use the same fixed row heights.
struct PlanTableView: View {
    let rot: Rotated
    let nextCol: Int
    let pick: (String, String) -> Void
    @ScaledMetric private var head: CGFloat = 74
    @ScaledMetric private var minCol: CGFloat = 110
    @ScaledMetric private var rowH: CGFloat = 56
    @ScaledMetric private var weekH: CGFloat = 32
    @ScaledMetric private var dateH: CGFloat = 40
    @ScaledMetric private var bannerH: CGFloat = 36

    private var totalHeight: CGFloat {
        weekH + dateH + rot.trainings.reduce(0) { $0 + bannerH + 2 + CGFloat($1.groups.count) * rowH }
    }

    var body: some View {
        GeometryReader { geo in
            let n = CGFloat(max(1, rot.dates.count))
            let col = max(minCol, (geo.size.width - head) / n)
            ZStack(alignment: .topLeading) {
                ScrollViewReader { proxy in
                    ScrollView(.horizontal, showsIndicators: false) {
                        grid(col).overlay(alignment: .topLeading) { Color.clear.frame(width: 1, height: 1).id("next").padding(.leading, CGFloat(max(0, nextCol)) * col) }
                    }
                    .onAppear { if col * n + head > geo.size.width && nextCol >= 0 { proxy.scrollTo("next", anchor: .leading) } }
                }
                pinned
            }
        }
        .frame(height: totalHeight)
        .background(Tok.surfaceRaised)
    }

    private func cellBox<C: View>(_ w: CGFloat, _ h: CGFloat, _ bg: Color, @ViewBuilder _ c: () -> C) -> some View {
        c().frame(width: w, height: h).background(bg).overlay(Rectangle().stroke(Tok.line, lineWidth: 0.5))
    }

    /// The scrolling layer: week and date headers, then the cells of each group; the first `head` points are left for the pinned column.
    private func grid(_ col: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Color.clear.frame(width: head)
                ForEach(Array(rot.weeks.enumerated()), id: \.offset) { _, w in cellBox(col * CGFloat(w.span), weekH, Tok.surfaceRaised) { Text(w.label).tok("caption").foregroundStyle(Tok.ink) } }
            }
            HStack(spacing: 0) {
                Color.clear.frame(width: head)
                ForEach(Array(rot.dates.enumerated()), id: \.offset) { i, x in
                    cellBox(col, dateH, i == nextCol ? Tok.petrolSoft : Tok.surfaceRaised) {
                        VStack(spacing: 0) {
                            Text(short(x.date)).tok("caption").fontWeight(.bold).foregroundStyle(Tok.ink)
                            if let c = x.closed { Text(c).tok("caption").foregroundStyle(Tok.inkMuted).lineLimit(1) }
                        }
                        .padding(.horizontal, 2)
                    }
                }
            }
            ForEach(rot.trainings, id: \.id) { t in
                Color.clear.frame(height: bannerH + 2)
                ForEach(t.groups, id: \.id) { g in
                    HStack(spacing: 0) {
                        Color.clear.frame(width: head)
                        ForEach(Array(g.cells.enumerated()), id: \.offset) { i, c in cell(g, c, rot.dates[i], col) }
                    }
                }
            }
        }
        .frame(width: head + col * CGFloat(max(1, rot.dates.count)), alignment: .leading)
    }

    @ViewBuilder private func cell(_ g: RotGroup, _ c: RotCell, _ date: RotDate, _ col: CGFloat) -> some View {
        let bg = c.mine ? Tok.petrolSoft : Tok.surfaceRaised
        if date.closed != nil || c.cell == .none || c.gsId == nil {
            cellBox(col, rowH, bg) { Text("–").tok("body").foregroundStyle(Tok.inkMuted) }
                .accessibilityElement(children: .ignore).accessibilityLabel("\(g.name), \(formatDay(date.date)), kein Training")
        } else {
            Button { pick(date.date, c.gsId!) } label: {
                cellBox(col, rowH, bg) {
                    switch c.cell {
                    case .ok(let ds) where ds.isEmpty: Text("frei").tok("caption").foregroundStyle(Tok.inkMuted)
                    case .ok(let ds): HStack(spacing: 0) { ForEach(ds, id: \.self) { Apparatus(code: $0).frame(maxWidth: .infinity) } }
                    default: Text("Fällt aus").tok("caption").foregroundStyle(Tok.inkMuted).multilineTextAlignment(.center)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityLabel("\(g.name), \(formatDay(date.date))").accessibilityValue(spoken(c.cell)).accessibilityIdentifier("plan.cell")
        }
    }

    private func spoken(_ c: PlanCell) -> String {
        switch c {
        case .ok(let ds): ds.isEmpty ? "frei" : ds.map { apparatusName($0) ?? $0 }.joined(separator: ", ")
        default: "Fällt aus"
        }
    }

    /// The fixed layer over the scrolling one: header corner, training banners (full width), group names.
    private var pinned: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                cellBox(head, weekH + dateH, Tok.surfaceRaised) { Text("Gruppe").tok("caption").foregroundStyle(Tok.ink).padding(4).frame(maxWidth: .infinity, alignment: .leading) }
                Color.clear.allowsHitTesting(false)
            }
            ForEach(rot.trainings, id: \.id) { t in
                HStack(spacing: Tok.space2) {
                    ColorSquare()
                    Text("\(t.name) · \(t.time)").tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Tok.space2).frame(height: bannerH).frame(maxWidth: .infinity).background(Tok.color("sport-getu-soft"))
                Rectangle().fill(Tok.color("sport-getu")).frame(height: 2)
                ForEach(t.groups, id: \.id) { g in
                    HStack(spacing: 0) {
                        cellBox(head, rowH, g.cells.contains { $0.mine } ? Tok.petrolSoft : Tok.surfaceRaised) {
                            HStack(spacing: Tok.space1) { GroupDot(color: g.color); Text(g.name).tok("caption").fontWeight(.bold).foregroundStyle(Tok.ink).lineLimit(2) }.padding(.horizontal, 4).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        Color.clear.allowsHitTesting(false)
                    }
                }
            }
        }
    }
}
