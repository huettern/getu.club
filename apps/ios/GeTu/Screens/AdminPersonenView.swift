import SwiftUI

typealias Invite = Operations.createInvite.Output.Ok.Body.jsonPayload

/// The link of a person in view and whom it was mailed to; only returned on creation, so only known in this session.
struct InviteView { let link: Invite; let sent: (String, String)? }

/// Admin › Personen und Logins; the state lives here so snapshots can set it.
@Observable @MainActor
final class PersonenModel {
    var people: [Person]?
    var groups: [GroupRef] = []
    var canSend = false
    var invites: [String: InviteView] = [:]
    var error = false
    /// J+S-Coaches also see who is in an active course without a number.
    var missing: Set<String> = []
    /// J+S-Coaches see and set the J+S number.
    var js = false
    /// Person id, or "new".
    var open: String?
    var rights = false

    init(people: [Person]? = nil, groups: [GroupRef] = [], canSend: Bool = false, invites: [String: InviteView] = [:], error: Bool = false, missing: Set<String> = [], open: String? = nil, rights: Bool = false) {
        self.people = people; self.groups = groups; self.canSend = canSend; self.invites = invites; self.error = error; self.missing = missing; self.open = open; self.rights = rights
    }

    func reload() async {
        do {
            people = try await Api.call { try await Api.client.listPeople().ok.body.json }
            groups = groupRefs(try await Api.call { try await Api.client.listTrainings().ok.body.json }, trainingTimes)
            missing = js ? Set((try? await Api.call { try await Api.client.listJsMissingNumbers().ok.body.json.personIds }) ?? []) : []
            error = false
        } catch { self.error = true }
    }

    /// Mail state is fetched once; «off» or a failed call just hides the send button.
    func loadMail() async {
        let m = try? await Api.call { try await Api.client.getMailStatus().ok.body.json }
        canSend = m != nil && m!.state != .off
    }

    /// send: true mails the link, false only creates it, nil lets the server decide (reset).
    func invite(_ p: Person, _ send: Bool?) async throws -> InviteView {
        let i = try await Api.call { try await Api.client.createInvite(path: .init(id: p.id), body: .json(.init(send: send))).ok.body.json }
        let v = InviteView(link: i, sent: send == true && i.mailQueued && p.email != nil ? (p.email!, ApiDateTranscoder().encodeDate(currentDate())) : nil)
        invites[p.id] = v
        return v
    }

    func revoke(_ p: Person) async throws { _ = try await Api.call { try await Api.client.revokeInvite(path: .init(id: p.id)).noContent }; invites[p.id] = nil }
    func patch(_ id: String, _ b: Operations.updatePerson.Input.Body.jsonPayload) async throws -> Person { try await Api.call { try await Api.client.updatePerson(path: .init(id: id), body: .json(b)).ok.body.json } }
    func delete(_ id: String) async throws { _ = try await Api.call { try await Api.client.deletePerson(path: .init(id: id)).noContent } }

    /// shortcut: a J+S number cannot be cleared here (the client leaves unset fields out), clear it on the web.
    func save(_ person: Person?, name: String, email: String, role: UiRole, group: String?, js: String? = nil, jsCoach: Bool = false, function: Components.Schemas.CoachFunction = .leiter) async throws {
        // PATCH /people replaces the roles, so the flags next to the role (Turner:in, J+S-Coach) are sent along
        let roles = rolesFor(role, gymnast: person?.roles.contains(.gymnast) == true, js: jsCoach)
        let u = email.trimmingCharacters(in: .whitespaces)
        let p: Person
        if let person {
            let j = js?.trimmingCharacters(in: .whitespaces) ?? ""
            p = try await patch(person.id, .init(name: name.trimmingCharacters(in: .whitespaces), email: !u.isEmpty && u != person.email ? u : nil, roles: roles, jsNumber: !j.isEmpty && j != person.jsNumber ? j : nil, coachFunction: function != person.coachFunction ? function : nil))
        } else {
            p = try await Api.call { try await Api.client.createPerson(body: .json(.init(name: name.trimmingCharacters(in: .whitespaces), roles: roles, email: u.isEmpty ? nil : u))).created.body.json }
        }
        let had = person?.gymnastGroupId
        if group == had { return }
        if had != nil { try await patchGymnast(p.id, groupId: group) } // null removes the role
        else { _ = try await Api.call { try await Api.client.createGymnast(body: .json(.init(personId: p.id, groupId: group!))).created } }
    }
}

