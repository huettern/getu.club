import SwiftUI

private let envNames = ["dev": "Entwicklung", "test": "Testumgebung"]

/// Environment bar (only outside production), LoginFlow / club select / e-mail step / tabs, by the state of `AppModel`.
struct RootView: View {
    let app: AppModel

    var body: some View {
        VStack(spacing: 0) {
            // The ink reaches into the status bar region; the text stays below it. Above the screens, whose backgrounds may reach up.
            if let name = app.env.flatMap({ envNames[$0] }) {
                Text(name).tok("caption").kerning(0.5).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 20).background(Tok.ink.ignoresSafeArea(edges: .top)).zIndex(1)
            }
            if app.outdated { OutdatedBanner() }
            if !app.keys.warning.isEmpty || !app.keys.clubWarning.isEmpty { KeyWarningBanner(text: [app.keys.warning, app.keys.clubWarning].filter { !$0.isEmpty }.joined(separator: " ")) }
            if !app.ready { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity, maxHeight: .infinity) }
            else if app.me == nil { LoginFlow(app: app) }
            else if let sheet = app.keys.sheet { RecoverySheetView(app: app, text: sheet) }
            else if app.keys.locked { UnlockView(app: app) }
            else if app.needsClub { ClubSelectView(app: app) }
            else if app.needsEmailStep { EmailStepView(app: app) }
            else { ShellView(app: app) }
        }
        .background(Tok.surface.ignoresSafeArea())
        .overlay(alignment: .bottom) {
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
        .task { await app.start() }
        .task(id: KeySync(me: app.me?.id, club: app.club?.id, unlocked: app.keys.unlocked)) { await app.keys.syncClub(me: app.me, club: app.club); await app.nameMe() }
    }
}

/// What the roster check of the club in view depends on.
private struct KeySync: Equatable { var me: String?; var club: String?; var unlocked: Bool }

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
enum AppTab: Hashable { case start, anwesend, plan, leitung, mehr }

struct ShellView: View {
    @Bindable var app: AppModel

    var body: some View {
        VStack(spacing: 0) {
            if let me = app.me, !me.emailVerified { EmailBanner(app: app, me: me) }
            if let r = app.me?.actingRole { ActingBar(app: app, role: r) }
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
            .id(app.me?.actingRole ?? "") // a switch drops the loaded screen state, which was shaped for the other role
        }
    }
}

extension AppModel {
    /// PUT or DELETE /me/acting-role; the answer is the person as the session now sees them.
    func setActing(_ role: String?) async {
        do {
            setMe(try await Api.call {
                if let role { return try await Api.client.setActingRole(body: .json(.init(role: role))).ok.body.json }
                return try await Api.client.clearActingRole().ok.body.json
            })
        }
        catch { show(errText(error)) }
    }
}

/// Shown while the session acts with a lower role; «Zurück» restores the held roles.
struct ActingBar: View {
    let app: AppModel
    let role: String
    var body: some View {
        HStack(spacing: Tok.space4) {
            Text("Du siehst GeTu als \(roleLabel(role)).").tok("label").foregroundStyle(Tok.ink)
            Spacer()
            Button("Zurück") { Task { await app.setActing(nil) } }
                .tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).accessibilityIdentifier("acting.back")
        }
        .padding(Tok.space4).background(Tok.surfaceRaised)
        .overlay(alignment: .bottom) { Rectangle().fill(Tok.amber).frame(height: 2) }
    }
}

