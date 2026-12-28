import SwiftUI

// Acting as a role or as another person (ADR 0022, ADR 0025): the bar, the sheet «Ansicht wechseln» and the calls behind them; the web twin is apps/web/src/ActingSwitch.tsx.

enum ActingChoice: Equatable { case role(String), person(String), end }

func roleLabel(_ r: String) -> String { r == V.club_admin ? "Admin" : r == V.head_coach ? "Hauptleitung" : r == V.js_coach ? "J+S-Coach" : "Leitung" }

/// Only who holds one of these roles (`GET /me/clubs`, never `Me.roles`, which are lowered while acting) gets the row «Ansicht wechseln».
func showsSwitcher(_ held: [String]) -> Bool { held.contains(V.club_admin) || held.contains(V.head_coach) }

/// «Leitung, J+S-Coach, Ti 3» under a person's name.
func personSub(_ roles: [String], _ groups: [String]) -> String {
    let lead = roles.contains(V.head_coach) ? [V.head_coach] : roles.contains(V.coach) ? [V.coach] : []
    return ((lead + roles.filter { $0 == V.js_coach }).map(roleLabel) + groups).joined(separator: ", ")
}

/// The persons chosen last on this device, per club and login, newest first.
func actingRecentKey(club: String, account: String) -> String { "getu.recent.acting.\(club).\(account)" }
func withRecent(_ ids: [String], _ id: String) -> [String] { Array(([id] + ids.filter { $0 != id }).prefix(3)) }

extension Components.Schemas.ActingPerson: NamedPerson {}

extension AppModel {
    /// A switch or the way back is under way: the screens take no input, so nothing typed can go out under the next identity.
    var changingView: Bool { switchingView || endingActing }

    /// The calls of the sheet and of «Beenden»; the answer is the person as the session now sees them. `saveFirst` saves the attendance edits before.
    func switchActing(_ c: ActingChoice, saveFirst: Bool = false) async {
        guard !changingView else { return }
        switchingView = true
        let switched = await change(c, saveFirst: saveFirst)
        switchingView = false
        guard let write = endedWhileSwitching else { return }
        endedWhileSwitching = nil
        // A switch that went through left the ended state on the server; otherwise the way back runs now.
        if !switched { actingEnded(write: write) } else if write { show(LOST_CHANGE) }
    }

    /// True when the server answered with the new view.
    private func change(_ c: ActingChoice, saveFirst: Bool) async -> Bool {
        dismissKeyboard()
        if saveFirst, attendance.edits, let me {
            guard await attendance.save(meId: me.actingBy?.id ?? me.id) != nil else { show(attendance.error); return false }
        }
        // Typed grades go out first, as who typed them; one that does not save stops the switch.
        for m in contests.models.values { await m.commitAll() }
        guard !contests.unsavedGrades else { show(UNSAVED_GRADE); return false }
        // An Übung or Liste is only saved on its own screen.
        guard !saveFirst || !listDrafts.unsaved else { show(UNSAVED_LIST); return false }
        do {
            let s = try await Api.call {
                switch c {
                case .role(let r): return try await Api.client.setActingRole(body: .json(.init(role: r))).ok.body.json
                case .person(let id): return try await Api.client.setActingPerson(body: .json(.init(personId: id))).ok.body.json
                case .end: return try await Api.client.clearActingPerson().ok.body.json
                }
            }
            if case .person(let id) = c, let club = s.club?.id {
                let key = actingRecentKey(club: club, account: s.accountId)
                UserDefaults.standard.set(withRecent(UserDefaults.standard.stringArray(forKey: key) ?? [], id), forKey: key)
            }
            ended = nil
            setMe(s)
            tab = .start
            if c == .end { await nameMe(); if let name = me?.name { show(endedText(lost: false, me: name)) } }
            return true
        } catch { show(errText(error)); return false }
    }

    /// 409 `acting_ended` from any call, once for parallel failures: leaves the other person and says so; `write` is true when the failed call would have saved something.
    func actingEnded(write: Bool) {
        // The switch's own request is under way: two at once could leave the screen showing one identity while the server acts as the other.
        if switchingView { endedWhileSwitching = write || endedWhileSwitching == true; return }
        // A late failure of a request sent before the switch back only adds to the notice.
        if endingActing || (me != nil && me?.actingBy == nil) { if write { ended?.lost = true }; return }
        endingActing = true
        // Attendance edits and typed grades belong to the other person: they are lost and must not go out as oneself.
        let dropped = unsaved
        for m in contests.models.values { m.drafts = [:] }
        dismissKeyboard()
        ended = ActingEnded(name: me?.name ?? ended?.name, lost: write || dropped || ended?.lost == true)
        Task {
            defer { endingActing = false }
            guard let s = try? await Api.call({ try await Api.client.clearActingPerson().ok.body.json }) else {
                // The next request answers `acting_ended` again, and «Beenden» stays. Once only: the reloaded screens fail too.
                if !endStuck { endStuck = true; attendance = AnwesendModel(); contests = ContestsModel(); listDrafts = ListDrafts() }
                return
            }
            let started = me == nil // the app started into an ended session, so `GET /me` failed
            setMe(s); tab = .start
            if started { await keys.restore(s) }
        }
    }

