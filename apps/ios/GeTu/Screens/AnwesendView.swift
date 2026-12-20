import SwiftUI

private let COACH_ROLES: Set<Components.Schemas.Role> = [V.coach, V.head_coach, V.club_admin]
private func logKey(_ e: AttLog) -> String { "\(e.at.timeIntervalSince1970)|\(e.by.id)|\(e.text)" }
func slotLabel(_ g: AttGroup) -> String { g.startTime.map { "\($0)–\(g.endTime ?? "")" } ?? "Ohne Zeit" }

/// The Anwesenheit page (apps/web/src/Anwesenheit.tsx). Local edits live here (in `AppModel`, so they survive a tab switch); a load replaces them (the web query never refetches by itself).
/// The UI state of the screen lives here too, so snapshots can set it.
@Observable @MainActor
final class AnwesendModel {
    /// "" until the default day is known.
    var date = "" { didSet { if date.count >= 7 { month = String(date.prefix(7)) } } }
    var loaded: AttendanceDay?
    var present: Set<String> = []
    var kind: AttendanceKind = V.Training
    var duration: Int?
    /// Only the groups whose Leitung was edited here.
    var leaders: [String: [String]] = [:]
    var drivers: Set<String> = []
    var coaches: [Components.Schemas.Person] = []
    var empties: Set<String> = []
    var skips: Set<String> = []
    var loading = false
    var loadError = false
    var busy = false
    var error = ""
    var notice = ""
    /// Bumped by every load and save: the month calendar reloads on it.
    var version = 0
    /// The last weeks: they feed the default day and the jump link of an empty day.
    var recent: [CalDay] = []
    var month = ""
    var cal: [String: CalDay] = [:]
    /// Tests inject `cal`; the screen then does not fetch it.
    var fetchCalendar = true
    // screen state
    var slotFilter = ""
    var showLog = false
    /// «Offen»: the groups still open since the start of the course or season, instead of one day.
    var openList = false
    /// nil: the list has not loaded; a failed load leaves it nil too.
    var tasks: [Gap]?
    var tasksError = false
    /// nil: «Nur meine Gruppen» when the caller has groups among the open ones.
    var openMine: Bool?
    var showCal = false
    var pickKind = false
    var pickDuration = false
    var pickSlot = false
    /// nil: the default, «Nur meine Gruppen» when the caller has groups (and the wanted group is theirs).
    var onlyMine: Bool?
    var adding: String?
    /// The date waiting for the answer of the unsaved-changes dialog.
    var pending: String?
    /// The group a task or notification asked for: its card is highlighted by the default filter.
    var wantedGroup: String?
    /// One-shot: scroll this group into view once the day is loaded.
    var scrollTarget: String?
    private var starting = false

    init(loaded: AttendanceDay? = nil, date: String = "", error: Bool = false) {
        self.loaded = loaded; self.date = date; self.loadError = error
        if let loaded { fresh(loaded); self.date = loaded.date; month = loaded.date.prefix(7).description }
    }

    var names: [String: String] {
        Dictionary(coaches.map { ($0.id, $0.name) } + (loaded?.groups ?? []).flatMap { g in g.leaders.map { ($0.id, $0.name) } }, uniquingKeysWith: { a, _ in a })
    }
    var diff: [GroupDiff] { loaded.map { attendanceDiff($0.groups, present, empties, leaders, skips) } ?? [] }
    /// Everybody who leads a group now; a person who no longer leads cannot drive.
    var driving: [String] { loaded.map { l in fahrtRows(l.groups, leaders, names).map(\.id).filter(drivers.contains) } ?? [] }
    var dayChanged: Bool { loaded.map { kind != $0.kind || duration != $0.durationMin } ?? false }
    var driversChanged: Bool { loaded.map { Set(driving) != Set($0.drivers.map(\.id)) } ?? false }
    /// Something unsaved: worth a warning when leaving the day.
    var edits: Bool { loaded != nil && hasEdits(diff, dayChanged, driversChanged) }
    func leadersOf(_ g: AttGroup) -> [String] { leaders[g.group.id] ?? g.leaders.map(\.id) }

    private func fresh(_ a: AttendanceDay) {
        loaded = a; present = presentIds(a.groups); kind = a.kind; duration = a.durationMin; leaders = [:]; drivers = Set(a.drivers.map(\.id))
        empties = []; skips = []; loading = false; loadError = false; busy = false; error = ""; version += 1
    }

