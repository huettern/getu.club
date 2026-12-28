import SwiftUI

enum GradeState: Equatable { case idle, saving, failed, bad }
/// Somebody else's grade is stored where a save was refused: `score` nil means they removed it, `unreadable` that it does not open here.
struct Theirs: Equatable { var score: CScore?; var unreadable = false }
struct GradeDraft: Equatable { var text: String; var state: GradeState; var theirs: Theirs? = nil }

/// One open contest: its grades, the grades being typed (`drafts`) and the 15 s refresh. A draft stays until its grade is saved, and a refresh never touches it.
@Observable @MainActor
final class ContestModel {
    var contest: CContest
    var drafts: [String: GradeDraft] = [:]
    var error = ""
    /// Kept from an expired session: nothing is sent until the same person is back.
    var suspended = false
    /// The clock, injected so tests and snapshots pin it; `loadedAt` is when the grades were last confirmed by the server (a 304 too).
    var now: () -> Date = currentDate
    var loadedAt: Date
    private var etag: String?
    /// Counts finished saves; a refresh that started before one is dropped, as it would bring the old grade back.
    private var saves = 0
    /// Grades whose save is under way: one field saves one at a time, so a correction never overtakes the text before it.
    private var sending: Set<String> = []
    /// The id of a first grade, kept over retries: a save whose answer was lost must not come back under a second id, which the server refuses.
    private var ids: [String: String] = [:]
    /// The stored grade the user saw when editing began: a later refresh must not turn a save into a silent overwrite.
    private var base: [String: CScore?] = [:]
    /// Our last envelope per field, sent again as it is on a retry, and every one that may have arrived although its answer did not.
    private var sealed: [String: CScore] = [:]
    private var sent: [String: Set<String>] = [:]
    private var unsure: [String: CScore] = [:]

    init(_ c: CContest, drafts: [String: GradeDraft] = [:], loadedAt: Date? = nil) { contest = c; self.drafts = drafts; self.loadedAt = loadedAt ?? currentDate() }

    static func key(_ person: String, _ d: String) -> String { "\(person)|\(d)" }

    func entry(_ person: String) -> CEntry? { contest.entries.first { $0.personId == person } }

    private func score(_ person: String, _ d: String) -> CScore? { entry(person)?.scores.first { $0.discipline == d } }

    /// What the field shows: the draft, else the stored grade.
    func text(_ person: String, _ d: String) -> String {
        drafts[Self.key(person, d)]?.text ?? entry(person)?.grade(d).map(formatGrade) ?? ""
    }

    func edit(_ person: String, _ d: String, _ text: String) {
        let k = Self.key(person, d)
        // A focused field writes its text back: that is no edit, or the old grade would go out after a refresh brought a newer one.
        if text == self.text(person, d) { return }
        if drafts[k] == nil { base.updateValue(score(person, d), forKey: k) }
        // Typed back to the stored grade: nothing to save, unless a save under way or one that lost its answer may have changed it.
        if !sending.contains(k) && unsure[k] == nil && text == entry(person)?.grade(d).map(formatGrade) ?? "" { drafts[k] = nil; return }
        drafts[k] = GradeDraft(text: text, state: .idle)
    }

    /// Leaving the field; a failed save waits for «nochmals senden», a new edit or the end of the screen.
    func leaveField(_ person: String, _ d: String) async {
        if drafts[Self.key(person, d)]?.state != .failed { await commit(person, d) }
    }

    private func setScore(_ person: String, _ d: String, _ s: CScore?) {
        guard let i = contest.entries.firstIndex(where: { $0.personId == person }) else { return }
        contest.entries[i].scores.removeAll { $0.discipline == d }
        if let s { contest.entries[i].scores.append(s) }
    }

    /// Sends every typed grade and waits until no save is under way.
    func commitAll() async {
        var due = drafts.keys.sorted()
        repeat {
            for k in due {
                if let i = k.firstIndex(of: "|") { await commit(String(k[..<i]), String(k[k.index(after: i)...])) }
            }
            while !sending.isEmpty { try? await Task.sleep(for: .milliseconds(50)) }
            // Typed on while a save ran: that text is a new draft.
            due = drafts.filter { $0.value.state == .idle }.keys.sorted()
        } while !due.isEmpty && !suspended
    }

