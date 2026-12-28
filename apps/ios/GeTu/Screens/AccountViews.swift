import SwiftUI

@Observable @MainActor
final class AgreementModel {
    var ticked = false
    var busy = false
    var error = ""

    func accept(_ app: AppModel, _ version: String) async {
        guard ticked, !busy else { return }
        busy = true; error = ""
        do { try await app.acceptAgreement(version) }
        catch let e as ApiError where e.code == "privacy_version_stale" {
            ticked = false; error = "Der Text wurde gerade geändert. Lies ihn nochmals und stimme neu zu."
            await app.loadAgreement()
        } catch { self.error = GENERIC_ERROR }
        busy = false
    }
}

/// Stands in for every page while the account has not accepted the current privacy agreement (ADR 0026 §7).
struct AgreementView: View {
    let app: AppModel
    let version: String
    @State var model = AgreementModel()

    var body: some View {
        @Bindable var m = model
        AuthForm {
            Text("Datenschutz").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted("Bevor es weitergeht, brauchen wir deine Zustimmung zur aktuellen Datenschutzvereinbarung. Sie sagt, welche Daten GeTu.club speichert, wer sie sieht und welche Rechte du hast.")
            Link("Ganze Vereinbarung lesen", destination: agreementURL(Api.baseURL)).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 48)
            Toggle(isOn: $m.ticked) { Text("Ich stimme der Datenschutzvereinbarung zu.").tok("body").foregroundStyle(Tok.ink) }
                .tint(Tok.petrol).accessibilityIdentifier("agreement.tick")
            ErrorBox(m.error)
            GButton("Einverstanden", primary: true) { Task { await m.accept(app, version) } }.disabled(!m.ticked || m.busy).accessibilityIdentifier("agreement.accept")
            GTextButton("Abmelden") { app.leave(.logout) }
            if app.me?.actingBy == nil { DeleteAccountButton(app: app) }
        }
        // A tick never carries over to another version.
        .onChange(of: version) { model.ticked = false }
    }
}

/// «Konto löschen» below the club selection and the agreement screen.
struct DeleteAccountButton: View {
    let app: AppModel
    @State private var open = false
    var body: some View {
        GTextButton("Konto löschen", danger: true) { open = true }.accessibilityIdentifier("account.delete")
            .sheet(isPresented: $open) { DeleteAccountView(app: app) { open = false } }
    }
}

@Observable @MainActor
final class DeleteAccountModel {
    var password = ""
    var busy = false
    var error = ""
    /// The clubs whose only admin this account is, from the refusal; `chosen` are those to delete with it.
    var clubs: [ProblemClub] = []
    var chosen: Set<String> = []

    /// Every club that would be left without an admin is ticked (handing one over happens in the web).
    var ready: Bool { !password.isEmpty && !busy && clubs.allSatisfy { chosen.contains($0.id) } }

    func submit(_ app: AppModel) async {
        guard ready else { return }
        busy = true; error = ""
        do { try await app.deleteAccount(password: password, deleteClubs: clubs.map(\.id).filter(chosen.contains)) }
        catch {
            let e = error as? ApiError
            if e?.code == "last_admin" { clubs = e?.clubs ?? []; chosen = [] }
            if e?.code == "validation" { clubs = []; chosen = [] }
            self.error = deleteError(error)
        }
        busy = false
    }
}

/// What goes, what stays with the club, the password and the red button (ADR 0027 §6).
struct DeleteAccountView: View {
    let app: AppModel
    let onClose: () -> Void
    @State var model = DeleteAccountModel()
    @Environment(\.openURL) private var openURL

    var body: some View {
        @Bindable var m = model
        NavigationStack {
            AuthForm {
                section("Das wird gelöscht", "Dein Login mit E-Mail-Adresse und Passwort, deine Schlüssel, deine Einstellungen und Benachrichtigungen. Du wirst auf allen Geräten abgemeldet. Deine künftigen Leitungen werden frei.")
                section("Das bleibt beim Verein", "Dein Name (ohne Login), Anwesenheiten, vergangene Trainings, Hinweise, Listen, Wettkampfresultate, Abwesenheiten, Einträge im Protokoll und die signierte Mitgliederliste. Der Verein kann deinen Namen selbst entfernen. Der Nachweis deiner Zustimmung zum Datenschutz bleibt 3 Jahre.")
                Text("Das lässt sich nicht rückgängig machen.").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                if !m.clubs.isEmpty {
                    Text("Du bist der einzige Admin").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    Muted("Entweder du übergibst den Verein: Mach unter «Admin › Personen» jemand anderen zum Admin und komm dann wieder. Oder du löschst ihn mit: Er ist sofort gesperrt und wird nach 60 Tagen mit allen Daten gelöscht.")
                    GTextButton("Im Browser öffnen") { openURL(adminURL(Api.baseURL).appendingPathComponent("personen")) }
                    ForEach(m.clubs, id: \.id) { c in
                        Toggle(isOn: Binding(get: { m.chosen.contains(c.id) }, set: { if $0 { m.chosen.insert(c.id) } else { m.chosen.remove(c.id) } })) {
                            Text("«\(c.name)» mitlöschen").tok("body").foregroundStyle(Tok.ink)
                        }
                        .tint(Tok.absent)
                    }
                }
                GField(label: "Passwort", text: $m.password, kind: .password, id: "delete.password")
                ErrorBox(m.error)
                Button { Task { await m.submit(app) } } label: { Text("Konto endgültig löschen").tok("label").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 32) }
                    .buttonStyle(.borderedProminent).tint(Tok.absent).disabled(!m.ready).accessibilityIdentifier("delete.submit")
                GTextButton("Abbrechen", action: onClose).disabled(m.busy)
            }
            .navigationTitle("Konto löschen").lightBar()
        }
        .interactiveDismissDisabled(m.busy)
    }

    private func section(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: Tok.space1) {
            Text(title).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            Muted(text)
        }
    }
}