    /// Picks the default day when none is set, then loads the day. Runs in its own task: leaving the tab must not cancel it into an error.
    func start() {
        guard !starting, loaded == nil, !loadError else { return }
        starting = true
        Task {
            defer { starting = false }
            let max = today()
            recent = (try? await Api.call { try await Api.client.getAttendanceCalendar(query: .init(from: addDays(max, -61), to: max)).ok.body.json })?.days ?? []
            if date.isEmpty { date = defaultDate(recent, max) }
            if loaded == nil && !loading && !loadError { load(date) }
        }
    }

    func load(_ d: String) {
        loading = true; loadError = false
        Task {
            do {
                let a = try await Api.call { try await Api.client.getAttendance(query: .init(date: d)).ok.body.json }
                // The leaders list only decorates; a failure must not hide the day.
                let people = try? await Api.call { try await Api.client.listPeople().ok.body.json }
                guard d == date else { return } // another day was picked meanwhile
                if let people { coaches = people.filter { $0.roles.contains(where: COACH_ROLES.contains) } }
                notice = ""; fresh(a)
            } catch {
                guard d == date else { return }
                // The old day must not stay under the new date: a save would write to the old one.
                loading = false; loadError = true; loaded = nil
            }
        }
    }

    func changeDate(_ d: String) {
        guard d != date else { return }
        date = d; wantedGroup = nil; showCal = false; load(d)
    }

    /// The date buttons and the calendar: with unsaved edits the dialog asks first.
    func pickDay(_ d: String) {
        guard d != date else { return }
        if edits { pending = d } else { changeDate(d) }
    }

