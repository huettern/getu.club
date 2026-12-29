import SwiftUI
import UserNotifications

private let EVERY = [(1, "Täglich"), (2, "Alle 2 Tage"), (7, "Wöchentlich")]
private let HOURS = (0..<24).map { Opt(id: String($0), label: String(format: "%02d:00", $0)) }

@Observable @MainActor
final class NotificationsModel {
    var p: Components.Schemas.Preferences?
    var failed = false
    var error = ""
    /// Set when the system setting forbids notifications; only read here, the prompt comes with the push registration.
    var denied = false
    var pickHour = false
    var pickOpenHour = false

    init(p: Components.Schemas.Preferences? = nil, failed: Bool = false, error: String = "", denied: Bool = false) { self.p = p; self.failed = failed; self.error = error; self.denied = denied }

    func load() async {
        do { p = try await Api.call { try await Api.client.getMyPreferences().ok.body.json } } catch { failed = true }
        denied = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .denied
    }

    /// Every change saves at once, like the admin screens; a failed save shows the stored value again and says why.
    func commit(_ next: Components.Schemas.Preferences, _ app: AppModel) async {
        let before = p
        p = next; error = ""
        do {
            _ = try await Api.call { try await Api.client.setMyPreferences(body: .json(next)).ok }
            if next.notifyAttendance || (next.notifyOpenSlots == true) { denied = await app.askPush() ? false : true }
            app.show("Gespeichert.")
        } catch { p = before; self.error = errText(error) }
    }
}

/// The Benachrichtigungen page under «Mehr › Optionen». The permission is asked when a setting is turned on.
struct NotificationsView: View {
    let app: AppModel
    let manager: Bool
    @State private var model: NotificationsModel
    @Environment(\.dynamicTypeSize) private var dts
    init(app: AppModel, manager: Bool, model: NotificationsModel = NotificationsModel()) { self.app = app; self.manager = manager; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                if let me = app.me, me.actingBy != nil {
                    // Own-account settings are read-only as another person (ADR 0025).
                    GCard {
                        VStack(alignment: .leading, spacing: Tok.space1) {
                            let first = me.name.split(separator: " ").first.map(String.init)
                            Text("Nur \(first ?? "diese Person") kann das ändern").tok("body").fontWeight(.bold).foregroundStyle(Tok.ink)
                            Text("Benachrichtigungen, Passwort, E-Mail und Schlüssel gehören zum Konto \(first.map { "von \($0)" } ?? "dieser Person").").tok("body").foregroundStyle(Tok.ink)
                        }
                        .padding(Tok.space4).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                else if m.failed { ErrorBox("Die Einstellungen konnten nicht geladen werden.") }
                else if let cur = m.p {
                    row("Wenn eine Gruppe keine Leitung hat", (cur.notifyOpenSlots == true)) { v in var n = cur; n.notifyOpenSlots = v; save(n) }
                    if (cur.notifyOpenSlots == true) { PickerField(label: "Uhrzeit am Tag des Trainings", value: hour((cur.notifyOpenHour ?? 0))) { m.pickOpenHour = true } }
                    if manager {
                        row("Erinnerung an offene Anwesenheiten", cur.notifyAttendance) { v in var n = cur; n.notifyAttendance = v; save(n) }
                        if cur.notifyAttendance {
                            PickerField(label: "Uhrzeit", value: hour(cur.notifyHour)) { m.pickHour = true }
                            VStack(alignment: .leading, spacing: Tok.space1) {
                                Muted("Häufigkeit")
                                Picker("Häufigkeit", selection: Binding(get: { cur.notifyEvery }, set: { v in var n = cur; n.notifyEvery = v; save(n) })) {
                                    ForEach(EVERY, id: \.0) { Text($0.1).tag($0.0) }
                                }
                                .pickerStyle(.segmented)
                            }
                        }
                    }
                    if m.denied && ((cur.notifyOpenSlots == true) || (manager && cur.notifyAttendance)) {
                        Muted("Ohne Erlaubnis zeigt dein iPhone keine Benachrichtigungen an. Erlaube sie in den iOS-Einstellungen unter «Mitteilungen».")
                        Button("Einstellungen öffnen") { if let u = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(u) } }.tok("label").foregroundStyle(Tok.petrol)
                    }
                    Muted("Die Benachrichtigungen kommen in dieser App. Die Einstellung gilt auch für die Webseite.")
                    ErrorBox(m.error)
                } else { Muted("Lädt …") }
            }
            .padding(Tok.space4).frame(maxWidth: 560, alignment: .leading).frame(maxWidth: .infinity)
        }
        .background(Tok.surface.ignoresSafeArea())
        .navigationTitle("Benachrichtigungen").lightBar()
        .task { if app.me?.actingBy == nil && m.p == nil && !m.failed { await m.load() } }
        .sheet(isPresented: $m.pickOpenHour) {
            if let cur = m.p { PickerSheet(title: "Uhrzeit", options: HOURS, selected: String((cur.notifyOpenHour ?? 0)), onPick: { var n = cur; n.notifyOpenHour = Int($0)!; save(n); m.pickOpenHour = false }, onClose: { m.pickOpenHour = false }) }
        }
        .sheet(isPresented: $m.pickHour) {
            if let cur = m.p { PickerSheet(title: "Uhrzeit", options: HOURS, selected: String(cur.notifyHour), onPick: { var n = cur; n.notifyHour = Int($0)!; save(n); m.pickHour = false }, onClose: { m.pickHour = false }) }
        }
    }

    private func hour(_ h: Int) -> String { String(format: "%02d:00", h) }
    private func save(_ n: Components.Schemas.Preferences) { Task { await model.commit(n, app) } }

    private func row(_ title: String, _ on: Bool, _ set: @escaping @MainActor (Bool) -> Void) -> some View {
        let toggle = Toggle(title, isOn: Binding(get: { on }, set: { v in MainActor.assumeIsolated { set(v) } })).tint(Tok.petrol)
        // At accessibility sizes the label gets the full width (beside the switch it broke inside words).
        return Group {
            if dts.isAccessibilitySize {
                VStack(alignment: .leading, spacing: Tok.space1) {
                    Text(title).tok("body").foregroundStyle(Tok.ink).frame(maxWidth: .infinity, alignment: .leading).accessibilityHidden(true)
                    toggle.labelsHidden()
                }
                .padding(.vertical, Tok.space1)
            } else { toggle.tok("body").foregroundStyle(Tok.ink).frame(minHeight: 48) }
        }
    }
}
