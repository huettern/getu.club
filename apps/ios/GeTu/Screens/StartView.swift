import SwiftUI

typealias BoardEntry = Components.Schemas.BoardEntry

/// Plan of the next 14 days, open slots of the next 60 (the two queries of apps/web/src/Start.tsx); the UI state of the screen lives here too, so snapshots can set it.
@Observable @MainActor
final class StartModel {
    var days: [Day]?
    var open: [BoardEntry]?
    var gaps: [Gap] = []
    var error = false
    var refreshing = false
    var allTasks = false
    var allGroups = false
    /// The open slot whose conflict question is on screen.
    var confirm: String?
    /// "mine", "all" or "" (mine when there are own gaps).
    var view = ""
    /// Head coaches of a club with Anwesenheit also load their open attendances (set by the screen before it loads).
    var withTasks = false

    init(days: [Day]? = nil, open: [BoardEntry]? = nil, gaps: [Gap] = [], error: Bool = false) { self.days = days; self.open = open; self.gaps = gaps; self.error = error }

    func reload() async {
        refreshing = true
        let now = today()
        do {
            let names = await owners()
            let d = try await planDays(now, addDays(now, 14), names)
            // The board only decorates; its failure must not hide the plan. Neither do the tasks.
            let o = try? await Api.call { try await Api.client.listBoard(query: .init(state: "open", from: now, to: addDays(now, 60))).ok.body.json }
            let g = withTasks ? ((try? await Api.call { try await Api.client.getMyTasks(query: .init(perSession: true)).ok.body.json })?.attendance ?? []) : []
            if Task.isCancelled { refreshing = false; return }
            days = d; open = o?.map { named($0, names) }; gaps = g.map { named($0, names) }; error = false
        } catch {
            if !Task.isCancelled { self.error = true }
        }
        refreshing = false
    }
}

/// Start: greeting, open attendances (head coaches), the next training, the next training day, open slots.
struct StartView: View {
    @Environment(\.dynamicTypeSize) private var dts
    let app: AppModel
    @State private var model: StartModel
    init(app: AppModel, model: StartModel = StartModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        if let me = app.me {
            let plan = app.on(V.trainingsplan), attendance = app.on(V.attendance)
            let manager = me.roles.contains { $0 == V.head_coach || $0 == V.club_admin }
            NavigationStack {
                ScrollView {
                    content(me, plan: plan, attendance: attendance)
                        .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
                }
                .background(Tok.surface)
                .refreshable { await app.retryFailedKeys(); if plan { await model.reload() }; if app.on(V.contests) { await app.contests.reload() } }
                .toolbar(.hidden, for: .navigationBar)
                .task {
                    model.withTasks = attendance && manager
                    if plan && model.days == nil && !model.error { await model.reload() }
                    if app.on(V.contests) { await app.contests.reload() }
                }
                .onChange(of: app.tab) { _, t in if t == .start { Task { if plan { await model.reload() }; if app.on(V.contests) { await app.contests.reload() } } } } // other tabs change the plan and the contests
                .onChange(of: app.day) { Task { if plan { await model.reload() } } }
            }
        }
    }