private let RIGHTS = [
    ["Trainingsplan ansehen", "Ja", "Ja", "Ja", "–"],
    ["Anwesenheit erfassen, Leitung und Fahrten eintragen", "Ja", "Ja", "Ja", "–"],
    ["Eigene Einsätze ansehen, ohne Beträge", "Ja", "Ja", "Ja", "–"],
    ["Einzelne Termine von Hand ändern", "–", "Ja", "Ja", "–"],
    ["Trainings, Hallen und Kalender bearbeiten, Plan generieren", "–", "Ja", "Ja", "–"],
    ["Personen und Logins verwalten, Funktion und J+S-Coach setzen", "–", "–", "Ja", "–"],
    ["Entschädigung: Ansätze, Beträge, CSV", "–", "–", "Ja", "–"],
    ["Saisonbeginn des Vereins ändern", "–", "–", "Ja", "Ja"],
    ["J+S-Nummern, NDS-Import und Export", "–", "–", "–", "Ja"],
    ["System: Sicherung, Protokoll, Anmeldeseite", "–", "–", "Ja", "–"],
]

/// Login state as a word on a soft background; colour never carries the meaning alone.
private struct LoginPill: View {
    let p: Person
    var body: some View {
        let s = loginState(p), text = LOGIN_LABEL[s]!
        HStack(spacing: 4) {
            if s == .locked { Image(systemName: "lock.fill").font(.caption2) }
            Text(text).tok("caption").fontWeight(.semibold)
        }
        .foregroundStyle(s == .locked ? Tok.absent : s == .active ? Tok.present : Tok.ink)
        .padding(.horizontal, 10).padding(.vertical, 4)
        .background(s == .locked ? Tok.color("absent-soft") : s == .active ? Tok.color("add-soft") : s == .invited ? Tok.petrolSoft : Tok.surfaceRaised, in: Capsule())
        .overlay(Capsule().stroke(Tok.line, lineWidth: 1))
    }
}

struct AdminPersonenView: View {
    let app: AppModel
    @State private var model: PersonenModel
    init(app: AppModel, model: PersonenModel = PersonenModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        let list = (m.people ?? []).filter { $0.roles.contains(.coach) }
        let byGroup = Dictionary(m.groups.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let sel = list.first { $0.id == m.open }
        let reload = { await model.reload() }
        let myJs = app.me?.roles.contains(.js_coach) == true
        List {
            if m.error { ErrorBox("Die Personen konnten nicht geladen werden.").listRowBackground(Color.clear) }
            Muted("Nur Leiterinnen und Leiter erhalten ein Login. Eine Person ohne Login kann trotzdem als Stammleitung eingeteilt werden. Angemeldet wird mit der E-Mail-Adresse, sie muss eindeutig sein.").listRowBackground(Color.clear)
            ForEach(list, id: \.id) { p in
                let state = loginState(p), g = p.gymnastGroupId.flatMap { byGroup[$0] }
                AdminRow(primary: p.name, secondary: [uiRole(p.roles).label, p.roles.contains(.js_coach) ? "J+S-Coach" : nil, FUNCTION_LABEL[p.coachFunction], state == .none ? nil : p.email, g.map { "auch Turner:in \(groupLabel($0.name, $0.level))" }, state == .none ? "Kein Login" : nil, m.missing.contains(p.id) ? "J+S-Nr. fehlt" : nil].compactMap { $0 }.joined(separator: " · "), chevron: false) {
                    Initial(name: p.name)
                } trail: {
                    if state == .none { Button("Einladen") { invite(p) }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).buttonStyle(.borderless).frame(minHeight: 44) } else { LoginPill(p: p) }
                }
                .padding(.vertical, Tok.space1)
                .onTapGesture { m.open = p.id }.accessibilityElement(children: .contain).accessibilityAddTraits(.isButton)
                .listRowBackground(Tok.surfaceRaised)
            }
            Muted("Mindestens ein Admin muss aktiv bleiben; das eigene Login lässt sich nicht sperren.").listRowBackground(Color.clear)
            DisclosureGroup(isExpanded: $m.rights) {
                rightsTable
            } label: { Text("Was darf welche Rolle?").tok("heading").foregroundStyle(Tok.ink) }
                .tint(Tok.inkMuted).listRowBackground(Tok.surfaceRaised)
        }
        .adminList()
        .navigationTitle("Personen und Logins").lightBar()
        .toolbar { ToolbarItem(placement: .primaryAction) { Button { m.open = "new" } label: { Label("Person", systemImage: "plus") }.foregroundStyle(Tok.petrol).accessibilityLabel("Person hinzufügen") } }
        .refreshable { await reload() }
        .task {
            m.js = myJs
            if m.people == nil && !m.error { await reload(); await m.loadMail() }
        }
        .sheet(isPresented: Binding(get: { m.open == "new" || sel != nil }, set: { if !$0 { m.open = nil } })) {
            PersonDialog(p: sel, groups: m.groups, myJs: myJs, vm: m, onDone: { t in Task { await app.act(reload: reload) { t } } }, onClose: { m.open = nil }).id(sel?.id ?? "new")
        }
    }