    /// Saves one grade on its own: empty clears it, a text that is no grade stays as «0.00 bis 10.00», a failed save keeps the text (`failed`).
    func commit(_ person: String, _ d: String) async {
        let k = Self.key(person, d)
        let waited = sending.contains(k)
        while sending.contains(k) { try? await Task.sleep(for: .milliseconds(50)) }
        // Leaving the field and the screen ask at once: a text that just failed is not sent twice.
        guard !suspended, let draft = drafts[k], !(waited && draft.state == .failed) else { return }
        let old = score(person, d)
        var seen: CScore? = base[k] ?? old
        let typed = draft.text.trimmingCharacters(in: .whitespaces)
        if !typed.isEmpty && parseGrade(typed) == nil { drafts[k] = GradeDraft(text: draft.text, state: .bad); return }
        let value = parseGrade(typed)
        // A first grade whose answer was lost is cleared under its own envelope.
        if value == nil && seen == nil, let u = unsure[k] { seen = u }
        // Clearing a field the user saw empty clears nothing, whatever somebody else entered meanwhile.
        else if value == old?.value || value == nil && seen == nil { drafts[k] = nil; return }
        let shown = value.map(formatGrade) ?? ""
        drafts[k] = GradeDraft(text: typed.isEmpty ? "" : shown, state: .saving)
        let text_ = typed.isEmpty ? "" : shown
        sending.insert(k); defer { sending.remove(k) }
        var mine: CScore?
        do {
            // Says why there is no key (locked, not released); no unlock sheet for contests.
            if value != nil { _ = try await KeyModel.current?.beforeSeal([2], ask: false) }
            while true {
                let id = seen?.id ?? ids[k] ?? newId()
                if seen == nil { ids[k] = id }
                mine = try value.map { try envelope(k, id, d, $0) }
                do {
                    let stored = try await send(person, d, mine, expected: seen?.valueCt)
                    setScore(person, d, stored)
                    base.updateValue(stored, forKey: k)
                    unsure[k] = nil
                    if mine == nil { ids[k] = nil }
                    break
                } catch let e as ApiError where e.stored != nil {
                    let row = e.stored?.row
                    let theirs = row.flatMap { r in KeyModel.current?.open(r.valueCt, .contestScore, row: r.id).flatMap(storedGrade).map { CScore(id: r.id, discipline: d, value: $0, valueCt: r.valueCt) } }
                    // Our own save whose answer was lost, not somebody else's grade.
                    if let theirs, let ct = theirs.valueCt, ct != seen?.valueCt, sent[k]?.contains(ct) == true { seen = theirs; base.updateValue(theirs, forKey: k); continue }
                    if let ct = mine?.valueCt { sent[k, default: []].insert(ct) }
                    drafts[k]?.theirs = Theirs(score: theirs, unreadable: row != nil && theirs == nil)
                    drafts[k]?.state = .failed
                    error = ""
                    return
                }
            }
            if let ct = mine?.valueCt { sent[k, default: []].insert(ct) }
            saves += 1; error = ""
            // typed on while saving: that text is still a draft
            if drafts[k]?.text == text_ { drafts[k] = nil }
        } catch {
            let e = error as? ApiError
            // Without an answer from the server the envelope may have been stored.
            if let m = mine, let ct = m.valueCt, e.map({ $0.status == 0 || $0.status >= 500 }) ?? true { sent[k, default: []].insert(ct); unsure[k] = m }
            if e?.code == "key_epoch_stale" { sealed[k] = nil }
            // The contest changed underneath: read it again and keep the typed value for «nochmals senden».
            if e?.code == "list_stale" { await refresh(); self.error = "" } else { self.error = contestErrText(error) }
            // A correction typed meanwhile is still to be sent.
            if drafts[k]?.text == text_ { drafts[k]?.state = .failed }
        }
    }

    private func envelope(_ k: String, _ id: String, _ d: String, _ value: Int) throws -> CScore {
        if let e = sealed[k], e.value == value, e.id == id { return e }
        guard let keys = KeyModel.current else { throw ApiError(status: 0, code: "key_setup_required") }
        try keys.checkWritable(2)
        guard let ct = keys.seal(String(value), .contestScore, row: id) else { throw ApiError(status: 0, code: "key_setup_required") }
        let e = CScore(id: id, discipline: d, value: value, valueCt: ct)
        sealed[k] = e
        return e
    }

