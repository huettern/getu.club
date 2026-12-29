import SwiftUI

private let envNames = ["dev": "Entwicklung", "test": "Testumgebung"]

/// Environment bar (only outside production), LoginFlow / club select / e-mail step / tabs, by the state of `AppModel`.
struct RootView: View {
    let app: AppModel
    @Environment(\.scenePhase) private var phase

    var body: some View {
        VStack(spacing: 0) {
            // The ink reaches into the status bar region; the text stays below it. Above the screens, whose backgrounds may reach up.
            if let name = app.env.flatMap({ envNames[$0] }) {
                Text(name).tok("caption").kerning(0.5).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 20).background(Tok.ink.ignoresSafeArea(edges: .top)).zIndex(1)
            }
            if app.ready { ActingBar(app: app).zIndex(1); ActingEndedNotice(app: app) }
            Banners(app: app)
            if !app.ready { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity, maxHeight: .infinity) }
            else if app.me == nil && app.offline { OfflineView(app: app) }
            else if app.me == nil { LoginFlow(app: app) }
            else if let version = app.agreement { AgreementView(app: app, version: version) }
            else if let sheet = app.keys.sheet { RecoverySheetView(app: app, text: sheet) }
            else if app.keys.locked { UnlockView(app: app) }
            else if app.needsClub { ClubSelectView(app: app) }
            else if app.needsEmailStep { EmailStepView(app: app) }
            else if app.keyNotice { KeyNoticeView(app: app) }
            else { ShellView(app: app) }
        }
        .background(Tok.surface.ignoresSafeArea())
        .blockedWhileSwitching(app)
        .toastOverlay(app)
        .leaveQuestion(app)
        .sheet(isPresented: Binding(get: { app.deleting }, set: { app.deleting = $0 })) { DeleteAccountView(app: app) { app.deleting = false } }
        .task { await app.start() }
        .task(id: KeySync(me: app.me?.id, club: app.club?.id, unlocked: app.keys.unlocked, agreed: app.agreement == nil)) { await app.keys.syncClub(me: app.me, club: app.club); await app.nameMe() }
        .onChange(of: phase) { _, p in if p == .active { Task { await app.resume() } } }
    }
}

/// The update notice and the key warnings; the Elemente cover shows them too.
struct Banners: View {
    let app: AppModel
    var body: some View {
        if app.outdated { OutdatedBanner() }
        // The hint about the account's own key setup is hidden as another person (ADR 0025); warnings about the club's keys stay.
        let keyWarnings = [app.me?.actingBy == nil ? app.keys.warning : "", app.keys.clubWarning].filter { !$0.isEmpty }
        if !keyWarnings.isEmpty { KeyWarningBanner(text: keyWarnings.joined(separator: " ")) }
    }
}

/// Start without a server answer: the session may well be good, so no login form.
struct OfflineView: View {
    let app: AppModel
    var body: some View {
        AuthForm {
            Text("Keine Verbindung").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted("GeTu.club ist gerade nicht erreichbar. Prüfe deine Internetverbindung.")
            GButton("Nochmals versuchen", primary: true) { Task { await app.reconnect() } }.accessibilityIdentifier("offline.retry")
        }
    }
}

extension View {
    /// Asks before «Verein wechseln», «Abmelden» or «Konto löschen» drops unsaved changes.
    func leaveQuestion(_ app: AppModel) -> some View {
        alert("Ungespeicherte Änderungen", isPresented: Binding(get: { app.leaving != nil }, set: { if !$0 { app.leaving = nil } }), presenting: app.leaving) { how in
            Button("Speichern") { app.go(how, saveFirst: true) }
            Button("Verwerfen", role: .destructive) { app.go(how) }
            Button("Abbrechen", role: .cancel) {}
        } message: { _ in Text(app.unsavedSummary) }
    }

