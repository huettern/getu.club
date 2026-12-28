import SwiftUI

/// Open slots of the next 60 days (the query of apps/web/src/Board.tsx); the UI state of the screen lives here too, so snapshots can set it.
@Observable @MainActor
final class LeitungModel {
    var all: [BoardEntry]?
    var error = false
    /// "" = all trainings.
    var training = ""
    var possible = false
    var pick = false
    var later = false
    var confirm: String?
    var openDays: Set<String> = []

    init(all: [BoardEntry]? = nil, error: Bool = false) { self.all = all; self.error = error }

    func reload() async {
        let now = today()
        do { let l = try await Api.call { try await Api.client.listBoard(query: .init(state: "open", from: now, to: addDays(now, 60))).ok.body.json }; let o = await owners(); if !Task.isCancelled { all = l.map { named($0, o) }; error = false } }
        catch { if !Task.isCancelled { self.error = true } }
    }
}

/// Row of the list: colour square, bold title, muted lines, one action on the right.
struct SlotItem<Below: View, Action: View>: View {
    let t: Components.Schemas.TrainingRef
    let start: String
    let end: String
    let g: GroupSession
    var extra: String?
    var warn = false
    var co: String?
    @ViewBuilder var below: Below
    @ViewBuilder var action: Action
    @Environment(\.dynamicTypeSize) private var dts

    var body: some View {
        // At accessibility sizes the action goes below the title instead of squeezing it.
        let flow = dts.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tok.space2)) : AnyLayout(HStackLayout(spacing: Tok.space2))
        flow {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Tok.space2) {
                    ColorSquare()
                    HStack(spacing: Tok.space1) { GroupDot(color: g.group.color); WithDisc(g: g) { Text(startGroupLabel(g.group.name, g.group.level)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink) } }
                }
                Muted("\(t.name) · \(start)–\(end)" + (co != nil && g.resources.isEmpty ? " · ohne Geräteplan" : ""))
                if let co { Muted(co) }
                if let extra { Text(extra).tok("label").fontWeight(.regular).foregroundStyle(warn ? Tok.amber : Tok.inkMuted) }
                below
            }
            .padding(.vertical, Tok.space2)
            if !dts.isAccessibilitySize { Spacer(minLength: 0) }
            action
        }
        .frame(minHeight: 72).padding(.leading, Tok.space4).padding(.trailing, Tok.space2)
        .padding(.bottom, dts.isAccessibilitySize ? Tok.space2 : 0)
    }
}