    func loadMonth() async {
        guard fetchCalendar, !month.isEmpty else { return }
        let from = month + "-01", to = monthGrid(month).last! ?? from
        // decorative: a failed load leaves the month without marks
        let r = try? await Api.call { try await Api.client.getAttendanceCalendar(query: .init(from: from, to: to)).ok.body.json }
        cal = Dictionary((r?.days ?? []).map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
    }

    private func edit(_ f: () -> Void) { f(); error = "" }
    func toggle(_ id: String) { edit { if present.contains(id) { present.remove(id) } else { present.insert(id) } } }
    func setAll(_ g: AttGroup, _ on: Bool) {
        let ids = g.members.filter { $0.moved != true }.map(\.id)
        edit { if on { present.formUnion(ids) } else { present.subtract(ids) } }
    }
    func markEmpty(_ id: String) { edit { if empties.contains(id) { empties.remove(id) } else { empties.insert(id); skips.remove(id) } } }
    func markSkipped(_ id: String) { edit { if skips.contains(id) { skips.remove(id) } else { skips.insert(id); empties.remove(id) } } }

    /// The open list; a failure keeps an older list and otherwise shows the error box with retry.
    func loadTasks() async {
        tasksError = false
        if let r = try? await Api.call({ try await Api.client.getMyTasks(query: .init(catchUp: true)).ok.body.json }) { tasks = r.attendance } else { tasksError = tasks == nil }
    }
    func setLeaders(_ g: AttGroup, _ ids: [String]) { edit { leaders[g.group.id] = ids } }
    func flipDriver(_ id: String) { edit { if drivers.contains(id) { drivers.remove(id) } else { drivers.insert(id) } } }
    func setDuration(_ m: Int?) { edit { duration = m } }
    /// A Fahrt (trip) belongs to a Wettkampf: another Tätigkeit (kind of day, such as Training) clears it.
    func setKind(_ k: AttendanceKind) { edit { kind = k; duration = durationFor(k, duration); if k != V.Wettkampf { drivers = [] } } }

    func body(_ diff: [GroupDiff], _ sent: [String]) -> Operations.saveAttendance.Input.Body.jsonPayload {
        .init(kind: kind, durationMin: duration, drivers: sent, groups: diff.map { .init(groupId: $0.groupId, added: $0.added, removed: $0.removed, leaders: $0.leaders, empty: $0.empty ? true : nil, skipped: $0.skipped ? true : nil) })
    }

    /// The toast text, or nil when the save failed (the reason is in `error`). `scope`: a group id saves only that group, "day" only Tätigkeit and Fahrten (trips), nil everything (the unsaved-changes dialog).
    func save(meId: String, scope: String? = nil) async -> String? {
        guard let l = loaded else { return nil }
        busy = true; error = ""
        do {
            let own = scope != nil && scope != "day"
            // a Fahrt is valid only for someone the server already knows as Leitung (plus this group's edit)
            let known = Set(fahrtRows(l.groups, own ? leaders.filter { $0.key == scope } : [:], names).map(\.id))
            let sent = kind == V.Wettkampf ? driving.filter { scope == nil || known.contains($0) } : []
            let diff = scope == "day" ? [] : own ? self.diff.filter { $0.groupId == scope } : self.diff
            let b = body(diff, sent)
            let a = try await Api.call { try await Api.client.saveAttendance(path: .init(date: l.date), body: .json(b)).ok.body.json }
            let seen = Set(l.log.map(logKey))
            let others = a.log.filter { !seen.contains(logKey($0)) && $0.by.id != meId }
            let note = others.isEmpty ? "" : "Seit dem Laden geändert: " + others.map { "\(logSentence($0)) (\(nowTime($0.at)))" }.joined(separator: "; ")
            if scope == nil { fresh(a); notice = note }
            else {
                // the saved group adopts the server's state, other groups keep their local edits
                let done = a.groups.filter { $0.group.id == scope }
                let gid = done.first?.group.id
                let doneIds = Set(done.flatMap { $0.members.map(\.id) })
                present = present.filter { !doneIds.contains($0) }.union(presentIds(done))
                let keep = kind == V.Wettkampf ? drivers.filter { !sent.contains($0) } : []
                loaded = a; self.kind = a.kind; duration = a.durationMin
                if let gid { empties.remove(gid); skips.remove(gid); leaders[gid] = nil }
                drivers = Set(a.drivers.map(\.id)).union(keep)
                busy = false; error = ""; notice = note; version += 1
            }
            let names = scope == nil
                ? diff.compactMap { d in l.groups.first { $0.group.id == d.groupId }?.group.name }
                : [l.groups.first { $0.group.id == scope }?.group.name ?? a.kind]
            return "Gespeichert · " + (names.isEmpty ? [a.kind] : names).joined(separator: ", ")
        } catch {
            busy = false; self.error = errText(error)
            return nil
        }
    }
}

/// Anwesenheit: any coach records any group of a day; per-group save, Leitung, Tätigkeit and Fahrten.
struct AnwesendView: View {
    let app: AppModel
    private let injected: AnwesendModel?
    init(app: AppModel, model: AnwesendModel? = nil) { self.app = app; injected = model }
    private var model: AnwesendModel { injected ?? app.attendance }