    /// The one-line message at the bottom; covers need it too, as the root's overlay lies below them.
    func toastOverlay(_ app: AppModel) -> some View {
        overlay(alignment: .bottom) {
            if let t = app.toast {
                HStack(spacing: Tok.space4) {
                    Text(t).tok("label").foregroundStyle(Tok.ink)
                    if let undo = app.toastUndo { Button(app.toastLabel) { app.toast = nil; app.toastUndo = nil; undo() }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol) }
                }
                .padding(.horizontal, Tok.space4).padding(.vertical, 12)
                    .background(Tok.surfaceRaised, in: Capsule()).overlay(Capsule().stroke(Tok.line, lineWidth: 1)).shadow(radius: 6, y: 2)
                    .padding(.bottom, 80).transition(.opacity).accessibilityAddTraits(.updatesFrequently)
            }
        }
        .animation(.default, value: app.toast)
    }

    /// No input while a switch or the way back runs; covers need it too, as the overlay does not reach them.
    func blockedWhileSwitching(_ app: AppModel) -> some View {
        disabled(app.changingView)
            .overlay { if app.changingView { ProgressView().controlSize(.large).tint(Tok.petrol).padding(Tok.space6).background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusLg)).accessibilityLabel("Ansicht wird gewechselt") } }
    }
}

/// What the roster check of the club in view depends on.
private struct KeySync: Equatable { var me: String?; var club: String?; var unlocked: Bool; var agreed: Bool }

/// Shown above the current screen once the server answers 426, so an unsaved draft stays visible.
/// shortcut: text only, no store link because there is no App Store id yet, add the link once the app is listed.
struct OutdatedBanner: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Bitte aktualisiere die App.").tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink)
            Text("Diese Version von GeTu.club ist zu alt und wird nicht mehr unterstützt. Im App Store findest du die neue Version.").tok("caption").foregroundStyle(Tok.ink)
        }
        .padding(Tok.space4).frame(maxWidth: .infinity, alignment: .leading).background(Tok.surfaceRaised)
        .overlay(alignment: .bottom) { Rectangle().fill(Tok.amber).frame(height: 2) }
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }
}

/// Login with «Passwort vergessen» one level above it.
struct LoginFlow: View {
    let app: AppModel
    @State private var forgot = false
    var body: some View {
        NavigationStack {
            LoginView(app: app) { forgot = true }
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(isPresented: $forgot) { ForgotView(app: app) { forgot = false } }
        }
    }
}

/// Tab bar of the logged-in app (plus «Mehr»), gated by the club's features.
enum AppTab: Hashable {
    case start, anwesend, plan, leitung, mehr
    var path: String { "/\(self)" }
}

struct ShellView: View {
    @Bindable var app: AppModel

    var body: some View {
        VStack(spacing: 0) {
            if let me = app.me, !me.emailVerified, me.actingBy == nil { EmailBanner(app: app, me: me) }
            TabView(selection: $app.tab) {
                StartView(app: app).tabItem { Label("Start", systemImage: "house") }.tag(AppTab.start)
                if app.on(V.attendance) { AnwesendView(app: app).tabItem { Label("Anwesenheit", systemImage: "checklist") }.tag(AppTab.anwesend) }
                if app.on(V.trainingsplan) {
                    PlanView(app: app).tabItem { Label("Plan", systemImage: "calendar") }.tag(AppTab.plan)
                    LeitungView(app: app).tabItem { Label("Leitung", systemImage: "person.2") }.tag(AppTab.leitung)
                }
                MoreView(app: app).tabItem { Label("Mehr", systemImage: "ellipsis") }.tag(AppTab.mehr)
            }
            .tint(Tok.petrol)
            .id("\(app.me?.id ?? "")|\(app.me?.actingRole ?? "")|\(app.endStuck)") // a switch drops the loaded screen state, which belongs to the other person or role
        }
    }
}

/// The section «Admin» of «Optionen» shows for managers (head_coach, club_admin) and J+S (Jugend+Sport) coaches, as in apps/web/src/App.tsx.
func showsAdmin(_ roles: [String]) -> Bool { roles.contains(V.head_coach) || roles.contains(V.club_admin) || roles.contains(V.js_coach) }
/// The admin page (apps/web/src/admin.tsx) lives under the API server's base URL.
func adminURL(_ base: URL) -> URL { base.appendingPathComponent("admin") }

