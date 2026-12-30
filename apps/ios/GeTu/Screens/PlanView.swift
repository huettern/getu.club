import SwiftUI

/// One range for table, day list and navigator: two weeks from `from`; the UI state of the screen lives here too, so snapshots can set it.
@Observable @MainActor
final class PlanModel {
    var from = mondayOf(today())
    var all: [Day]?
    var people: [Components.Schemas.Person]?
    var error = false
    var table = false
    /// "all" or a training id.
    var tid = "all"
    var mine = false
    var selDate: String?
    var selGs: String?
    var editing = false
    var pickTraining = false
    var past = false
    var absenceFor: AbsenceTarget?

    init(from: String? = nil, all: [Day]? = nil, people: [Components.Schemas.Person]? = nil, error: Bool = false) {
        if let from { self.from = from }
        self.all = all; self.people = people; self.error = error
    }

    func reload() async {
        let from = self.from
        do {
            let all = try await planDays(from, addDays(from, 13), await owners())
            guard from == self.from, !Task.isCancelled else { return } // the navigator moved on while this was loading
            self.all = all; error = false
        } catch {
            if !Task.isCancelled { self.error = true }
        }
    }

    func setFrom(_ f: String) {
        from = f; all = nil
        Task { await reload() }
    }

    func loadPeople() async {
        if people == nil {
            let names = await peopleNames()
            let l = try? await Api.call { try await Api.client.listPeople().ok.body.json }
            if !Task.isCancelled { people = l.map { renamed($0, names) } }
        }
    }

    func pick(_ date: String, _ gs: String) { selDate = date; selGs = gs }
    func close() { selDate = nil; selGs = nil; editing = false }

    /// The plan with the training filter and «Nur meine» applied.
    func flt(_ days: [Day], _ me: String) -> [Day] {
        let a = tid == "all" ? days : filterDays(days, tid, me)
        return mine ? filterDays(a, "mine", me) : a
    }
}

