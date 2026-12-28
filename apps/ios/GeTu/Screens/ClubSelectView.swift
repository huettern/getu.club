import SwiftUI

@Observable @MainActor
final class ClubSelectModel {
    var memberships: [Components.Schemas.Membership]?
    var loadError = false
    var busy = false
    var error = ""

    init(memberships: [Components.Schemas.Membership]? = nil) { self.memberships = memberships }

    func load() async {
        do { memberships = try await Api.call { try await Api.client.listMyClubs().ok.body.json }; loadError = false } catch { loadError = true }
    }

    func choose(_ club: Components.Schemas.Club, _ app: AppModel) {
        guard !busy else { return }
        busy = true; error = ""
        Task {
            do { app.setMe(try await Api.chooseClub(club.id)) } catch { self.error = tooMany(error).isEmpty ? GENERIC_ERROR : tooMany(error) }
            busy = false
        }
    }
}

/// After login when no club is chosen: lockup bar, greeting, one card per membership.
struct ClubSelectView: View {
    let app: AppModel
    @State private var model: ClubSelectModel
    init(app: AppModel, model: ClubSelectModel = ClubSelectModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        if let me = app.me {
            VStack(spacing: 0) {
                HStack(spacing: Tok.space2) {
                    Image("BrandLockup").resizable().scaledToFit().frame(height: 32).accessibilityLabel("GeTu.club")
                    Spacer()
                    Text(me.email ?? "").tok("caption").foregroundStyle(Tok.inkMuted).lineLimit(1).frame(maxWidth: 130, alignment: .trailing)
                    Button("Abmelden") { app.logout() }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 48)
                        .accessibilityIdentifier("club.logout")
                }
                .padding(.leading, Tok.space4).padding(.trailing, Tok.space2).frame(minHeight: 64)
                .background(Tok.surfaceRaised.ignoresSafeArea(edges: .top))
                Divider().overlay(Tok.line)
                ScrollView {
                    list(me).frame(maxWidth: 560, alignment: .leading).padding(Tok.space4).frame(maxWidth: .infinity)
                }
            }
            .background(Tok.surface.ignoresSafeArea())
            .task { await model.load() }
        }
    }

    @ViewBuilder private func list(_ me: Components.Schemas.Me) -> some View {
        let m = model
        // A platform admin without any membership has nothing to open here: the platform area is web only.
        let platformOnly = me.platformAdmin && m.memberships?.isEmpty == true
        VStack(alignment: .leading, spacing: Tok.space4) {
            if platformOnly {
                Text("Die Plattform verwaltest du im Web auf getu.club.").tok("title").foregroundStyle(Tok.ink)
                GButton("Abmelden") { app.logout() }
            } else {
                Text("\(hoi(me.name)), wähle deinen Verein").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            }
            ErrorBox(m.error)
            if m.loadError {
                ErrorBox("Die Vereine konnten nicht geladen werden. Versuche es nochmals.")
                GButton("Nochmals versuchen") { Task { await m.load() } }
            }
            else if let ms = m.memberships {
                VStack(spacing: Tok.space2) { ForEach(ms, id: \.club.id) { card($0) } }
            } else {
                ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity).padding(Tok.space6)
            }
            if !platformOnly { Muted("Ein Verein fehlt? Der Admin dieses Vereins lädt dich mit deiner E-Mail-Adresse ein.") }
            if me.actingBy == nil { DeleteAccountButton(app: app) }
        }
    }

    private func card(_ ms: Components.Schemas.Membership) -> some View {
        let c = ms.club, roles = roleLabels(ms.roles), suspended = c.status == "suspended"
        let label = "\(c.name), \(roles)" + (suspended ? ", gesperrt" : "") + (ms.lastOpened ? ", zuletzt geöffnet" : "")
        return Button { model.choose(c, app) } label: {
            HStack(spacing: Tok.space4) {
                // The logo route serves the current club only, so the other clubs show their initials.
                if c.id == app.club?.id && c.hasLogo {
                    ClubMark(club: c, height: 48, rev: app.logoRev).padding(4).frame(width: 56, height: 56).background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                } else {
                    Text(clubInitials(c.name)).tok("heading").foregroundStyle(Tok.ink).frame(width: 56, height: 56)
                        .background(Tok.petrolSoft, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                }
                VStack(alignment: .leading, spacing: Tok.space1) {
                    Text(c.name).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                    Muted(roles)
                    if suspended { Pill(text: "Gesperrt", fill: Tok.color("absent-soft"), ink: Tok.absent) }
                    else if ms.lastOpened { Pill(text: "Zuletzt geöffnet", fill: Tok.surfaceRaised) }
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").foregroundStyle(Tok.inkMuted).accessibilityHidden(true)
            }
            .padding(12).frame(maxWidth: .infinity, minHeight: 72, alignment: .leading)
            .background(ms.lastOpened ? Tok.petrolSoft : Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusLg))
            .contentShape(RoundedRectangle(cornerRadius: Tok.radiusLg))
        }
        .buttonStyle(.plain)
        .disabled(model.busy || suspended)
        .accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityHint("Verein \(c.name) öffnen")
        .accessibilityAddTraits(.isButton)
    }
}
