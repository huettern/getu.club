import SwiftUI

let COACH_ROLES: Set<Components.Schemas.Role> = [V.coach, V.head_coach, V.club_admin]
private func logKey(_ e: AttLog) -> String { "\(e.at.timeIntervalSince1970)|\(e.by.id)|\(e.group?.id ?? "")|\(e.entryKind ?? "")" }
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
    /// Person id to opened name over the people list, for the log; nil while it has not loaded.
    var people: [String: String]?
    /// The opened names of the owning lists, and the opened function of each person of the people list.
    var owned = Owners()
    var functions: [String: String] = [:]
    var empties: Set<String> = []
    var skips: Set<String> = []
    var loading = false
    var loadError = false
    var busy = false
    var error = ""
    /// Somebody else saved this day meanwhile: only «Neu laden» gets the save through.
    var stale = false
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
    /// Per date of the open list: how much is recorded and what the calendar says; only decorates the lines.
    var openDays: [String: CalDay] = [:]
    var planned: [String: Day] = [:]
    /// A «Kein Training» of the open list is being saved.
    var marking = false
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
    func personName(_ id: String) -> String { people.map { $0[id] ?? "gelöschte Person" } ?? "…" }
    var diff: [GroupDiff] { loaded.map { attendanceDiff($0.groups, present, empties, leaders, skips) } ?? [] }
    /// Everybody who leads a group now; a person who no longer leads cannot drive.
    var driving: [String] { loaded.map { l in fahrtRows(l.groups, leaders, names).map(\.id).filter(drivers.contains) } ?? [] }
    var dayChanged: Bool { loaded.map { kind != $0.kind || duration != $0.durationMin } ?? false }
    var driversChanged: Bool { loaded.map { Set(driving) != Set($0.drivers.map(\.id)) } ?? false }
    /// Something unsaved: worth a warning when leaving the day.
    var edits: Bool { loaded != nil && hasEdits(diff, dayChanged, driversChanged) }
    func leadersOf(_ g: AttGroup) -> [String] { leaders[entryKey(g)] ?? g.leaders.map(\.id) }

    private func fresh(_ raw: AttendanceDay) {
        let a = openedDay(raw, owned)
        loaded = a; present = presentIds(a.groups); kind = a.kind; duration = a.durationMin; leaders = [:]; drivers = Set(a.drivers.map(\.id))
        empties = []; skips = []; loading = false; loadError = false; busy = false; stale = false; error = ""; version += 1
    }

    /// `fresh`, with what was changed here and not saved yet put back on top.
    private func freshKeepingEdits(_ a: AttendanceDay) {
        guard let l = loaded else { return fresh(a) }
        let was = presentIds(l.groups), mine = present
        let day = dayChanged ? (kind, duration) : nil, driven = driversChanged ? drivers : nil
        let (lead, empty, skip) = (leaders, empties, skips)
        fresh(a)
        present = reapply(present, was, mine)
        if let day { (kind, duration) = day }
        if let driven { drivers = driven }
        (leaders, empties, skips) = (lead, empty, skip)
    }

    /// «Neu laden» after `list_stale`: the same day again, with the unsaved changes kept.
    func reload() async {
        loading = true
        await fetch(date, keep: true)
    }

    /// Picks the default day when none is set, then loads the day. Runs in its own task: leaving the tab must not cancel it into an error.
    func start() {
        guard !starting, loaded == nil, !loadError else { return }
        starting = true
        Task {
            defer { starting = false }
            let max = today()
            recent = (try? await Api.call { try await Api.client.getAttendanceCalendar(query: .init(from: addDays(max, -61), to: max, perSession: true)).ok.body.json })?.days ?? []
            if date.isEmpty { date = defaultDate(recent, max) }
            if loaded == nil && !loading && !loadError { load(date) }
        }
    }

    func load(_ d: String) {
        loading = true; loadError = false
        Task { await fetch(d) }
    }

    /// Pull to refresh: never over unsaved edits; a failed reload keeps the day on screen.
    func refresh() async {
        guard !edits, !loading, !date.isEmpty else { return }
        await fetch(date, keep: true)
    }

    @discardableResult private func fetch(_ d: String, keep: Bool = false) async -> Bool {
        do {
            let a = try await Api.call { try await Api.client.getAttendance(query: .init(date: d, perSession: true)).ok.body.json }
            // The leaders list only decorates; a failure must not hide the day.
            let people = try? await Api.call { try await Api.client.listPeople().ok.body.json }
            let o = await owners()
            guard d == date, !Task.isCancelled else { return false } // another day was picked meanwhile
            owned = o
            if let people {
                let listed = renamed(people, o.people)
                self.people = Dictionary(listed.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
                coaches = listed.filter { $0.roles.contains(where: COACH_ROLES.contains) }
                let k = KeyModel.current
                functions = Dictionary(people.map { ($0.id, k?.text($0.coachFunctionCt, plain: $0.coachFunction, .personFunction, row: $0.id) ?? $0.coachFunction) }, uniquingKeysWith: { a, _ in a })
            } else if !o.people.isEmpty {
                self.people = o.people
            }
            notice = ""
            if keep { freshKeepingEdits(a) } else { fresh(a) }
            return true
        } catch {
            guard d == date, !Task.isCancelled else { return false }
            if keep { loading = false; return false }
            // The old day must not stay under the new date: a save would write to the old one.
            loading = false; loadError = true; loaded = nil
            return false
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
        let r = try? await Api.call { try await Api.client.getAttendanceCalendar(query: .init(from: from, to: to, perSession: true)).ok.body.json }
        cal = Dictionary((r?.days ?? []).map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
    }

    private func edit(_ f: () -> Void) { f(); if !stale { error = "" } }
    func toggle(_ g: AttGroup, _ id: String) { let k = presentKey(g, id); edit { if present.contains(k) { present.remove(k) } else { present.insert(k) } } }
    func setAll(_ g: AttGroup, _ on: Bool) {
        let ids = (on ? allTargets(g.members) : g.members.filter { $0.moved != true }).map { presentKey(g, $0.id) }
        edit { if on { present.formUnion(ids) } else { present.subtract(ids) } }
    }
    func markEmpty(_ id: String) { edit { if empties.contains(id) { empties.remove(id) } else { empties.insert(id); skips.remove(id) } } }
    func markSkipped(_ id: String) { edit { if skips.contains(id) { skips.remove(id) } else { skips.insert(id); empties.remove(id) } } }

    /// The open list; a failure keeps an older list and otherwise shows the error box with retry.
    func loadTasks() async {
        tasksError = false
        guard let r = try? await Api.call({ try await Api.client.getMyTasks(query: .init(perSession: true, catchUp: true)).ok.body.json }) else {
            if !Task.isCancelled { tasksError = tasks == nil }
            return
        }
        let o = await owners()
        guard !Task.isCancelled else { return }
        tasks = r.attendance.map { named($0, o) }
        var cal: [CalDay] = [], plan: [Day] = []
        for w in dateWindows(r.attendance.map(\.date)) {
            cal += (try? await Api.call { try await Api.client.getAttendanceCalendar(query: .init(from: w.from, to: w.to, perSession: true)).ok.body.json })?.days ?? []
            plan += (try? await planDays(w.from, w.to, o)) ?? []
        }
        guard !Task.isCancelled else { return }
        openDays = Dictionary(cal.map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
        planned = Dictionary(plan.map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
    }

    /// «Kein Training» in the open list: records exactly `list` as empty and returns the entries that take it back.
    /// Throws `list_stale` when the day, read first, no longer has all of them open.
    func noTraining(_ date: String, _ list: [Gap]) async throws -> [GroupItem] {
        // As in `save`: who no admin has released yet still records attendance.
        do { _ = try await KeyModel.current?.beforeSeal([2]) } catch let e as ApiError where e.code == "keys_not_released" {}
        let day = try await Api.call { try await Api.client.getAttendance(query: .init(date: date, perSession: true)).ok.body.json }
        let diff = try list.map { t in
            guard let g = day.groups.first(where: { $0.group.id == t.group.id && $0.sessionId == t.sessionId }), g.recordedAt == nil, g.readOnly != true
            else { throw ApiError(status: 409, code: "list_stale") }
            return GroupDiff(groupId: g.group.id, sessionId: g.sessionId, added: [], removed: [], empty: true)
        }
        let body = Operations.saveAttendance.Input.Body.jsonPayload(groups: try sealedGroups(day, diff, KeyModel.current))
        let saved = try await Api.call { try await Api.client.saveAttendance(path: .init(date: date), query: .init(perSession: true), body: .json(body)).ok.body.json }
        await reloadShown(date)
        return diff.compactMap { d in
            saved.groups.first { entryKey($0) == d.key }.map { GroupItem(groupId: d.groupId, sessionId: d.sessionId, added: [], removed: [], rowId: $0.rowId, presentCount: 0, recordedAt: $0.recordedAt) }
        }
    }

    func undoNoTraining(_ date: String, _ entries: [GroupItem]) async throws {
        _ = try await Api.call { try await Api.client.saveAttendance(path: .init(date: date), query: .init(perSession: true), body: .json(.init(groups: entries))).ok }
        await reloadShown(date)
    }

    /// The day view must not keep showing what the open list just changed; unsaved marks stay.
    private func reloadShown(_ day: String) async {
        if loaded?.date == day && date == day { await fetch(day, keep: true) } else { version += 1 }
    }
    func setLeaders(_ g: AttGroup, _ ids: [String]) { edit { leaders[entryKey(g)] = ids } }
    func flipDriver(_ id: String) { edit { if drivers.contains(id) { drivers.remove(id) } else { drivers.insert(id) } } }
    func setDuration(_ m: Int?) { edit { duration = m } }
    /// A Fahrt (trip) belongs to a Wettkampf: another Tätigkeit (kind of day, such as Training) clears it.
    func setKind(_ k: AttendanceKind) { edit { kind = k; duration = durationFor(k, duration); if k != V.Wettkampf { drivers = [] } } }

    func body(_ l: AttendanceDay, _ diff: [GroupDiff]) throws -> Operations.saveAttendance.Input.Body.jsonPayload {
        saveRequest(l, kind, duration, driving, try sealedGroups(l, diff, KeyModel.current, functions: functions))
    }

    /// Saves everything in one request: the toast text, or nil when the save failed (the reason is in `error`, the edits stay).
    func save(meId: String) async -> String? {
        guard var l = loaded else { return nil }
        busy = true; error = ""
        do {
            // Present lists and Leitung functions are sealed; a change of kind, duration or trips alone carries neither.
            // Who no admin has released yet still records attendance, unlike every other sealed save.
            var opened = false
            if !self.diff.isEmpty { do { opened = try await KeyModel.current?.beforeSeal([2]) ?? false } catch let e as ApiError where e.code == "keys_not_released" {} }
            // The day was read without the key: it is read again, with the marks kept, or nothing is sent.
            if opened && l.date == date {
                guard await fetch(date, keep: true), let again = loaded, again.date == l.date else { throw ApiError(status: 0, code: "network") }
                l = again; busy = true
            }
            let diff = self.diff
            let b = try body(l, diff)
            let a = try await Api.call { try await Api.client.saveAttendance(path: .init(date: l.date), query: .init(perSession: true), body: .json(b)).ok.body.json }
            // An answer for a day no longer shown must not put it back under the new date.
            guard l.date == date else { busy = false; return "Gespeichert" }
            let seen = Set(l.log.map(logKey))
            let others = a.log.filter { !seen.contains(logKey($0)) && $0.by.id != meId }
            fresh(a)
            notice = others.isEmpty ? "" : "Seit dem Laden geändert: " + others.map { "\(logSentence($0, personName)) (\(nowTime($0.at)))" }.joined(separator: "; ")
            let names = diff.compactMap { d in l.groups.first { entryKey($0) == d.key }?.group.name }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
            return "Gespeichert · " + (names.isEmpty ? [a.kind] : names).joined(separator: ", ")
        } catch let e as ApiError where e.code == "list_stale" {
            busy = false
            if l.date == date { stale = true; error = "Jemand anderes hat diese Anwesenheit inzwischen gespeichert." }
            return nil
        } catch {
            busy = false
            if l.date == date { self.error = errText(error) }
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
                        else if let l = m.loaded { day(l, m).disabled(m.busy || m.loading) } // a save or load replaces what is marked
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
            .refreshable { await app.retryFailedKeys(); if m.openList { await m.loadTasks() } else if m.edits { app.show("Zuerst speichern, dann aktualisieren.") } else { await m.refresh() } }
            .safeAreaInset(edge: .bottom, spacing: 0) { if !m.openList && m.edits { saveBar(m) } }
            .background(Tok.surface)
            .navigationTitle("Anwesenheit").lightBar()
        }
        .task(id: "\(ObjectIdentifier(m).hashValue)|\(m.openList)|\(m.version)") { if m.openList { await m.loadTasks() } }
        .task(id: ObjectIdentifier(m)) { m.start() } // a fresh model (new login or club) loads itself
        .onChange(of: app.attendanceWish, initial: true) { _, w in apply(w) }
        .alert("Ungespeicherte Änderungen", isPresented: Binding(get: { m.pending != nil }, set: { if !$0 { m.pending = nil } })) {
            Button("Speichern") { if let d = m.pending { m.pending = nil; save { m.changeDate(d) } } }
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
            if let gid = m.adding, let g = m.loaded?.groups.first(where: { entryKey($0) == gid }) {
                let ids = m.leadersOf(g)
                PickerSheet(title: "Leitung hinzufügen", options: m.coaches.filter { !ids.contains($0.id) }.map { Opt(id: $0.id, label: $0.name) }, selected: "", search: true,
                            onPick: { m.setLeaders(g, ids + [$0]); m.adding = nil }, onClose: { m.adding = nil })
            }
        }
    }

    private func scroll(_ proxy: ScrollViewProxy) {
        guard let g = model.scrollTarget, let card = model.loaded?.groups.first(where: { $0.group.id == g }) else { return }
        model.scrollTarget = nil
        Task { proxy.scrollTo(entryKey(card), anchor: .top) }
    }

    /// A task or notification opens its day (never a later one than today) with the group in view; without a date the day stays.
    private func apply(_ w: AttendanceWish?) {
        guard let w else { return }
        app.attendanceWish = nil
        model.openList = false
        if let d = w.date, d <= today() { model.pickDay(d) }
        if let g = w.group { model.wantedGroup = g; model.scrollTarget = g }
    }

    /// Pinned above the tab bar while any group has unsaved changes.
    private func saveBar(_ m: AnwesendModel) -> some View {
        VStack(spacing: Tok.space2) {
            if !m.error.isEmpty { Text("\(m.error) Deine Änderungen sind noch da.").tok("label").foregroundStyle(Tok.absent).frame(maxWidth: .infinity, alignment: .leading) }
            if m.stale { GButton("Neu laden", primary: true) { Task { await m.reload() } }.disabled(m.loading).accessibilityIdentifier("anwesend.reload") }
            else { GButton(m.busy ? "Wird gespeichert …" : m.error.isEmpty ? "Speichern" : "Erneut versuchen", primary: true) { save() }.disabled(m.busy).accessibilityIdentifier("anwesend.save") }
        }
        .padding(Tok.space4).frame(maxWidth: .infinity).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
    }

    private func save(then: (() -> Void)? = nil) {
        guard let me = app.me else { return }
        let m = model
        Task {
            // The log names who recorded, which is the real person while acting as another.
            guard let text = await m.save(meId: me.actingBy?.id ?? me.id) else { return }
            then?()
            // The screen stays editable, so «Anpassen» only closes the note, which replaces the result card of the web page (apps/web/src/Anwesenheit.tsx).
            app.show(text, undo: {}, label: "Anpassen")
        }
    }

    @ViewBuilder private func day(_ l: AttendanceDay, _ model: AnwesendModel) -> some View {
        @Bindable var m = model
        let _ = app.day // «today» moves at midnight also under unsaved changes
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
        if m.showCal { MonthCard(model: m, max: max) }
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
        ForEach(mine, id: \.entryKey) { groupCard($0, model, overline: "Deine Gruppe", names: names) }
        if !others.isEmpty {
            Divider().overlay(Tok.line).frame(height: 2)
            Text("Weitere Gruppen").tok("heading").foregroundStyle(Tok.inkMuted).accessibilityAddTraits(.isHeader)
        }
        ForEach(others, id: \.entryKey) { groupCard($0, model, overline: nil, names: names) }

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
        if !m.edits { ErrorBox(m.error) } // with changes pending, the save bar shows the error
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
                            Muted("\(logSentence(e, m.personName)) · \(relTime(Int(currentDate().timeIntervalSince(e.at) * 1000)))")
                        }
                    }
                    Muted("Alle dürfen ergänzen und korrigieren. Gespeicherte Änderungen erscheinen hier mit Name und Zeit.")
                }
            }
            .padding(Tok.space4)
        }
        if !m.notice.isEmpty { GCard { Text(m.notice).tok("label").fontWeight(.regular).foregroundStyle(Tok.ink).padding(Tok.space4) } }
        Muted("Fehlt jemand? " + (manager ? "Turner:innen in der Web-App unter «Optionen › Turner:innen» anlegen und einer Gruppe zuteilen." : "Frag die Hauptleitung, ob sie die Turner:in anlegt."))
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
            ForEach(days, id: \.0) { openDay(m, $0, $1) }
        } else if m.tasksError {
            ErrorBox("Die offenen Gruppen konnten nicht geladen werden.")
            GButton("Nochmals versuchen") { Task { await m.loadTasks() } }
        } else { Muted("Lädt …") }
    }

    /// One day of the open list: the missing groups and what is known about the day, with «Erfassen» and «Kein Training».
    private func openDay(_ m: AnwesendModel, _ date: String, _ list: [Gap]) -> some View {
        let names = list.map(\.group.name).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }.joined(separator: ", ")
        let holiday = holidayLabel(m.planned[date], list)
        return GCard(edge: Tok.amber, edgeWidth: 2) {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text(formatHeading(date)).tok("label").foregroundStyle(Tok.inkMuted)
                Text(names).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                if let note = openNote(holiday, m.openDays[date]) { Muted(note) }
                GButton("Erfassen", primary: holiday == nil) { app.openAttendance(date: date, group: list[0].group.id) }
                    .accessibilityLabel("Erfassen, \(formatDay(date)), \(names)")
                GButton("Kein Training", primary: holiday != nil) { noTraining(m, date, list) }.disabled(m.marking)
                    .accessibilityLabel("Kein Training, \(formatDay(date)), \(names)")
            }
            .padding(Tok.space4)
        }
    }

    private func noTraining(_ m: AnwesendModel, _ date: String, _ list: [Gap]) {
        let who = [app.me?.id, app.me?.actingRole]
        // Somebody else recorded meanwhile: the list is loaded again and nothing is retried.
        let failed = { (e: Error) in app.show((e as? ApiError)?.code == "list_stale" ? "Inzwischen hat jemand anderes erfasst. Die Liste ist neu geladen." : errText(e)) }
        m.marking = true
        Task {
            do {
                let entries = try await m.noTraining(date, list)
                app.show("\(formatDay(date)): «Kein Training» erfasst.", undo: {
                    guard who == [app.me?.id, app.me?.actingRole] else { return }
                    Task {
                        do { try await m.undoNoTraining(date, entries); app.show("Rückgängig gemacht.") } catch { failed(error) }
                        await m.loadTasks()
                    }
                })
            } catch { failed(error) }
            await m.loadTasks()
            m.marking = false
        }
    }

    private func groupCard(_ g: AttGroup, _ model: AnwesendModel, overline: String?, names: [String: String]) -> some View {
        GroupCard(model: model, g: g, overline: overline, names: names).id(entryKey(g))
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
    /// Today, from the parent: a new day has to redraw the calendar.
    let max: String

    var body: some View {
        let m = model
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
        .task(id: "\(m.month)|\(m.version)|\(max)") { await m.loadMonth() }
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