    var body: some View {
        @Bindable var m = model
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Tok.space4) {
                        Picker("Ansicht", selection: $m.openList) { Text("Kalender").tag(false); Text("Offen").tag(true) }.pickerStyle(.segmented)
                        if m.openList { openView(m) }
                        else if let l = m.loaded { day(l, m) }
                        else if m.loadError {
                            ErrorBox("Die Anwesenheit konnte nicht geladen werden.")
                            GButton("Nochmals versuchen") { m.load(m.date) }
                        } else { Muted("Lädt …") }
                    }
                    .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
                }
                .onChange(of: m.version, initial: true) { _, _ in scroll(proxy) }
                .onChange(of: m.scrollTarget) { _, _ in scroll(proxy) }
            }
            .background(Tok.surface)
            .navigationTitle("Anwesenheit").lightBar()
        }
        .task(id: "\(ObjectIdentifier(m).hashValue)|\(m.openList)|\(m.version)") { if m.openList { await m.loadTasks() } }
        .task(id: ObjectIdentifier(m)) { m.start() } // a fresh model (new login or club) loads itself
        .onChange(of: app.attendanceWish, initial: true) { _, w in apply(w) }
        .alert("Ungespeicherte Änderungen", isPresented: Binding(get: { m.pending != nil }, set: { if !$0 { m.pending = nil } })) {
            Button("Speichern") { if let d = m.pending { m.pending = nil; save(nil) { m.changeDate(d) } } }
            Button("Verwerfen", role: .destructive) { if let d = m.pending { m.pending = nil; m.changeDate(d) } }
            Button("Abbrechen", role: .cancel) { m.pending = nil }
        } message: { Text(m.loaded.map { saveSummary($0.groups, m.diff, m.dayChanged, m.driversChanged) } ?? "") }
        .sheet(isPresented: $m.pickKind) {
            PickerSheet(title: "Tätigkeit", options: ATTENDANCE_KINDS.map { Opt(id: $0.0, label: $0.0, sub: $0.1) }, selected: m.kind, onPick: { v in m.setKind(v); m.pickKind = false }, onClose: { m.pickKind = false })
        }
        .sheet(isPresented: $m.pickDuration) {
            PickerSheet(title: "Dauer", options: [Opt(id: "", label: "Keine Dauer")] + WETTKAMPF_MIN.map { Opt(id: String($0), label: durationLabel($0)) }, selected: m.duration.map(String.init) ?? "", onPick: { v in m.setDuration(Int(v)); m.pickDuration = false }, onClose: { m.pickDuration = false })
        }
        .sheet(isPresented: $m.pickSlot) {
            let slots = (m.loaded?.groups ?? []).map(slotLabel).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
            PickerSheet(title: "Zeige Gruppen", options: ([""] + slots).map { Opt(id: $0, label: $0.isEmpty ? "Alle" : $0) }, selected: m.slotFilter, onPick: { m.slotFilter = $0; m.pickSlot = false }, onClose: { m.pickSlot = false })
        }
        .sheet(isPresented: Binding(get: { m.adding != nil }, set: { if !$0 { m.adding = nil } })) {
            if let gid = m.adding, let g = m.loaded?.groups.first(where: { $0.group.id == gid }) {
                let ids = m.leadersOf(g)
                PickerSheet(title: "Leitung hinzufügen", options: m.coaches.filter { !ids.contains($0.id) }.map { Opt(id: $0.id, label: $0.name) }, selected: "", search: true,
                            onPick: { m.setLeaders(g, ids + [$0]); m.adding = nil }, onClose: { m.adding = nil })
            }
        }
    }

    private func scroll(_ proxy: ScrollViewProxy) {
        guard let g = model.scrollTarget, model.loaded?.groups.contains(where: { $0.group.id == g }) == true else { return }
        model.scrollTarget = nil
        Task { proxy.scrollTo(g, anchor: .top) }
    }

    /// A task or notification opens its day (never a later one than today) with the group in view; without a date the day stays.
    private func apply(_ w: AttendanceWish?) {
        guard let w else { return }
        app.attendanceWish = nil
        model.openList = false
        if let d = w.date, d <= today() { model.pickDay(d) }
        if let g = w.group { model.wantedGroup = g; model.scrollTarget = g }
    }

    private func save(_ scope: String?, then: (() -> Void)? = nil) {
        guard let me = app.me else { return }
        let m = model
        Task {
            guard let text = await m.save(meId: me.id, scope: scope) else { return }
            then?()
            // The screen stays editable, so «Anpassen» only closes the note, which replaces the result card of the web page (apps/web/src/Anwesenheit.tsx).
            app.show(text, undo: {}, label: "Anpassen")
        }
    }

    @ViewBuilder private func day(_ l: AttendanceDay, _ model: AnwesendModel) -> some View {
        @Bindable var m = model
        let max = today()
        let manager = app.me?.roles.contains { $0 == V.head_coach || $0 == V.club_admin } == true
        let slots = l.groups.map(slotLabel).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        let defaultMine = l.groups.contains { $0.mine } && !l.groups.contains { $0.group.id == m.wantedGroup && !$0.mine }
        let onlyMine = m.onlyMine ?? defaultMine
        let shown = l.groups.filter { (m.slotFilter.isEmpty || slotLabel($0) == m.slotFilter) && (!onlyMine || $0.mine) }
        let names = m.names

        HStack(spacing: Tok.space2) {
            Button { m.pickDay(addDays(m.date, -1)) } label: { Image(systemName: "chevron.left") }
                .buttonStyle(GButtonStyle()).frame(width: 56).accessibilityLabel("Vorheriger Tag")
            Button { m.showCal.toggle() } label: {
                HStack(spacing: Tok.space1) {
                    Text(formatDay(m.date) + (m.kind != V.Training ? " · \(m.kind)" : ""))
                    Image(systemName: m.showCal ? "chevron.up" : "chevron.down").font(.caption.weight(.semibold))
                }
            }
            .buttonStyle(GButtonStyle()).accessibilityLabel("\(formatDay(m.date)), Kalender \(m.showCal ? "schliessen" : "öffnen")").accessibilityIdentifier("anwesend.date")
            Button { m.pickDay(addDays(m.date, 1)) } label: { Image(systemName: "chevron.right") }
                .buttonStyle(GButtonStyle()).frame(width: 56).disabled(m.date >= max).accessibilityLabel("Nächster Tag")
        }
        if m.showCal { MonthCard(model: m) }
        if l.groups.isEmpty {
            GCard {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Text("Kein Training an diesem Tag.").tok("body").foregroundStyle(Tok.ink).accessibilityIdentifier("anwesend.empty")
                    if let jump = nearestTraining(m.recent, m.date, max) { GButton("Zum nächsten Training: \(formatDay(jump))") { m.pickDay(jump) } }
                }
                .padding(Tok.space4)
            }
        }
        if l.groups.contains(where: \.mine) && l.groups.contains(where: { !$0.mine }) {
            Picker("Anzeige", selection: Binding(get: { onlyMine ? 1 : 0 }, set: { m.onlyMine = $0 == 1 })) {
                Text("Alle Gruppen").tag(0); Text("Nur meine Gruppen").tag(1)
            }
            .pickerStyle(.segmented)
        }
        if slots.count > 1 {
            let opts = [""] + slots
            if opts.count <= 3 {
                VStack(alignment: .leading, spacing: Tok.space1) {
                    Text("Zeige Gruppen").tok("caption").foregroundStyle(Tok.inkMuted)
                    Picker("Zeige Gruppen", selection: $m.slotFilter) { ForEach(opts, id: \.self) { Text($0.isEmpty ? "Alle" : $0).tag($0) } }.pickerStyle(.segmented)
                }
            } else { PickerField(label: "Zeige Gruppen", value: m.slotFilter.isEmpty ? "Alle" : m.slotFilter) { m.pickSlot = true } }
        }

        let mine = shown.filter(\.mine), others = shown.filter { !$0.mine }
        ForEach(mine, id: \.group.id) { groupCard($0, model, overline: "Deine Gruppe", names: names) }
        if !others.isEmpty {
            Divider().overlay(Tok.line).frame(height: 2)
            Text("Weitere Gruppen").tok("heading").foregroundStyle(Tok.inkMuted).accessibilityAddTraits(.isHeader)
        }
        ForEach(others, id: \.group.id) { groupCard($0, model, overline: nil, names: names) }

        PickerField(label: "Tätigkeit", value: m.kind) { m.pickKind = true }
        Muted(ATTENDANCE_KINDS.first { $0.0 == m.kind }!.1 + ". Die Tätigkeit gilt für den ganzen Tag und alle Gruppen.")
        if m.kind == V.Trainingstag {
            VStack(alignment: .leading, spacing: Tok.space1) {
                Text("Dauer").tok("caption").foregroundStyle(Tok.inkMuted)
                Picker("Dauer", selection: Binding(get: { m.duration ?? 240 }, set: { m.setDuration($0) })) { ForEach(TRAININGSTAG_MIN, id: \.self) { Text("\($0) Min.").tag($0) } }.pickerStyle(.segmented)
            }
        }
        if m.kind == V.Wettkampf {
            PickerField(label: "Dauer", value: m.duration.map(durationLabel) ?? "Keine Dauer") { m.pickDuration = true }
            Muted("Optional. BASPO-Liste: 60, 75, 90, 120 … 300 Min.")
            Text("Fahrten").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            GCard {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Muted("Wer heute mit dem eigenen Auto an den Wettkampf fährt.")
                    ForEach(fahrtRows(l.groups, m.leaders, names), id: \.id) { r in
                        HStack(spacing: Tok.space2) {
                            VStack(alignment: .leading, spacing: 0) { Text(r.name).tok("body").foregroundStyle(Tok.ink); Muted("Leitung \(r.groups)") }
                            Spacer(minLength: 0)
                            GChip(label: "Fahrt", selected: m.drivers.contains(r.id)) { m.flipDriver(r.id) }
                        }
                    }
                    Muted("Hier stehen alle, die heute bei einer Gruppe als Leitung erfasst sind.")
                }
                .padding(Tok.space4)
            }
        }
        if m.dayChanged || m.driversChanged {
            GButton(m.dayChanged && m.driversChanged ? "Tätigkeit und Fahrten speichern" : m.dayChanged ? "Tätigkeit speichern" : "Fahrten speichern", primary: true) { save("day") }.disabled(m.busy)
        }
        ErrorBox(m.error)
        GCard {
            VStack(alignment: .leading, spacing: 6) {
                Button { m.showLog.toggle() } label: {
                    HStack { Text("Verlauf (\(l.log.count))"); Image(systemName: m.showLog ? "chevron.up" : "chevron.down").font(.caption.weight(.semibold)) }
                        .tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 48)
                }
                if m.showLog {
                    if l.log.isEmpty { Muted("Noch nichts erfasst.") }
                    ForEach(groupByDate(l.log) { $0.group?.name ?? "Fahrten" }, id: \.0) { title, es in
                        Text(title).tok("heading").foregroundStyle(Tok.ink)
                        ForEach(Array(es.enumerated()), id: \.offset) { _, e in
                            Muted("\(logSentence(e)) · \(relTime(Int(currentDate().timeIntervalSince(e.at) * 1000)))")
                        }
                    }
                    Muted("Alle dürfen ergänzen und korrigieren. Gespeicherte Änderungen erscheinen hier mit Name und Zeit.")
                }
            }
            .padding(Tok.space4)
        }
        if !m.notice.isEmpty { GCard { Text(m.notice).tok("label").fontWeight(.regular).foregroundStyle(Tok.ink).padding(Tok.space4) } }
        Muted("Fehlt jemand? " + (manager ? "Turner:innen in der Web-App unter Admin anlegen und einer Gruppe zuteilen." : "Frag die Hauptleitung, ob sie die Turner:in anlegt."))
    }

    /// «Offen»: the open groups of the whole club since the course or season start, newest day first; a tap opens that day.
    @ViewBuilder private func openView(_ m: AnwesendModel) -> some View {
        @Bindable var m = m
        if let tasks = m.tasks {
            let hasMine = tasks.contains { $0.mine == true }
            let mine = m.openMine ?? hasMine
            let days = groupGaps(tasks, mine)
            if hasMine && tasks.contains(where: { $0.mine != true }) {
                Picker("Anzeige", selection: Binding(get: { mine ? 1 : 0 }, set: { m.openMine = $0 == 1 })) { Text("Alle Gruppen").tag(0); Text("Nur meine Gruppen").tag(1) }.pickerStyle(.segmented)
            }
            if days.isEmpty { Muted("Alles erfasst.").accessibilityIdentifier("anwesend.offen.leer") }
            ForEach(days, id: \.0) { d, list in
                Text(formatDay(d)).tok("label").foregroundStyle(Tok.inkMuted)
                GCard(edge: Tok.amber, edgeWidth: 2) {
                    ForEach(Array(list.enumerated()), id: \.offset) { i, t in
                        if i > 0 { Divider().overlay(Tok.line) }
                        Button { app.openAttendance(date: d, group: t.group.id) } label: {
                            VStack(alignment: .leading, spacing: 0) {
                                HStack(spacing: Tok.space2) {
                                    Text(t.group.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                                    if t.mine == true { Text("Deine").tok("caption").foregroundStyle(Tok.inkMuted) }
                                }
                                Text("\(t.training.name) · nicht erfasst").tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber)
                            }
                            .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading).padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).accessibilityLabel("Anwesenheit \(formatDay(d)) · \(t.group.name)")
                    }
                }
            }
        } else if m.tasksError {
            ErrorBox("Die offenen Gruppen konnten nicht geladen werden.")
            GButton("Nochmals versuchen") { Task { await m.loadTasks() } }
        } else { Muted("Lädt …") }
    }

    private func groupCard(_ g: AttGroup, _ model: AnwesendModel, overline: String?, names: [String: String]) -> some View {
        GroupCard(model: model, g: g, overline: overline, names: names) { save($0) }.id(g.group.id)
    }
}