    private func dismissKeyboard() { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
}

struct ActingEnded: Equatable { var name: String?; var lost: Bool }

/// The sheet and the question about unsaved changes before a switch; `choice` is what a sheet row or «Beenden» asked for.
private struct ActingFlow: ViewModifier {
    let app: AppModel
    @Binding var open: Bool
    @Binding var choice: ActingChoice?
    @State private var picked: ActingChoice?

    func body(content: Content) -> some View {
        content
            // The switch waits for the sheet to close, or the question could not show.
            .sheet(isPresented: $open, onDismiss: { choice = picked; picked = nil }) {
                ActingSheet(app: app, onPick: { picked = $0; open = false }, onClose: { open = false })
            }
            .onChange(of: choice) { _, c in if let c, !asks { go(c) } }
            .alert("Ungespeicherte Änderungen", isPresented: Binding(get: { choice != nil && asks }, set: { if !$0 { choice = nil } }), presenting: choice) { c in
                Button("Speichern") { go(c, saveFirst: true) }
                Button("Verwerfen", role: .destructive) { go(c) }
                Button("Abbrechen", role: .cancel) {}
            } message: { _ in Text(app.unsavedSummary) }
    }

    /// Typed grades alone are not asked about: the switch saves them first.
    private var asks: Bool { app.attendance.edits || app.listDrafts.unsaved }

    private func go(_ c: ActingChoice, saveFirst: Bool = false) {
        choice = nil
        Task { await app.switchActing(c, saveFirst: saveFirst) }
    }
}

extension View {
    func actingFlow(_ app: AppModel, open: Binding<Bool>, choice: Binding<ActingChoice?>) -> some View { modifier(ActingFlow(app: app, open: open, choice: choice)) }
}

/// Above every screen while the session acts: who as, «Ansicht wechseln» and «Beenden».
struct ActingBar: View {
    let app: AppModel
    @ScaledMetric private var initialsSize: CGFloat = 14
    @ScaledMetric private var initialsBox: CGFloat = 36
    @State private var open = false
    @State private var choice: ActingChoice?
    @Environment(\.dynamicTypeSize) private var dts

    var body: some View {
        if let me = app.me, me.actingBy != nil || me.actingRole != nil {
            let name = me.actingBy == nil ? roleLabel(me.actingRole ?? "") : me.name.isEmpty ? "Ohne Namen" : me.name
            // At accessibility sizes the buttons go below the name, which would otherwise have no room.
            let layout = dts.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tok.space2)) : AnyLayout(HStackLayout(spacing: Tok.space2))
            layout {
                HStack(spacing: Tok.space2) {
                    if !dts.isAccessibilitySize {
                        Text(clubInitials(me.name)).font(.system(size: initialsSize, weight: .bold)).foregroundStyle(Tok.ink)
                            .frame(width: initialsBox, height: initialsBox).background(Tok.sand, in: Circle()).accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Du handelst als").tok("label").fontWeight(.regular)
                        Text(name).tok("body").fontWeight(.bold).lineLimit(dts.isAccessibilitySize ? nil : 2)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine).accessibilityIdentifier("acting.name")
                }
                HStack(spacing: Tok.space2) {
                    Button { open = true } label: { Image(systemName: "arrow.left.arrow.right").font(.title3).frame(minWidth: 48, minHeight: 48) }
                        .accessibilityLabel("Ansicht wechseln").accessibilityIdentifier("acting.switch")
                    Button { choice = .end } label: {
                        Text("Beenden").tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).padding(.horizontal, Tok.space4).frame(minHeight: 48)
                            .background(.white, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                    }
                    .accessibilityIdentifier("acting.back")
                }
            }
            .foregroundStyle(.white).buttonStyle(.plain)
            .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2)
            .background(Tok.petrol.ignoresSafeArea(edges: .top))
            .actingFlow(app, open: $open, choice: $choice)
        }
    }
}