/// Trainingsplan: two-week navigator, Tage and Tabelle, group sheet, filter sheet, head-coach edit sheet.
struct PlanView: View {
    let app: AppModel
    @State private var model: PlanModel
    @State private var cancelAsk: CancelAsk?
    /// A cancel or restore is running; its buttons wait, so a second tap cannot start another.
    @State private var busy = false
    private struct CancelAsk { let sessions: [Session]; let message: String }
    @Environment(\.verticalSizeClass) private var heightClass
    @Environment(\.dynamicTypeSize) private var dts
    /// In landscape and at accessibility sizes a fixed header leaves no room for the plan, so it scrolls with it.
    private var headerScrolls: Bool { heightClass == .compact || dts.isAccessibilitySize }
    init(app: AppModel, model: PlanModel = PlanModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        if let me = app.me {
            @Bindable var m = model
            let now = today()
            let all = m.all ?? []
            let trainings = buildTable(all, m.from).trainings
            NavigationStack {
                VStack(spacing: 0) {
                    if !headerScrolls { header(trainings); Divider().overlay(Tok.line) }
                    if m.error { ErrorBox("Der Plan konnte nicht geladen werden.").padding(Tok.space4) }
                    if m.all == nil && !m.error { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity).padding(Tok.space6) }
                    if m.table { tableBody(me, all, now, trainings) } else { daysBody(me, all, now, trainings) }
                }
                .background(Tok.surface)
                .navigationTitle("Trainingsplan").lightBar()
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) { Button { m.setFrom(mondayOf(now)) } label: { Label("Heute", systemImage: "calendar") }.tint(Tok.petrol) }
                }
            }
            .alert("Fällt aus?", isPresented: Binding(get: { cancelAsk != nil }, set: { if !$0 { cancelAsk = nil } }), presenting: cancelAsk) { a in
                Button("Fällt aus", role: .destructive) { setStatus(a.sessions, V.cancelled) }
                Button("Abbrechen", role: .cancel) {}
            } message: { Text($0.message) }
            .task { if m.all == nil && !m.error { await m.reload() } }
            .onChange(of: app.tab) { _, t in if t == .plan { Task { await m.reload() } } } // the Start's claims change the plan
            .onChange(of: app.day) { _, d in m.setFrom(mondayOf(d)) }
            .sheet(item: $m.absenceFor) { AbsenceSheet(app: app, target: $0, onClose: { m.absenceFor = nil }, reload: { await m.reload() }) }
            .sheet(isPresented: $m.pickTraining) {
                PickerSheet(title: "Training", options: [Opt(id: "all", label: "Alle Trainings")] + trainings.map { Opt(id: $0.id, label: $0.name, square: true) }, selected: m.tid, onPick: { m.tid = $0; m.pickTraining = false }, onClose: { m.pickTraining = false })
            }
            .sheet(isPresented: Binding(get: { m.selGs != nil && groupOf(m) != nil }, set: { if !$0 { m.close() } })) {
                GroupSheetView(app: app, model: m)
            }
        }
    }

    private func groupOf(_ m: PlanModel) -> GroupSession? {
        m.all?.first { $0.date == m.selDate }?.sessions.flatMap(\.groups).first { $0.id == m.selGs }
    }

    private func header(_ trainings: [TableTraining]) -> some View {
        @Bindable var m = model
        return VStack(spacing: Tok.space2) {
            HStack {
                Button { m.setFrom(addDays(m.from, -7)) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }.accessibilityLabel("Vorherige Woche")
                Spacer()
                Text(tableRange(m.from)).tok("heading").foregroundStyle(Tok.ink)
                Spacer()
                Button { m.setFrom(addDays(m.from, 7)) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }.accessibilityLabel("Nächste Woche")
            }
            .foregroundStyle(Tok.petrol)
            Picker("Ansicht", selection: $m.table) { Text("Tage").tag(false); Text("Tabelle").tag(true) }.pickerStyle(.segmented)
            HStack(spacing: Tok.space2) {
                GChip(label: "Nur meine", selected: m.mine) { m.mine.toggle() }
                // On the web's Tabelle there is no training filter, only «Nur meine», so the training chip is hidden in the table view too.
                if !m.table { GChip(label: trainings.first { $0.id == m.tid }?.name ?? "Alle Trainings", selected: m.tid != "all", dropdown: true) { m.pickTraining = true } }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2).background(Tok.surfaceRaised)
    }

    // MARK: Tage

    private func daysBody(_ me: Components.Schemas.Me, _ all: [Day], _ now: String, _ trainings: [TableTraining]) -> some View {
        @Bindable var m = model
        let cards = m.flt(all, me.id).filter { !$0.sessions.isEmpty || (m.tid == "all" && !m.mine && !$0.calendar.isEmpty) }
        let earlier = cards.filter { $0.date < now }
        let shownCards = m.past ? cards : cards.filter { $0.date >= now }
        let next = nextTraining(all, now, me.id)
        return List {
            Section {
                if headerScrolls { header(trainings).buttonStyle(.borderless).listRowInsets(EdgeInsets()) }
                ApparatusLegend().listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            }
            if next != nil || (m.all != nil && cards.isEmpty) {
                Section {
                    if let next {
                        Button { m.pick(next.day.date, next.group.id) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("DEIN NÄCHSTES TRAINING").tok("caption").foregroundStyle(Tok.inkMuted)
                                Text("\(formatDay(next.day.date)) · \(next.group.group.name) · \(next.session.startTime)").tok("heading").foregroundStyle(Tok.ink).multilineTextAlignment(.leading)
                                let others = next.group.slots.compactMap { $0.person.flatMap { $0.id == me.id ? nil : $0.name } }
                                let line = [next.group.resources.joined(separator: " · "), others.isEmpty ? "" : "mit \(others.joined(separator: ", "))"].filter { !$0.isEmpty }.joined(separator: " · ")
                                if !line.isEmpty { Muted(line) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    if m.all != nil && cards.isEmpty { Text("In diesen zwei Wochen gibt es keine Trainings.").tok("body").foregroundStyle(Tok.ink) }
                }
            }
            if !earlier.isEmpty {
                Section { GButton(m.past ? "Frühere Tage ausblenden" : "Frühere Tage anzeigen (\(earlier.count))") { m.past.toggle() }.listRowBackground(Color.clear) } // default insets: at zero the section's rounded clip cuts the button's border
            }
            ForEach(shownCards, id: \.date) { d in daySection(d, me) }
        }
        .listStyle(.insetGrouped).scrollContentBackground(.hidden)
        .refreshable { await app.retryFailedKeys(); await m.reload() }
        // Swipe right = earlier week, left = later week.
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { v in
            guard abs(v.translation.width) > 64, abs(v.translation.width) > 2 * abs(v.translation.height) else { return }
            m.setFrom(addDays(m.from, v.translation.width > 0 ? -7 : 7))
        })
    }

    private func daySection(_ d: Day, _ me: Components.Schemas.Me) -> some View {
        Section {
            ForEach(d.sessions, id: \.id) { s in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Tok.space2) {
                        ColorSquare()
                        Text(s.training.name).tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink).strikethrough(s.status == V.cancelled).accessibilityAddTraits(.isHeader)
                    }
                    Muted("\(s.startTime)–\(s.endTime) · \(s.facility.name)")
                    if managesPlan(me) && !hasEnded(s.date, s.endTime) {
                        let off = s.status == V.cancelled
                        statusButton(off ? "Findet statt" : "Training absagen", of: "\(s.training.name), \(formatDay(d.date))") {
                            if off { setStatus([s], V.planned) }
                            else { cancelAsk = CancelAsk(sessions: [s], message: "\(s.training.name) am \(formatDay(d.date)) fällt dann aus.") }
                        }
                    }
                }
                .padding(.bottom, 2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .listRowBackground(Tok.color("sport-getu-soft"))
                .overlay(alignment: .bottom) { Rectangle().fill(Tok.color("sport-getu")).frame(height: 2).padding(.horizontal, -Tok.space4).offset(y: 10) }
                ForEach(s.groups, id: \.id) { g in groupRow(d, s, g, me) }
            }
        } header: {
            VStack(alignment: .leading, spacing: Tok.space2) {
                HStack(alignment: .bottom) {
                    Text(formatHeading(d.date)).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    Spacer()
                    VStack(alignment: .trailing) {
                        ForEach([(V.A, "Abwesend"), (V.E, "Eventuell")], id: \.1) { k, label in
                            let who = d.absences.filter { $0.kind == k }.map(\.person.name)
                            if !who.isEmpty { Muted("\(label): \(who.joined(separator: ", "))") }
                        }
                    }
                }
                // The whole day, not only what the training filter or «Nur meine» leaves of it.
                if managesPlan(me), let all = model.all?.first(where: { $0.date == d.date }), let t = dayToggle(all) {
                    let off = t.status == V.planned
                    statusButton(off ? "Tag findet statt" : "Ganzen Tag absagen", of: formatDay(d.date)) {
                        if off { setStatus(t.sessions, t.status) }
                        else { cancelAsk = CancelAsk(sessions: t.sessions, message: "Alle Trainings am \(formatDay(d.date)) fallen dann aus.") }
                    }
                }
                ForEach(d.calendar, id: \.id) { Muted(calendarText($0)) }
                ForEach(Array(d.clashes.enumerated()), id: \.offset) { _, c in
                    Text("Gerätekonflikt: \(c.from)–\(c.to) · \(c.facility.name) · \(resourceName(c.resource) ?? c.resource): \(c.groups.map(\.group).joined(separator: " und ")), die Halle hat nur \(c.capacity)")
                        .tok("label").foregroundStyle(Tok.absent)
                }
            }
            .textCase(nil)
        }
    }

    private func statusButton(_ title: String, of what: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).tok("label").fontWeight(.semibold).frame(minHeight: 44).contentShape(Rectangle()) }
            .buttonStyle(.borderless).foregroundStyle(Tok.petrol).disabled(busy)
            .accessibilityLabel("\(title), \(what)")
    }

    /// One request per session; the first failure stops, and the plan reloads either way.
    private func setStatus(_ sessions: [Session], _ status: TrainingStatus) {
        let m = model
        busy = true
        Task {
            await app.act(reload: { await m.reload() }) {
                for s in sessions { _ = try await Api.call { try await Api.client.patchSession(path: .init(id: s.id), body: .json(.init(status: status))).ok } }
                return "Gespeichert."
            }
            busy = false
        }
    }

    private func groupRow(_ d: Day, _ s: Session, _ g: GroupSession, _ me: Components.Schemas.Me) -> some View {
        let cancelled = s.status == V.cancelled || g.status == V.cancelled
        let take = canTake(d, s, g, me.id) && !hasEnded(s.date, s.endTime)
        let open = g.slots.first { $0.person == nil }
        let coach = me.roles.contains { COACH_ROLES.contains($0) }, ended = hasEnded(s.date, s.endTime)
        let away = (d.participantAbsences ?? []).filter { $0.groupId == g.group.id }
        let row = HStack(spacing: Tok.space2) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: Tok.space2) {
                    HStack(spacing: Tok.space1) { GroupDot(color: g.group.color); Text(g.group.name).tok("body").fontWeight(.bold).foregroundStyle(Tok.ink).strikethrough(cancelled) }
                    ForEach(g.resources, id: \.self) { Apparatus(code: $0) }
                    if cancelled { Text("Fällt aus").tok("caption").foregroundStyle(Tok.absent) }
                }
                coachesLine(g, me.id).tok("label").fontWeight(.regular).foregroundStyle(Tok.ink).lineLimit(1)
                ForEach(Set(g.slots.compactMap { untilWarning($0.until, s.endTime) }).sorted(), id: \.self) { Text($0).tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber) }
            }
            .padding(.vertical, Tok.space2)
            Spacer(minLength: 0)
            if take, let open {
                GTextButton("Übernehmen") { claim(open, g, d.date, s) }.fixedSize().buttonStyle(.borderless)
                    .accessibilityLabel("Übernehmen, \(g.group.name), \(formatDay(d.date))")
            } else {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Tok.inkMuted).accessibilityHidden(true)
            }
        }
        .frame(minHeight: 56)
        return VStack(alignment: .leading, spacing: 0) {
            row
            GroupAbsences(group: g.group.name, away: away, editable: coach && !ended) { a in
                model.absenceFor = AbsenceTarget(date: d.date, groupId: g.group.id, groupName: g.group.name, personId: a?.person.id, personName: a?.person.name, kind: a?.kind ?? V.A)
            }
        }
        .contentShape(Rectangle()).onTapGesture { model.pick(d.date, g.id) }
        .listRowBackground(g.holds(me.id) ? Tok.petrolSoft : Tok.surfaceRaised)
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isButton).accessibilityHint("Details").accessibilityIdentifier("plan.group")
    }

    private func claim(_ slot: CoachSlot, _ g: GroupSession, _ date: String, _ s: Session) {
        let m = model, id = slot.id
        Task {
            await app.act(reload: { await m.reload() }, undo: { _ = try await Api.call { try await Api.client.releaseSlot(path: .init(id: id)).ok } }) {
                _ = try await Api.call { try await Api.client.claimSlot(path: .init(id: id)).ok }
                return "\(g.group.name) am \(formatDay(date)) übernommen"
            }
        }
    }

    // MARK: Tabelle

    private func tableBody(_ me: Components.Schemas.Me, _ all: [Day], _ now: String, _ trainings: [TableTraining]) -> some View {
        let m = model
        let rot = buildRotated(all, m.from, me.id, onlyMine: m.mine)
        return ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                if headerScrolls { header(trainings) }
                ApparatusLegend(table: true)
                if m.all != nil && rot.trainings.isEmpty { Text(m.mine ? "Du hast in diesen zwei Wochen keine Trainings." : "Keine Trainings.").tok("body").foregroundStyle(Tok.ink).padding(.horizontal, Tok.space4) }
                else { PlanTableView(rot: rot, nextCol: rot.dates.firstIndex { $0.date >= now } ?? -1) { m.pick($0, $1) } }
                Muted("Zelle antippen öffnet die Gruppe.").padding(.horizontal, Tok.space4)
            }
            .padding(.top, headerScrolls ? 0 : Tok.space2)
        }
        .refreshable { await app.retryFailedKeys(); await m.reload() }
    }
}