/// Leiterplanung: the open slots of the next 60 days by day, filtered by training and «Nur möglich für mich»; next week and later are folded.
struct LeitungView: View {
    let app: AppModel
    @State private var model: LeitungModel
    @State private var showMine = false
    @Environment(\.dynamicTypeSize) private var dts
    init(app: AppModel, model: LeitungModel = LeitungModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        let from = today()
        let all = (m.all ?? []).filter { !hasEnded($0.session.date, $0.session.endTime) }
        let trainings = all.reduce(into: [Components.Schemas.TrainingRef]()) { r, e in if !r.contains(where: { $0.id == e.session.training.id }) { r.append(e.session.training) } }
        let shown = all.filter { (m.training.isEmpty || $0.session.training.id == m.training) && (!m.possible || $0.myConflict == nil) }
        let days = groupByDate(shown) { $0.session.date }
        let fold = foldDates(days.map(\.0), from)
        let by = Dictionary(days, uniquingKeysWith: { a, _ in a })
        let n = all.filter { $0.session.date < addDays(from, 14) }.count
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    if m.error { ErrorBox("Die Leiterplanung konnte nicht geladen werden.").padding(.horizontal, Tok.space4) }
                    if m.all == nil && !m.error { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity).padding(Tok.space6) }
                    if m.all?.isEmpty == true { Muted("Im Moment gibt es keine offenen Trainings.").padding(.horizontal, Tok.space4) }
                    if !all.isEmpty {
                        (Text("\(n) \(n == 1 ? "offener Platz" : "offene Plätze")").bold() + Text(" in den nächsten zwei Wochen")).tok("body").foregroundStyle(Tok.ink)
                            .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2).accessibilityIdentifier("leitung.summary")
                        GTextButton("Meine nächsten Trainings") { showMine = true }.padding(.horizontal, Tok.space2)
                        Text("Training:").tok("label").foregroundStyle(Tok.inkMuted).padding(.horizontal, Tok.space4)
                        FlowLayout(hSpacing: Tok.space2, vSpacing: Tok.space2) {
                            GChip(label: trainings.first { $0.id == m.training }?.name ?? "Alle Trainings", selected: !m.training.isEmpty, dropdown: true) { m.pick = true }
                            GChip(label: "Nur möglich für mich", selected: m.possible) { m.possible.toggle() }
                        }
                        .padding(.horizontal, Tok.space4)
                    }
                    ForEach(fold.open, id: \.self) { d in
                        HStack(alignment: .bottom) {
                            Text(formatHeading(d)).tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                            Spacer()
                            Text("\(by[d]!.count) offen").tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber)
                        }
                        .padding(.horizontal, Tok.space4).padding(.top, Tok.space4).padding(.bottom, Tok.space2)
                        list(by[d]!)
                    }
                    ForEach(groupByDate(fold.next) { mondayOf($0) }, id: \.0) { _, ds in
                        Text(weekLabel(ds[0], from)).tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                            .padding(.horizontal, Tok.space4).padding(.top, Tok.space4).padding(.bottom, Tok.space2)
                        ForEach(ds, id: \.self) { folded($0, by, days.count) }
                    }
                    if !fold.later.isEmpty {
                        GTextButton("Spätere Termine · \(fold.later.reduce(0) { $0 + by[$1]!.count }) offen") { m.later.toggle() }.padding(.horizontal, Tok.space2)
                        if isOpen(days.count, m.later) { ForEach(fold.later, id: \.self) { folded($0, by, days.count) } }
                    }
                    ApparatusLegend()
                }
                .padding(.vertical, Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
            }
            .background(Tok.surface)
            .refreshable { await app.retryFailedKeys(); await m.reload() }
            .navigationTitle("Leiterplanung").lightBar()
            .navigationDestination(isPresented: $showMine) { MeineView(app: app) }
        }
        .task { if m.all == nil && !m.error { await m.reload() } }
        .onChange(of: app.tab) { _, t in if t == .leitung { Task { await m.reload() } } } // other tabs change the open slots
        .onChange(of: app.day) { Task { await m.reload() } }
        .alert(conflictQuestion(all.first { $0.slot.id == m.confirm }?.myConflict?.group.name ?? ""), isPresented: Binding(get: { m.confirm != nil }, set: { if !$0 { m.confirm = nil } })) {
            Button("Übernehmen") { if let e = all.first(where: { $0.slot.id == m.confirm }) { take(e) }; m.confirm = nil }
            Button("Abbrechen", role: .cancel) { m.confirm = nil }
        }
        .sheet(isPresented: $m.pick) {
            PickerSheet(title: "Training", options: [Opt(id: "", label: "Alle Trainings")] + trainings.map { Opt(id: $0.id, label: $0.name, square: true) }, selected: m.training, onPick: { m.training = $0; m.pick = false }, onClose: { m.pick = false })
        }
    }

    private func list(_ entries: [BoardEntry]) -> some View {
        GCard {
            ForEach(Array(entries.enumerated()), id: \.offset) { i, e in
                let g = e.groupSession
                if i > 0 { Divider().overlay(Tok.line) }
                SlotItem(t: e.session.training, start: e.session.startTime, end: e.session.endTime, g: g, extra: e.myConflict.map { "Du leitest dann schon \($0.group.name)" }, warn: true, co: coLeadersLine(g.slots)) {
                    EmptyView()
                } action: {
                    GButton("Übernehmen") { if e.myConflict == nil { take(e) } else { model.confirm = e.slot.id } }.frame(width: dts.isAccessibilitySize ? nil : 132)
                        .accessibilityLabel("Übernehmen, \(startGroupLabel(g.group.name, g.group.level)), \(formatDay(e.session.date))")
                }
            }
        }
        .padding(.horizontal, Tok.space4)
    }

    @ViewBuilder private func folded(_ d: String, _ by: [String: [BoardEntry]], _ count: Int) -> some View {
        let on = isOpen(count, model.openDays.contains(d)), k = by[d]!.count
        Button { toggle(d) } label: {
            HStack(spacing: Tok.space2) {
                Text(formatHeading(d)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                Spacer()
                Text("\(k) offen").tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber)
                Image(systemName: on ? "chevron.up" : "chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(Tok.inkMuted)
            }
            .frame(minHeight: 48).padding(.horizontal, Tok.space4).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel("\(formatDay(d)), \(k) offen, \(on ? "einklappen" : "ausklappen")")
        if on { list(by[d]!) }
    }

    private func toggle(_ d: String) { if model.openDays.contains(d) { model.openDays.remove(d) } else { model.openDays.insert(d) } }

    private func take(_ e: BoardEntry) {
        let m = model, id = e.slot.id, date = formatDay(e.session.date), label = startGroupLabel(e.groupSession.group.name, e.groupSession.group.level)
        Task {
            await app.act(reload: { await m.reload() }, undo: { _ = try await Api.call { try await Api.client.releaseSlot(path: .init(id: id)).ok } }) {
                _ = try await Api.call { try await Api.client.claimSlot(path: .init(id: id)).ok }
                return "\(label) am \(date) übernommen"
            }
        }
    }
}