/// «Die Ansicht als … ist beendet.», until «Verstanden».
struct ActingEndedNotice: View {
    let app: AppModel
    var body: some View {
        if let e = app.ended, let me = app.me, me.actingBy == nil || app.endStuck {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text(endedTitle(e.name)).tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink)
                let text = endedText(lost: e.lost, me: me.actingBy == nil ? me.name : nil) // not back yet while the way back failed
                if !text.isEmpty { Muted(text) }
                GTextButton("Verstanden") { app.ended = nil }
            }
            .padding(Tok.space4).frame(maxWidth: .infinity, alignment: .leading).background(Tok.surfaceRaised)
            .overlay(alignment: .bottom) { Rectangle().fill(Tok.petrol).frame(height: 2) }
        }
    }
}

/// Roles and persons from `GET /me/acting-options`, which decides what is offered.
struct ActingSheet: View {
    let app: AppModel
    @ScaledMetric private var initialsSize: CGFloat = 14
    @ScaledMetric private var initialsBox: CGFloat = 36
    let onPick: (ActingChoice) -> Void
    let onClose: () -> Void
    @State private var roles: [String] = []
    @State private var people: [Components.Schemas.ActingPerson] = []
    @State private var groups: [String: String] = [:]
    @State private var query = ""
    @State private var failed = ""
    @State private var loading = true

    var body: some View {
        let me = app.me
        let recent = me.flatMap { m in m.club.map { UserDefaults.standard.stringArray(forKey: actingRecentKey(club: $0.id, account: m.accountId)) ?? [] } } ?? []
        let q = query.trimmingCharacters(in: .whitespaces)
        // The search covers name and group, not the role, or «tu» would match every «Leitung».
        let shown: [Components.Schemas.ActingPerson] = q.isEmpty
            ? recent.compactMap { id in people.first { $0.id == id } }
            : search(people.map { Item(id: $0.id, name: $0.name, sub: groupNames($0).joined(separator: " ")) }, q).compactMap { i in people.first { $0.id == i.id } }
        NavigationStack {
            List {
                if !failed.isEmpty { ErrorBox(failed) }
                else if loading { Muted("Lädt …") }
                if !roles.isEmpty {
                    Picker("Rolle", selection: Binding(get: { me?.actingRole ?? "" }, set: { onPick(.role($0)) })) {
                        ForEach(roles, id: \.self) { Text(roleLabel($0)).tag($0) }
                    }
                    .pickerStyle(.segmented).listRowSeparator(.hidden)
                }
                if !people.isEmpty && (!q.isEmpty || !shown.isEmpty) {
                    Section {
                        ForEach(shown, id: \.id) { p in row(p, on: me?.actingBy != nil && me?.id == p.id) }
                    } header: {
                        Muted(q.isEmpty ? "Zuletzt gewählt" : shown.isEmpty ? "Keine Treffer. Andere Admins sind nicht wählbar." : "\(shown.count) Treffer").textCase(nil)
                    }
                }
            }
            .listStyle(.plain)
            .modifier(PersonSearch(on: !people.isEmpty, text: $query))
            .navigationTitle("Ansicht wechseln").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(action: onClose) { Image(systemName: "xmark") }.accessibilityLabel("Schliessen").foregroundStyle(Tok.ink) } }
        }
        .presentationDetents([.large]).presentationDragIndicator(.visible)
        .task { await load() }
    }

    private func groupNames(_ p: Components.Schemas.ActingPerson) -> [String] { p.groupIds.compactMap { groups[$0] } }

    private func row(_ p: Components.Schemas.ActingPerson, on: Bool) -> some View {
        Button { onPick(.person(p.id)) } label: {
            HStack(spacing: Tok.space2) {
                Text(clubInitials(p.name)).font(.system(size: initialsSize, weight: .bold)).foregroundStyle(Tok.ink)
                    .frame(width: initialsBox, height: initialsBox).background(Tok.petrolSoft, in: Circle()).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                    Muted(personSub(p.roles, groupNames(p)))
                }
                Spacer()
            }
            .frame(minHeight: 44)
        }
        .listRowBackground(on ? Tok.petrolSoft : Color.clear)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func load() async {
        do {
            let o = try await Api.call { try await Api.client.getActingOptions().ok.body.json }
            if !o.people.isEmpty {
                let names = await peopleNames()
                // Groups only describe a person; without them the list still works.
                let list = (try? await Api.call { try await Api.client.listGroups().ok.body.json }) ?? []
                groups = Dictionary(list.map { ($0.id, openedGroup($0).name) }, uniquingKeysWith: { a, _ in a })
                people = renamed(o.people, names)
            }
            roles = o.roles
        } catch { failed = errText(error) }
        loading = false
    }
}

private struct PersonSearch: ViewModifier {
    let on: Bool
    @Binding var text: String
    func body(content: Content) -> some View { if on { content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Person suchen …") } else { content } }
}