    @ViewBuilder private func content(_ me: Components.Schemas.Me, plan: Bool, attendance: Bool) -> some View {
        @Bindable var m = model
        let now = today()
        let days = m.days ?? []
        let upcoming = myUpcoming(days, now, me.id)
        let next = upcoming.first
        let nday = nextTrainingDay(days, now)
        let open = m.open ?? []
        let nMine = m.gaps.filter { $0.mine == true }.count
        let mine = (m.view.isEmpty ? (nMine > 0 ? "mine" : "all") : m.view) == "mine"
        let shown = groupGaps(m.gaps, mine).flatMap(\.1)
        let phase = next.map { phaseOf($0.day.date, $0.session.startTime, $0.session.endTime, now, nowTime()) } ?? .upcoming
        VStack(alignment: .leading, spacing: Tok.space4) {
            if let club = app.club { ClubMark(club: club, rev: app.logoRev) }
            HStack {
                VStack(alignment: .leading) {
                    Text(hoi(me.name)).tok("display").foregroundStyle(Tok.ink)
                    Muted(formatHeading(today()))
                }
                Spacer()
                Button { app.tab = .mehr } label: {
                    Initial(name: me.name)
                }
                .accessibilityLabel(me.name.isEmpty ? "Mehr" : "Mehr, \(me.name)")
            }
            if m.error { ErrorBox("Der Plan konnte nicht geladen werden.") }
            if !m.gaps.isEmpty { gapsPanel(shown, nMine: nMine, mine: mine) }
            if app.on(V.contests) {
                ForEach(app.contests.live, id: \.id) { liveCard($0) }
            }
            // Plan, Leiterplanung and Anwesenheit belong to the club's features; with Trainingsplan off Start is only the greeting.
            if plan {
                nextCard(me, next: next, nday: nday, now: now, phase: phase, attendance: attendance)
                if let nday, m.allGroups { dayCard(me, nday, now: now) }
                if !open.isEmpty { openCard(open) }
                if upcoming.count > 1 && !open.isEmpty { listCard("Danach", Array(upcoming.dropFirst().prefix(3)), me) }
                // No open slot to take: your own next Einsätze instead.
                if open.isEmpty && !upcoming.isEmpty { listCard("Meine nächsten Einsätze", Array(upcoming.prefix(3)), me) }
            }
            if app.on(V.contests), let c = (app.contests.contests ?? []).filter({ $0.status == V.closed }).max(by: { ($0.date, $0.id) < ($1.date, $1.id) }) { lastClosedCard(c) }
        }
    }