    /// Stores `mine`, or clears the grade when it is nil, only while the server still holds `expected` (nil: no grade).
    /// By hand because the generated client leaves a null `expectedValueCt` out, which would overwrite.
    private func send(_ person: String, _ d: String, _ mine: CScore?, expected: String?) async throws -> CScore? {
        let path = "contests/\(contest.id)/entries/\(person)/scores/\(d)"
        guard let mine, let id = mine.id, let ct = mine.valueCt else {
            _ = try await Api.sendRaw("DELETE", path, query: expected.map { ["expectedValueCt": $0] } ?? [:])
            return nil
        }
        let body = try JSONSerialization.data(withJSONObject: ["id": id, "valueCt": ct, "expectedValueCt": expected.map { $0 as Any } ?? NSNull()])
        let s = try JSONDecoder.api.decode(Components.Schemas.ContestScore.self, from: try await Api.sendRaw("PUT", path, body: body, type: "application/json").0)
        return CScore(id: s.id, discipline: d, value: mine.value, valueCt: s.valueCt)
    }

    /// After a conflict: the typed grade replaces theirs.
    func keepMine(_ person: String, _ d: String) async {
        let k = Self.key(person, d)
        guard let t = drafts[k]?.theirs, !t.unreadable else { return }
        base.updateValue(t.score, forKey: k)
        drafts[k]?.theirs = nil; drafts[k]?.state = .idle
        await commit(person, d)
    }

    /// After a conflict: theirs stays and the typed one goes.
    func keepTheirs(_ person: String, _ d: String) {
        let k = Self.key(person, d)
        guard let t = drafts[k]?.theirs else { return }
        setScore(person, d, t.score)
        drafts[k] = nil
    }

    /// Asks again with `If-None-Match`; 304 changes nothing.
    func refresh() async {
        let before = saves
        // Grades that did not open are asked for again in full: the keys may have arrived since.
        if (contest.unreadable ?? 0) > 0 || contest.name == UNREADABLE { etag = nil }
        do {
            let r = try await Api.call { try await Api.client.getContest(path: .init(id: contest.id), headers: .init(If_hyphen_None_hyphen_Match: etag)) }
            if case .notModified = r { loadedAt = now(); error = ""; return }
            guard case .ok(let ok) = r, before == saves else { return }
            loadedAt = now()
            contest = openContest(try ok.body.json); etag = ok.headers.ETag; error = ""
        } catch { self.error = contestErrText(error) }
    }
}

private struct RefreshKey: Equatable { var live: Bool; var active: Bool }

/// One contest: grades by apparatus (Noten-iOS) and the ranking (Live-iOS, Geschlossen-iOS).
struct ContestView: View {
    let app: AppModel
    let contests: ContestsModel
    @State private var model: ContestModel
    @State private var ranking: Bool
    @State private var disc = ""
    @State private var cat = ""
    @FocusState private var focus: String?
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var dts
    @ScaledMetric private var fieldWidth: CGFloat = 88
    @ScaledMetric private var fieldHeight: CGFloat = 48
    @ScaledMetric private var gradeSize: CGFloat = 22

    init(app: AppModel, contests: ContestsModel, id: String, ranking: Bool) {
        self.app = app; self.contests = contests
        _model = State(initialValue: contests.model(id))
        _ranking = State(initialValue: ranking)
    }

    /// For snapshots: a model and the view state set.
    init(app: AppModel, contests: ContestsModel, model: ContestModel, ranking: Bool, disc: String = "", cat: String = "") {
        self.app = app; self.contests = contests; _model = State(initialValue: model); _ranking = State(initialValue: ranking); _disc = State(initialValue: disc); _cat = State(initialValue: cat)
    }

    private var c: CContest { model.contest }
    private var head: Bool { app.me?.roles.contains { $0 == V.head_coach || $0 == V.club_admin } == true }
    /// A plain coach writes grades only while the contest is live (409 `contest_not_live` otherwise); a head coach always.
    private var canGrade: Bool { head || c.status == V.live }