/// The public help pages live under the API server's base URL.
func helpURL(_ base: URL) -> URL { base.appending(path: "hilfe/", directoryHint: .isDirectory) }

/// «App 1.2 · Server 3.4 · API v2»; the server part is «–» until /healthz answered.
func versionLine(app: String, server: String?) -> String { "App \(app) · Server \(server ?? "–") · API v2" }

/// «Mehr»: the rows of the more menu, gated by the club's features.
struct MoreView: View {
    let app: AppModel
    @Environment(\.openURL) private var openURL
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var elemente = false
    @State private var contestsOpen = false
    @State private var clubs = 0
    @State private var feedback = false
    @State private var fbDraft = FeedbackDraft()
    @State private var fbPage: Components.Schemas.FeedbackPage?
    @State private var fbShot: UIImage?
    var body: some View {
        let me = app.me
        NavigationStack {
            List {
                if let me {
                    Section {
                        if let club = app.club { ClubMark(club: club, height: 40, rev: app.logoRev) }
                        HStack(spacing: Tok.space4) {
                            let email = me.actingBy == nil ? me.email.flatMap { $0.isEmpty ? nil : $0 } : nil
                            Initial(name: me.name)
                            VStack(alignment: .leading) {
                                Text(me.name.isEmpty ? email ?? "Ohne Namen" : me.name).tok("heading").foregroundStyle(Tok.ink)
                                Text(([me.name.isEmpty ? nil : email].compactMap { $0 } + [me.roles.contains(V.club_admin) ? "Admin" : me.roles.contains(V.head_coach) ? "Hauptleitung" : "Leitung"]).joined(separator: " · "))
                                    .tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted)
                            }
                        }
                    }
                }
                Section("Navigation") {
                    if app.on(V.elements) {
                        // The iPad's split view has its own bars; nested in this stack it overlaps the floating tab bar, so it covers the screen instead.
                        if sizeClass == .regular { Button { elemente = true } label: {
                            HStack { rowLabel("Elemente", "figure.gymnastics"); Spacer(); Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color(.tertiaryLabel)).accessibilityHidden(true) }
                        }.buttonStyle(.plain) }
                        else { NavigationLink { ElementeView(app: app) } label: { rowLabel("Elemente", "figure.gymnastics") } }
                    }
                    if app.on(V.contests) {
                        NavigationLink { ContestsView(app: app) } label: { rowLabel("Wettkämpfe", "trophy", sub: "Rangliste, Noten, Jahresrangliste") }
                            .accessibilityIdentifier("more.contests")
                    }
                    if app.on(V.trainingsplan) {
                        NavigationLink { MeineView(app: app) } label: { rowLabel("Meine Einsätze", "person", sub: "Deine Tage als Leitung und deine Verfügbarkeit") }
                    }
                    NavigationLink { OptionsView(app: app) } label: { rowLabel("Optionen", "slider.horizontal.3") }
                        .accessibilityIdentifier("more.options")
                    Button {
                        let path = app.feedbackFrom?.path ?? "/mehr"
                        fbShot = app.feedbackFrom.map(\.shot) ?? captureScreen(); fbPage = capturePage(path, "", PAGE_TITLES[path]); feedback = true
                    } label: { rowLabel("Feedback senden", "bubble.left") }
                        .buttonStyle(.plain).accessibilityIdentifier("more.feedback")
                }
                Section("Konto") {
                    if clubs > 1 { Button { app.leave(.club) } label: { rowLabel("Verein wechseln", "building.2", sub: app.club?.name) }.buttonStyle(.plain) }
                    Button { openURL(helpURL(Api.baseURL)) } label: { rowLabel("Hilfe", "questionmark.circle", sub: "Im Browser öffnen") }.buttonStyle(.plain)
                        .accessibilityIdentifier("more.help")
                    Button { app.leave(.logout) } label: { Label("Abmelden", systemImage: "rectangle.portrait.and.arrow.right") }
                        .foregroundStyle(Tok.ink).accessibilityIdentifier("more.logout")
                }
            }
            .scrollContentBackground(.hidden).background(Tok.surface)
            .navigationTitle("Mehr")
            .navigationDestination(isPresented: $contestsOpen) { ContestsView(app: app) }
            .onChange(of: app.contestWish) { _, w in if w != nil { contestsOpen = true } }
            .onAppear { if app.contestWish != nil { contestsOpen = true } }
            .fullScreenCover(isPresented: $elemente) { VStack(spacing: 0) { ActingBar(app: app).zIndex(1); ActingEndedNotice(app: app); Banners(app: app); ElementeView(app: app) }.blockedWhileSwitching(app).toastOverlay(app) }
            .sheet(isPresented: $feedback) {
                if let me { FeedbackSheet(me: me, page: fbPage, screen: fbShot, draft: $fbDraft, onSent: { feedback = false; fbDraft = FeedbackDraft(); app.show(THANKS) }, onClose: { feedback = false }) }
            }
            .task(id: app.club?.id) { if let m = try? await Api.call({ try await Api.client.listMyClubs().ok.body.json }) { clubs = m.count } }
        }
    }
}