/// Labelled field that opens a picker sheet.
struct PickerField: View {
    let label: String
    let value: String
    let action: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space1) {
            Text(label).tok("caption").foregroundStyle(Tok.inkMuted).accessibilityHidden(true)
            Button(action: action) {
                HStack(spacing: Tok.space2) {
                    Text(value).tok("body").foregroundStyle(Tok.ink).lineLimit(1)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Tok.inkMuted)
                }
                .padding(.horizontal, Tok.space4).frame(minHeight: 56)
                .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1))
            }
            .buttonStyle(.plain).accessibilityLabel("\(label): \(value)")
        }
    }
}

/// Month calendar of the days with a training: green check = all recorded, amber ! = a group still open, dashed = still to come. Tap picks the day. Reloads after each save.
private struct MonthCard: View {
    let model: AnwesendModel

    var body: some View {
        let m = model, max = today()
        let mine = m.onlyMine ?? (m.loaded.map { l in l.groups.contains { $0.mine } && !l.groups.contains { $0.group.id == m.wantedGroup && !$0.mine } } ?? false)
        GCard {
            VStack(spacing: Tok.space2) {
                HStack {
                    Button { m.month = addMonths(m.month, -1) } label: { Image(systemName: "chevron.left") }
                        .buttonStyle(GButtonStyle()).frame(width: 56).accessibilityLabel("Vorheriger Monat")
                    Spacer()
                    Text(monthLabel(m.month)).tok("heading").foregroundStyle(Tok.ink)
                    Spacer()
                    Button { m.month = addMonths(m.month, 1) } label: { Image(systemName: "chevron.right") }
                        .buttonStyle(GButtonStyle()).frame(width: 56).disabled(addMonths(m.month, 1) + "-01" > max).accessibilityLabel("Nächster Monat")
                }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Tok.space1), count: 7), spacing: Tok.space1) {
                    ForEach(["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"], id: \.self) { Text($0).tok("caption").foregroundStyle(Tok.inkMuted) }
                    ForEach(Array(monthGrid(m.month).enumerated()), id: \.offset) { _, c in
                        if let c {
                            let d = dayFor(m.cal[c], mine)
                            CalendarDay(c: c, st: dayState(d, c, max), open: openLabel(d), selected: c == m.date, enabled: c <= max) { m.pickDay(c) }
                        } else { Color.clear.frame(height: 1) }
                    }
                }
                Muted("✓ alles erfasst · ! 2 offen = Gruppen noch nicht erfasst (bei «Nur meine Gruppen» deine) · gestrichelt geplant")
            }
            .padding(Tok.space4)
        }
        .task(id: "\(m.month)|\(m.version)") { await m.loadMonth() }
    }
}