    var body: some View {
        ScrollViewReader { proxy in ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                header
                if canGrade {
                    Picker("Ansicht", selection: $ranking) { Text("Noten").tag(false); Text("Rangliste").tag(true) }.pickerStyle(.segmented)
                }
                ErrorBox(model.error)
                if let n = c.unreadable, n > 0 { ErrorBox("\(n) Noten lassen sich nicht lesen. Sie zählen nicht.") }
                if ranking || !canGrade { rankingView } else { gradesView }
            }
            .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        // The keyboard and its «Fertig» bar come up first, then the focused row moves above them.
        .onChange(of: focus) { _, k in if let k { Task { try? await Task.sleep(for: .milliseconds(350)); withAnimation { proxy.scrollTo(k, anchor: .center) } } } }
        }
        .background(Tok.surface)
        // Leaving the screen sends what is typed; what does not save stays in the kept model and is said.
        .onDisappear {
            guard app.contests === contests else { return } // logged out or switched: nothing may go out as the next one
            Task { await model.commitAll(); if !model.drafts.isEmpty { app.show(UNSAVED_GRADE) } }
        }
        .scrollDismissesKeyboard(.interactively)
        .toolbar { ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Fertig") { focus = nil } } }
        .navigationTitle(c.name ?? "").navigationBarTitleDisplayMode(.inline)
        .refreshable { await app.retryFailedKeys(); await model.refresh() }
        .task { if c.status.isEmpty { await contests.reload(); if let x = contests.contests?.first(where: { $0.id == c.id }) { model.contest = x } } else { await model.refresh() } }
        // Live: every 15 s while this screen is in front (ADR 0019 decision 6); the task ends with the screen.
        .task(id: RefreshKey(live: c.status == V.live, active: phase == .active)) {
            guard c.status == V.live, phase == .active else { return }
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(15)); if !Task.isCancelled { await model.refresh() } }
        }
        .onChange(of: focus) { old, _ in if let old, let i = old.firstIndex(of: "|") { Task { await model.leaveField(String(old[..<i]), String(old[old.index(after: i)...])) } } }
    }

    private var header: some View {
        let p = progress(c)
        return VStack(alignment: .leading, spacing: Tok.space1) {
            // The navigation title truncates a long name.
            if let name = c.name { Text(name).tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader) }
            HStack(spacing: Tok.space2) {
                if c.status == V.live { LivePill() } else if c.status == V.closed { Muted("In der Jahresrangliste") } else { Muted("Geplant") }
                Muted("\(formatDate(c.date)), \(p.done) von \(p.of) Noten")
            }
        }
    }

    // MARK: Noten

    @ViewBuilder private var gradesView: some View {
        let d = c.disciplines.contains(disc) ? disc : c.disciplines.first ?? ""
        let rows = c.entries.filter { $0.disciplines.contains(d) }
        let done = rows.filter { $0.grade(d) != nil }.count
        let next = rows.first { model.text($0.personId, d).isEmpty }?.personId
        let groups = Dictionary(grouping: rows) { contests.groups[$0.personId] ?? "" }
        // All apparatus side by side, as the board's segmented row.
        HStack(spacing: 0) {
            ForEach(Array(c.disciplines.enumerated()), id: \.element) { i, x in
                let r = c.entries.filter { $0.disciplines.contains(x) }, n = r.filter { $0.grade(x) != nil }.count
                Button { disc = x } label: {
                    VStack(spacing: 0) { Text(x).tok("body").fontWeight(.bold); Text("\(n)/\(r.count)").tok("caption") }
                        .foregroundStyle(x == d ? .white : Tok.ink).frame(maxWidth: .infinity, minHeight: 56).background(x == d ? Tok.petrol : Tok.surfaceRaised)
                }
                .buttonStyle(.plain).accessibilityLabel("\(apparatusName(x) ?? x), \(n) von \(r.count) Noten").accessibilityAddTraits(x == d ? .isSelected : [])
                if i < c.disciplines.count - 1 { Rectangle().fill(Tok.inkMuted).frame(width: 1) }
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 10)).overlay(RoundedRectangle(cornerRadius: 10).stroke(Tok.inkMuted, lineWidth: 1))
        HStack(alignment: .firstTextBaseline) {
            Text(apparatusName(d) ?? d).tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Spacer()
            Muted("\(done) von \(rows.count) Noten")
        }
        Muted("935 tippen ergibt 9.35. Jede Note wird sofort gespeichert.")
        if rows.isEmpty { Muted("Für dieses Gerät ist niemand eingeteilt.") }
        ForEach(groups.keys.sorted(by: byName), id: \.self) { g in
            VStack(alignment: .leading, spacing: Tok.space2) {
                if !g.isEmpty { Text(g).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader) }
                GCard {
                    ForEach(Array(groups[g]!.sorted { byName(contests.name($0.personId), contests.name($1.personId)) }.enumerated()), id: \.element.personId) { i, e in
                        if i > 0 { Divider().overlay(Tok.line) }
                        gradeRow(e, d, next: next == e.personId)
                    }
                }
            }
        }
    }

    private func gradeRow(_ e: CEntry, _ d: String, next: Bool) -> some View {
        let k = ContestModel.key(e.personId, d), draft = model.drafts[k]
        let state = draft?.state ?? .idle, saved = draft == nil && e.grade(d) != nil, name = contests.name(e.personId)
        let border: Color = state == .bad || state == .failed ? Tok.absent : next ? Tok.petrol : Tok.inkMuted
        // At accessibility sizes the field goes below the name, or words break.
        let row = dts.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tok.space2)) : AnyLayout(HStackLayout(spacing: Tok.space2))
        return row {
            VStack(alignment: .leading, spacing: 2) {
                (Text(name).fontWeight(.semibold).foregroundStyle(Tok.ink) + Text(" " + e.category).foregroundStyle(Tok.inkMuted)).tok("body")
                if let t = draft?.theirs {
                    Text(t.unreadable ? "Hier ist schon eine Note gespeichert, die du nicht lesen kannst."
                         : t.score.map { "Jemand anderes hat inzwischen \(formatGrade($0.value)) eingetragen." } ?? "Jemand anderes hat die Note inzwischen gelöscht.")
                        .tok("label").fontWeight(.semibold).foregroundStyle(Tok.absent)
                    if !t.unreadable {
                        Button("Meine Eingabe speichern") { Task { await model.keepMine(e.personId, d) } }
                            .buttonStyle(.borderless).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44)
                    }
                    Button("So lassen") { model.keepTheirs(e.personId, d) }
                        .buttonStyle(.borderless).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44)
                } else if state == .failed {
                    Button("Nicht gespeichert, nochmals senden") { Task { await model.commit(e.personId, d) } }
                        .tok("label").fontWeight(.semibold).foregroundStyle(Tok.absent).underline().frame(minHeight: 44).accessibilityIdentifier("grade.retry")
                } else if state == .bad { Text("0.00 bis 10.00").tok("label").fontWeight(.semibold).foregroundStyle(Tok.absent) }
                else if state == .saving { Muted("Speichert …") }
                else if saved { Label("Gespeichert", systemImage: "checkmark").tok("label").fontWeight(.semibold).foregroundStyle(Tok.present) }
                else if next { Text("Als Nächstes").tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol) }
                else { Muted("Note fehlt") }
            }
            if !dts.isAccessibilitySize { Spacer(minLength: 0) }
            TextField("–", text: Binding(get: { model.text(e.personId, d) }, set: { model.edit(e.personId, d, $0) }))
                .keyboardType(.decimalPad).multilineTextAlignment(.center).font(.system(size: gradeSize, weight: .semibold)).monospacedDigit()
                .focused($focus, equals: k).submitLabel(.done)
                .frame(width: fieldWidth, height: fieldHeight).background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(border, lineWidth: border == Tok.inkMuted ? 1 : 2))
                .accessibilityLabel("\(name), \(apparatusName(d) ?? d)").accessibilityIdentifier("grade.\(k)")
        }
        .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading).padding(.horizontal, Tok.space4).id(k)
    }

    // MARK: Rangliste

    @ViewBuilder private var rankingView: some View {
        let lists = rankContest(c).lists
        let cats = lists.reduce(into: [String]()) { if !$0.contains($1.category) { $0.append($1.category) } }
        let shown = cats.contains(cat) ? cat : ""
        let live = c.status == V.live
        if cats.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) { HStack { ForEach([""] + cats, id: \.self) { x in GChip(label: x.isEmpty ? "Alle" : x, selected: x == shown) { cat = x } } } }
        }
        if live {
            TimelineView(.periodic(from: .now, by: 1)) { _ in Muted("Zwischenstand, aktualisiert \(ageText(Int(model.now().timeIntervalSince(model.loadedAt))))") }
        }
        if lists.isEmpty { Muted("Noch keine Turner:innen eingeteilt.") }
        ForEach(lists.filter { shown.isEmpty || $0.category == shown }, id: \.id) { l in
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("\(l.category), \(l.count) Geräte").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                GCard { ForEach(Array(l.rows.enumerated()), id: \.element.personId) { i, r in
                    if i > 0 { Divider().overlay(Tok.line) }
                    let e = model.entry(r.personId)
                    let sub = [contests.groups[r.personId], live ? "\(r.graded) von \(l.count) Geräten" : nil].compactMap { $0 }.joined(separator: ", ")
                    RankLine(rank: r.rank, name: contests.name(r.personId), sub: sub, score: formatGrade(r.total),
                             cells: (e?.disciplines ?? []).map { d in (d, e?.grade(d).map(formatGrade) ?? (live ? "–" : formatGrade(0))) })
                } }
            }
        }
    }
}

extension RankList { var id: String { "\(category) \(count)" } }