    private func gapsPanel(_ shown: [Gap], nMine: Int, mine: Bool) -> some View {
        @Bindable var m = model
        return VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Offene Anwesenheiten").tok("heading").foregroundStyle(Tok.amber).accessibilityAddTraits(.isHeader)
            if nMine > 0 {
                Picker("Anzeige", selection: Binding(get: { mine ? "mine" : "all" }, set: { m.view = $0 })) {
                    Text("Meine (\(nMine))").tag("mine"); Text("Alle (\(m.gaps.count))").tag("all")
                }
                .pickerStyle(.segmented)
            }
            ForEach(groupByDate(m.allTasks ? shown : Array(shown.prefix(5))) { $0.date }, id: \.0) { d, list in
                Text(formatHeading(d)).tok("label").foregroundStyle(Tok.inkMuted).padding(.top, Tok.space2)
                GCard(edge: Tok.amber, edgeWidth: 2) {
                    ForEach(Array(list.enumerated()), id: \.offset) { i, t in
                        if i > 0 { Divider().overlay(Tok.line) }
                        Button { app.openAttendance(date: d, group: t.group.id) } label: {
                            VStack(alignment: .leading, spacing: 0) {
                                HStack(spacing: Tok.space2) {
                                    Text(t.group.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                                    if t.mine == true { Text("Deine").tok("caption").foregroundStyle(Tok.inkMuted) }
                                }
                                Text(gapLine(t)).tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber)
                            }
                            .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading).padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).accessibilityLabel("Anwesenheit \(formatDay(d)) · \(t.group.name)\(t.startTime.map { " · " + $0 } ?? "")")
                    }
                }
            }
            if shown.count > 5 { GTextButton(m.allTasks ? "Weniger anzeigen" : "Alle anzeigen (\(shown.count))") { m.allTasks.toggle() } }
        }
    }

    private func nextCard(_ me: Components.Schemas.Me, next: Upcoming?, nday: NextDay?, now: String, phase: Phase, attendance: Bool) -> some View {
        @Bindable var m = model
        return GCard(fill: Tok.color("sport-getu"), edge: Tok.color("sport-getu"), radius: Tok.radiusTile) {
            VStack(alignment: .leading, spacing: Tok.space2) {
                // The Start says «Nächstes Training»; «Dein nächstes Training» is the Trainingsplan's phone card.
                Button { app.tab = .plan } label: {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        Text(nextLabel(phase, next?.day.date == now, attendance).uppercased()).tok("caption").foregroundStyle(.white)
                        if let next {
                            WithDisc(g: next.group, color: .white) {
                                Text("\(formatHeading(next.day.date)) · \(startGroupLabel(next.group.group.name, next.group.group.level))").tok("heading").foregroundStyle(.white).multilineTextAlignment(.leading)
                            }
                            Text("\(next.session.startTime)–\(next.session.endTime) · \(next.session.facility.name) · \(coachNames(next.group, me.id))").tok("label").fontWeight(.regular).foregroundStyle(.white).fixedSize(horizontal: false, vertical: true)
                        } else if m.days != nil {
                            Text("Kein Training in den nächsten 14 Tagen").tok("heading").foregroundStyle(.white)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if let next, attendance, next.day.date <= now { Button("Anwesenheit erfassen") { app.openAttendance(date: today()) }.buttonStyle(GButtonStyle(textColor: Tok.color("sport-getu"))) }
                if nday != nil && !m.allGroups { Button("Alle Gruppen anzeigen") { m.allGroups = true }.buttonStyle(GButtonStyle(textColor: Tok.color("sport-getu"))) }
            }
            .padding(Tok.space4)
        }
    }

    /// The tile of a live contest: only while a contest is `live` (board Start-iOS).
    private func liveCard(_ c: CContest) -> some View {
        let p = progress(c)
        return VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Heute").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard(edge: Tok.petrol, edgeWidth: 2) {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    LivePill()
                    Text(c.name ?? "").tok("heading").foregroundStyle(Tok.ink)
                    Muted("\(p.done) von \(p.of) Noten")
                    GButton("Noten erfassen", primary: true) { app.openContest(c.id, ranking: false) }
                    GButton("Rangliste ansehen") { app.openContest(c.id, ranking: true) }
                }
                .padding(Tok.space4)
            }
        }
    }

    /// «Zuletzt abgeschlossen» of the Start board: the newest closed contest, a tap opens the Jahresrangliste.
    private func lastClosedCard(_ c: CContest) -> some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Zuletzt abgeschlossen").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard {
                Button { app.openContest(c.id, ranking: true, year: true) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(c.name ?? "").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink).multilineTextAlignment(.leading)
                            Muted("\(formatDate(c.date)), in der Jahresrangliste")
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

    private func dayCard(_ me: Components.Schemas.Me, _ nday: NextDay, now: String) -> some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Nächster Trainingstag · \(formatHeading(nday.day.date))" + (nday.day.date == now ? " (heute)" : "")).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard {
                ForEach(Array(slotGroups(nday.rows) { "\($0.session.startTime)–\($0.session.endTime)" }.enumerated()), id: \.offset) { si, slot in
                    if si > 0 { Divider().overlay(Tok.line) }
                    Text(slot.0).tok("label").foregroundStyle(Tok.inkMuted).padding(.leading, Tok.space4).padding(.top, Tok.space2)
                    ForEach(Array(slot.1.enumerated()), id: \.offset) { _, r in groupRow(r, me) }
                }
            }
            GTextButton("Alle \(nday.rows.count) Gruppen im Plan") { app.tab = .plan }
        }
    }

    private func groupRow(_ r: SessionGroup, _ me: Components.Schemas.Me) -> some View {
        let g = r.group, own = g.holds(me.id), c = coachParts(g, me.id)
        return VStack(alignment: .leading, spacing: 2) {
            Text(startGroupLabel(g.group.name, g.group.level) + (own ? " (Du)" : "")).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
            if g.resources.isEmpty { Muted("kein Geräteplan") } else { HStack(spacing: Tok.space2) { ForEach(g.resources, id: \.self) { Apparatus(code: $0) } } }
            if c.names.isEmpty && c.open == 0 { Muted("Leitung: –") }
            else {
                HStack {
                    (Text("Leitung: " + c.names.joined(separator: ", ") + (!c.names.isEmpty && c.open > 0 ? ", " : "")).foregroundStyle(Tok.inkMuted)
                        + (c.open > 0 ? Text((c.open > 1 ? "\(c.open)× " : "") + "Leitung offen").fontWeight(.semibold).foregroundStyle(Tok.amber) : Text("")))
                        .tok("label")
                    Spacer(minLength: 0)
                    if c.open > 0 { GTextButton("Übernehmen") { app.tab = .leitung }.fixedSize() }
                }
            }
            ForEach(Set(g.slots.compactMap { untilWarning($0.until, r.session.endTime) }).sorted(), id: \.self) { Text($0).tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber) }
        }
        .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading).padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2)
        .background(own ? Tok.petrolSoft : Tok.surfaceRaised)
        .contentShape(Rectangle()).onTapGesture { app.tab = .plan }
        .accessibilityAddTraits(.isButton)
    }

    private func openCard(_ open: [BoardEntry]) -> some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Offene Leitungsplätze (\(open.count))").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard {
                ForEach(Array(open.prefix(3).enumerated()), id: \.offset) { i, e in
                    if i > 0 { Divider().overlay(Tok.line) }
                    let date = formatDay(e.session.date), g = e.groupSession, label = startGroupLabel(g.group.name, g.group.level)
                    // At accessibility sizes the button goes below, or its word breaks.
                    let row = dts.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tok.space2)) : AnyLayout(HStackLayout(spacing: Tok.space2))
                    row {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(date) · \(label)").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                            Muted("\(e.session.startTime)–\(e.session.endTime) · \(e.session.training.name)")
                            if let c = e.myConflict { Text("Du leitest dann schon \(c.group.name)").tok("label").fontWeight(.regular).foregroundStyle(Tok.amber) }
                        }
                        .padding(.vertical, Tok.space2)
                        if !dts.isAccessibilitySize { Spacer(minLength: 0) }
                        GButton("Übernehmen") { if e.myConflict == nil { claim(e, date: date, label: label) } else { model.confirm = e.slot.id } }.frame(width: dts.isAccessibilitySize ? nil : 132)
                            .accessibilityLabel("Übernehmen, \(label), \(date)")
                    }
                    .frame(minHeight: 72).padding(.leading, Tok.space4).padding(.trailing, Tok.space2)
                }
            }
            GTextButton("Zur Leiterplanung") { app.tab = .leitung }
        }
        .alert(conflictQuestion(open.first { $0.slot.id == model.confirm }?.myConflict?.group.name ?? ""), isPresented: Binding(get: { model.confirm != nil }, set: { if !$0 { model.confirm = nil } })) {
            Button("Übernehmen") {
                if let e = open.first(where: { $0.slot.id == model.confirm }) { claim(e, date: formatDay(e.session.date), label: startGroupLabel(e.groupSession.group.name, e.groupSession.group.level)) }
                model.confirm = nil
            }
            Button("Abbrechen", role: .cancel) { model.confirm = nil }
        }
    }

    private func listCard(_ title: String, _ list: [Upcoming], _ me: Components.Schemas.Me) -> some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text(title).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard {
                ForEach(Array(list.enumerated()), id: \.offset) { i, u in
                    if i > 0 { Divider().overlay(Tok.line) }
                    VStack(alignment: .leading, spacing: 2) {
                        WithDisc(g: u.group) { Text("\(formatDay(u.day.date)) · \(startGroupLabel(u.group.group.name, u.group.group.level))").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink) }
                        Muted("\(u.session.startTime)–\(u.session.endTime) · \(u.session.facility.name) · \(coachNames(u.group, me.id))")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(Tok.space4)
                }
            }
        }
    }

    private func claim(_ e: BoardEntry, date: String, label: String) {
        let m = model, id = e.slot.id
        let undo: (() async throws -> Void)? = canUndo(e.session.date, e.session.startTime) ? { _ = try await Api.call { try await Api.client.releaseSlot(path: .init(id: id)).ok } } : nil
        Task {
            await app.act(reload: { await m.reload() }, undo: undo) {
                _ = try await Api.call { try await Api.client.claimSlot(path: .init(id: id)).ok }
                return "Übernommen: \(date) · \(label)"
            }
        }
    }
}

/// The round avatar: the first letter of the name, a person icon while there is none.
struct Initial: View {
    let name: String
    var body: some View {
        Group { if name.isEmpty { Image(systemName: "person") } else { Text(String(name.prefix(1))) } }
            .tok("title").foregroundStyle(Tok.ink).frame(width: 48, height: 48).background(Tok.petrolSoft, in: Circle())
    }
}