    private var rightsTable: some View {
        Grid(alignment: .leading, horizontalSpacing: Tok.space2, verticalSpacing: Tok.space2) {
            GridRow {
                Text("")
                ForEach(["Leitung", "Haupt-leitung", "Admin", "+ J+S"], id: \.self) { Text($0).tok("caption").foregroundStyle(Tok.inkMuted).frame(width: 52, alignment: .leading).fixedSize(horizontal: false, vertical: true) }
            }
            ForEach(RIGHTS, id: \.self) { r in
                Divider().overlay(Tok.line).gridCellColumns(5)
                GridRow {
                    Text(r[0]).tok("label").fontWeight(.regular).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
                    ForEach(Array(r.dropFirst().enumerated()), id: \.offset) { _, c in Text(c).tok("body").foregroundStyle(Tok.ink).frame(width: 52, alignment: .leading) }
                }
            }
        }
        .padding(.vertical, Tok.space2)
    }

    /// «Einladen» in a row: creates the link (mailed when the mail is on) and opens the detail.
    private func invite(_ p: Person) {
        let m = model
        if p.email?.isEmpty != false { m.open = p.id; return } // the detail says an e-mail is needed first
        Task {
            await app.act(reload: { await m.reload() }) {
                let canSend = m.canSend
                let v = try await m.invite(p, canSend)
                m.open = p.id
                return canSend && v.link.mailQueued ? "Einladung an \(p.email!) gesendet" : "Link erstellt. Teile ihn selbst."
            }
        }
    }
}

private struct Ask: Identifiable {
    let id = UUID()
    let title: String, text: String, action: String
    var danger = true
    let go: () -> Void
}

struct PersonDialog: View {
    let p: Person?
    let groups: [GroupRef]
    let myJs: Bool
    let vm: PersonenModel
    let onDone: (String) -> Void
    let onClose: () -> Void
    @State private var name: String
    @State private var email: String
    @State private var role: UiRole
    @State private var group: String
    @State private var js: String
    @State private var fn: Components.Schemas.CoachFunction
    @State private var jsCoach: Bool
    @State private var pickGroup = false
    @State private var ask: Ask?
    @State private var share: Shared?
    @State private var busy = false
    @State private var error = ""

    init(p: Person?, groups: [GroupRef], myJs: Bool, vm: PersonenModel, onDone: @escaping (String) -> Void, onClose: @escaping () -> Void) {
        self.p = p; self.groups = groups; self.myJs = myJs; self.vm = vm; self.onDone = onDone; self.onClose = onClose
        _name = State(initialValue: p?.name ?? ""); _email = State(initialValue: p?.email ?? ""); _role = State(initialValue: p.map { uiRole($0.roles) } ?? .coach)
        _group = State(initialValue: p?.gymnastGroupId ?? ""); _js = State(initialValue: p?.jsNumber ?? ""); _fn = State(initialValue: p?.coachFunction ?? .leiter)
        _jsCoach = State(initialValue: p?.roles.contains(.js_coach) == true)
    }