@MainActor private func rowLabel(_ title: String, _ icon: String, sub: String? = nil) -> some View {
    Label { VStack(alignment: .leading) { Text(title); if let sub { Text(sub).tok("caption").foregroundStyle(Tok.inkMuted) } } } icon: { Image(systemName: icon) }
}

/// «Mehr › Optionen»: the upkeep of one's own account, the way to the admin page and, set apart, «Konto löschen».
struct OptionsView: View {
    let app: AppModel
    @Environment(\.openURL) private var openURL
    /// The roles held in this club, which decide the row «Ansicht wechseln».
    @State private var held: [String] = []
    @State private var switching = false
    @State private var choice: ActingChoice?
    @State private var changing = false

    var body: some View {
        let me = app.me
        let own = me?.actingBy == nil
        let manager = me?.roles.contains { $0 == V.head_coach || $0 == V.club_admin } == true
        List {
            if app.on(V.trainingsplan) || showsSwitcher(held) || own {
                Section("Mein Konto") {
                    if app.on(V.trainingsplan) {
                        NavigationLink { NotificationsView(app: app, manager: manager) } label: { rowLabel("Benachrichtigungen", "bell", sub: "Leitung gesucht und Anwesenheit") }
                    }
                    if own { Button { changing = true } label: { rowLabel("Passwort ändern", "key") }.buttonStyle(.plain).accessibilityIdentifier("more.password") }
                    if showsSwitcher(held) {
                        Button { switching = true } label: { rowLabel("Ansicht wechseln", "eye") }.buttonStyle(.plain).accessibilityIdentifier("more.acting")
                    }
                }
            }
            if let me, showsAdmin(me.roles) {
                Section("Admin") {
                    Button { openURL(adminURL(Api.baseURL)) } label: { rowLabel("Vereinsverwaltung", "slider.horizontal.3", sub: "Im Browser öffnen") }.buttonStyle(.plain)
                        .accessibilityIdentifier("more.admin")
                }
            }
            Section {
                if own {
                    Button { app.leave(.delete) } label: { Text("Konto löschen").foregroundStyle(Tok.inkMuted).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle()) }
                        .buttonStyle(.plain).accessibilityIdentifier("more.delete")
                }
            } footer: {
                Text(versionLine(app: Api.appVersion, server: app.serverVersion)).tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted)
                    .accessibilityElement(children: .ignore).accessibilityLabel(versionLine(app: Api.appVersion, server: app.serverVersion))
            }
        }
        .scrollContentBackground(.hidden).background(Tok.surface)
        .navigationTitle("Optionen").lightBar()
        .sheet(isPresented: $changing) { ChangePasswordView(app: app) { changing = false } }
        .task(id: app.club?.id) { if let m = try? await Api.call({ try await Api.client.listMyClubs().ok.body.json }) { held = m.first { $0.club.id == app.club?.id }?.roles ?? [] } }
        .actingFlow(app, open: $switching, choice: $choice)
    }
}