private struct CalendarDay: View {
    let c: String
    let st: DayState
    let open: String
    let selected: Bool
    let enabled: Bool
    let onPick: () -> Void

    private var colors: (Color, Color, Color) {
        if selected { return (Tok.petrol, Tok.petrol, .white) }
        switch st {
        case .tracked: return (Tok.color("add-soft"), Tok.present, Tok.present)
        case .open: return (Tok.surfaceRaised, Tok.amber, Tok.amber)
        default: return (.clear, .clear, Tok.ink)
        }
    }

    var body: some View {
        let (bg, edge, fg) = colors
        let label = switch st {
        case .none: "kein Training"
        case .planned: "Training geplant"
        case .open: "noch nicht alles erfasst"
        case .tracked: "erfasst"
        }
        let shape = RoundedRectangle(cornerRadius: Tok.radiusMd)
        Button(action: onPick) {
            VStack(spacing: 0) {
                Text(String(Int(c.suffix(2))!) + (st == .tracked ? " ✓" : st == .open ? " !" : ""))
                    .tok("body").fontWeight(selected || st == .tracked || st == .open ? .bold : .regular).foregroundStyle(fg).lineLimit(1).minimumScaleFactor(0.5)
                if !open.isEmpty && st == .open { Text(open).tok("caption").foregroundStyle(fg).lineLimit(1).minimumScaleFactor(0.5) }
            }
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(bg, in: shape)
            .overlay(shape.stroke(edge, lineWidth: 1.5))
            .overlay { if st == .planned && !selected { shape.stroke(Tok.inkMuted, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])) } }
            .opacity(enabled ? 1 : 0.5)
        }
        .buttonStyle(.plain).disabled(!enabled)
        .accessibilityLabel("\(formatDay(c)), \(label)" + (!open.isEmpty && st == .open ? ", \(open)" : ""))
    }
}