    private func run(_ text: String, close: Bool = false, _ block: @escaping () async throws -> Void) {
        busy = true; error = ""
        Task {
            do { try await block(); busy = false; if close { onClose() }; onDone(text) }
            catch let e { error = errText(e); busy = false }
        }
    }

    var body: some View {
        let state = p.map(loginState) ?? .none
        let view = p.flatMap { vm.invites[$0.id] }
        let expiry = view.map { ApiDateTranscoder().encodeDate($0.link.expiresAt) } ?? p?.inviteExpiresAt.map { ApiDateTranscoder().encodeDate($0) }
        let line = inviteLine(view?.sent, expiry) { stamp((try? ApiDateTranscoder().decode($0)) ?? currentDate()) }
        let noMail = p?.email?.isEmpty != false
        FormSheet(title: p?.name ?? "Person hinzufügen", action: p == nil ? "Hinzufügen" : "Speichern", enabled: !busy && !name.trimmingCharacters(in: .whitespaces).isEmpty, onAction: {
            run(p == nil ? "Person hinzugefügt." : "Gespeichert.", close: true) { try await vm.save(p, name: name, email: email, role: role, group: group.isEmpty ? nil : group, js: myJs ? js : nil, jsCoach: jsCoach, function: fn) }
        }, onClose: onClose) {
            if !error.isEmpty { SwiftUI.Section { ErrorBox(error) }.listRowBackground(Color.clear) }
            SwiftUI.Section {
                FormField(label: "Name", text: $name)
                FormField(label: "E-Mail (Login)", text: $email, kind: .email)
            } footer: { FormNote("Muss eindeutig sein.") }
            SwiftUI.Section {
                Picker("Rolle (Zugriff)", selection: $role) { ForEach(UiRole.allCases, id: \.self) { Text($0.label).tag($0) } }.pickerStyle(.segmented)
            } header: { Text("Rolle (Zugriff)") }
            if p != nil {
                SwiftUI.Section {
                    Picker("Funktion (J+S, Lohn)", selection: $fn) { ForEach(Components.Schemas.CoachFunction.allCases, id: \.self) { Text(FUNCTION_LABEL[$0]!).tag($0) } }.pickerStyle(.segmented)
                } header: { Text("Funktion (J+S, Lohn)") } footer: { FormNote("Zählt für die NDS und die Entschädigung, ab dem nächsten erfassten Tag.") }
                SwiftUI.Section {
                    Toggle(isOn: $jsCoach) {
                        VStack(alignment: .leading, spacing: 2) { Text("J+S-Coach").fontWeight(.semibold).foregroundStyle(Tok.ink); Muted("Zusätzliche Rolle: J+S-Nummern, NDS-Import und Export") }
                    }
                    .tint(Tok.petrol).frame(minHeight: 56)
                    if myJs { FormField(label: "J+S-Nummer", text: $js, kind: .number) }
                } footer: { if myJs { FormNote("J+S-Nummer: 4 bis 10 Ziffern, für den NDS-Export.") } }
            }
            SwiftUI.Section {
                FormPick(label: "Turner:in in Gruppe", value: groups.first { $0.id == group }.map { groupLabel($0.name, $0.level) } ?? "– keine –") { pickGroup = true }
            }
            if let p, state != .active && state != .locked {
                SwiftUI.Section {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        Muted("Die Einladung geht per E-Mail an die Adresse oben. Beim ersten Öffnen setzt die Person ihr Passwort; danach ist der Link verbraucht. Kommt die E-Mail nicht an, teile den Link selbst, zum Beispiel im Leiter-Chat.")
                        if noMail { Muted("Trag zuerst eine E-Mail-Adresse ein und speichere sie.") }
                        if !line.isEmpty { Text(line).tok("body").foregroundStyle(Tok.ink) }
                        if expiry == nil && !noMail { Muted("Kein Link offen.") }
                        if expiry != nil && view == nil { Muted("«Link teilen» erzeugt einen neuen Link; der bereits gesendete wird ungültig.") }
                    }
                    if vm.canSend { FormButton(title: "Einladung \(expiry != nil ? "erneut " : "")senden", enabled: !busy && !noMail) { run("Einladung an \(p.email ?? "") gesendet") { _ = try await vm.invite(p, true) } } }
                    FormButton(title: "Link teilen", enabled: !busy && !noMail) { shareLink(p, view) }
                    if expiry != nil { FormButton(title: "Link widerrufen") { run("Link widerrufen.") { try await vm.revoke(p) } } }
                } header: { Text("Einladung") }
            }
            if let p {
                SwiftUI.Section {
                    if let view, state == .active || state == .locked {
                        VStack(alignment: .leading, spacing: Tok.space2) { Muted("Einmal-Link, gültig bis \(stamp(view.link.expiresAt))."); }
                        FormButton(title: "Link teilen") { share = Shared(text: view.link.url) }
                    }
                    if state != .none && state != .invited { FormButton(title: "Passwort zurücksetzen") { ask = Ask(title: "Passwort von \(p.name) zurücksetzen?", text: "Die Person wird überall abgemeldet und erhält einen Einmal-Link.", action: "Zurücksetzen", danger: false) { run("Link zum Zurücksetzen erstellt.") { _ = try await vm.invite(p, nil) } } } }
                    FormButton(title: state == .locked ? "Login entsperren" : "Login sperren") {
                        if state == .locked { run("Login von \(p.name) entsperrt.") { _ = try await vm.patch(p.id, .init(loginLocked: false)) } }
                        else { ask = Ask(title: "Login von \(p.name) sperren?", text: "\(p.name) wird auf allen Geräten abgemeldet und kann sich nicht mehr anmelden. Einteilungen und Anwesenheiten bleiben.", action: "Sperren") { run("Login von \(p.name) gesperrt.") { _ = try await vm.patch(p.id, .init(loginLocked: true)) } } }
                    }
                    FormButton(title: "Person entfernen", danger: true) { ask = Ask(title: "\(p.name) entfernen?", text: "Die Person verschwindet aus der Liste. Ist sie im Plan eingeteilt, sperre stattdessen das Login.", action: "Entfernen") { run("\(p.name) entfernt.", close: true) { try await vm.delete(p.id) } } }
                } header: { Text("Login") } footer: { FormNote("«Passwort zurücksetzen» schickt der Person einen Einmal-Link per E-Mail und meldet sie überall ab. «Login sperren» behält die Person und ihre Einteilungen. Auf der Anmeldeseite kann jede Person mit «Passwort vergessen?» selbst einen Link anfordern.") }
            }
        }
        .sheet(isPresented: $pickGroup) {
            PickerSheet(title: "Turner:in in Gruppe", options: [Opt(id: "", label: "– keine –")] + groups.map { Opt(id: $0.id, label: groupLabel($0.name, $0.level)) }, selected: group, onPick: { group = $0; pickGroup = false }, onClose: { pickGroup = false })
        }
        .sheet(item: $share) { ActivityView(items: [$0.text]).presentationDetents([.medium, .large]) }
        .alert(ask?.title ?? "", isPresented: Binding(get: { ask != nil }, set: { if !$0 { ask = nil } }), presenting: ask) { a in
            Button(a.action, role: a.danger ? .destructive : nil) { a.go() }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text($0.text) }
    }

    /// The link is only returned on creation: reuse the one in view, else make a new one without mailing it.
    private func shareLink(_ p: Person, _ view: InviteView?) {
        if let view { share = Shared(text: view.link.url); return }
        Task { do { share = Shared(text: try await vm.invite(p, false).link.url) } catch let e { error = errText(e) } }
    }
}

extension ApiDateTranscoder {
    func encodeDate(_ d: Date) -> String { (try? encode(d)) ?? "" }
}