/// The Admin row of «Mehr» shows for managers (head_coach, club_admin) and J+S (Jugend+Sport) coaches, as in apps/web/src/App.tsx.
func showsAdmin(_ roles: [String]) -> Bool { roles.contains(V.head_coach) || roles.contains(V.club_admin) || roles.contains(V.js_coach) }
/// Roles one may act as in «Mehr» (ADR 0022): coach and head_coach ranked below the highest held role, highest first.
func lowerRoles(_ roles: [String], acting: String? = nil) -> [String] {
    if acting != nil { return [] } // «Zurück» comes first, as the held roles are not known while acting
    let rank = [V.club_admin: 3, V.head_coach: 2, V.coach: 1]
    let top = roles.compactMap { rank[$0] }.max() ?? 0
    return [V.head_coach, V.coach].filter { rank[$0]! < top }
}
func roleLabel(_ r: String) -> String { r == V.club_admin ? "Admin" : r == V.head_coach ? "Hauptleitung" : "Leitung" }
/// The admin page (apps/web/src/admin.tsx) lives under the API server's base URL.
func adminURL(_ base: URL) -> URL { base.appendingPathComponent("admin") }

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
        let manager = me?.roles.contains { $0 == V.head_coach || $0 == V.club_admin } == true
        NavigationStack {
            List {
                if let me {
                    Section {
                        if let club = app.club { ClubMark(club: club, height: 40, rev: app.logoRev) }
                        HStack(spacing: Tok.space4) {
                            Text(String(me.name.prefix(1))).tok("title").frame(width: 48, height: 48).background(Tok.petrolSoft, in: Circle())
                            VStack(alignment: .leading) {
                                Text(me.name).tok("heading").foregroundStyle(Tok.ink)
                                Text(([me.email.flatMap { $0.isEmpty ? nil : $0 }].compactMap { $0 } + [me.roles.contains(V.club_admin) ? "Admin" : me.roles.contains(V.head_coach) ? "Hauptleitung" : "Leitung"]).joined(separator: " · "))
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
                        NavigationLink { MeineView(app: app) } label: { rowLabel("Meine Einsätze", "person", sub: "Deine Tage als Leitung und deine Fahrten") }
                        NavigationLink { NotificationsView(app: app, manager: manager) } label: { rowLabel("Benachrichtigungen", "bell", sub: "Leitung gesucht und Anwesenheit") }
                    }
                    if let me, showsAdmin(me.roles) {
                        Button { openURL(adminURL(Api.baseURL)) } label: { rowLabel("Admin", "slider.horizontal.3", sub: "Im Browser öffnen") }.buttonStyle(.plain)
                            .accessibilityIdentifier("more.admin")
                    }
                }
                if let me, !lowerRoles(me.roles, acting: me.actingRole).isEmpty {
                    Section {
                        ForEach(lowerRoles(me.roles, acting: me.actingRole), id: \.self) { r in
                            Button { act(r) } label: { rowLabel("Als \(roleLabel(r)) ansehen", "person.crop.circle") }.buttonStyle(.plain)
                                .accessibilityIdentifier("more.act.\(r)")
                        }
                    }
                }
                Section {
                    if clubs > 1 { Button { app.leaveClub() } label: { rowLabel("Verein wechseln", "building.2", sub: app.club?.name) }.buttonStyle(.plain) }
                    Button { fbShot = captureScreen(); fbPage = capturePage("/mehr", "", PAGE_TITLES["/mehr"]); feedback = true } label: { rowLabel("Feedback senden", "bubble.left") }
                        .buttonStyle(.plain).accessibilityIdentifier("more.feedback")
                    Button { app.logout() } label: { Label("Abmelden", systemImage: "rectangle.portrait.and.arrow.right") }
                        .foregroundStyle(Tok.ink).accessibilityIdentifier("more.logout")
                } header: { Text("Konto") } footer: {
                    Text(versionLine(app: Api.appVersion, server: app.serverVersion)).tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted)
                        .accessibilityElement(children: .ignore).accessibilityLabel(versionLine(app: Api.appVersion, server: app.serverVersion))
                }
            }
            .scrollContentBackground(.hidden).background(Tok.surface)
            .navigationTitle("Mehr")
            .navigationDestination(isPresented: $contestsOpen) { ContestsView(app: app) }
            .onChange(of: app.contestWish) { _, w in if w != nil { contestsOpen = true } }
            .onAppear { if app.contestWish != nil { contestsOpen = true } }
            .fullScreenCover(isPresented: $elemente) { ElementeView(app: app) }
            .sheet(isPresented: $feedback) {
                if let me { FeedbackSheet(me: me, page: fbPage, screen: fbShot, draft: $fbDraft, onSent: { feedback = false; fbDraft = FeedbackDraft(); app.show(THANKS) }, onClose: { feedback = false }) }
            }
            .task(id: app.club?.id) { if let m = try? await Api.call({ try await Api.client.listMyClubs().ok.body.json }) { clubs = m.count } }
        }
    }

    private func act(_ r: String) {
        Task { await app.setActing(r) }
    }

    private func rowLabel(_ title: String, _ icon: String, sub: String? = nil) -> some View {
        Label { VStack(alignment: .leading) { Text(title); if let sub { Text(sub).tok("caption").foregroundStyle(Tok.inkMuted) } } } icon: { Image(systemName: icon) }
    }
}
