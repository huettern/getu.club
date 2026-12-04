import SwiftUI

// What the Admin screens share (Android's AdminKit.kt and the ListRow of AdminScreen.kt), in native controls: Form sheets, List rows, DatePicker, alerts.

/// Form in a sheet: «Abbrechen» left, the action right (Android's FullDialog). The keyboard shrinks the form, not covers it.
struct FormSheet<Content: View>: View {
    let title: String
    var action = "Speichern"
    var enabled = true
    let onAction: () -> Void
    let onClose: () -> Void
    @ViewBuilder var content: Content

    var body: some View {
        NavigationStack {
            Form { content.listRowBackground(Tok.surfaceRaised) }
                .tok("body").tint(Tok.petrol)
                .scrollContentBackground(.hidden).background(Tok.surface)
                .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onClose).foregroundStyle(Tok.petrol) }
                    ToolbarItem(placement: .confirmationAction) { Button(action, action: onAction).fontWeight(.semibold).foregroundStyle(enabled ? Tok.petrol : Tok.inkMuted).disabled(!enabled) }
                }
        }
        .presentationDragIndicator(.visible)
    }
}

/// A caption below a form section.
struct FormNote: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).tok("caption").fontWeight(.regular).foregroundStyle(Tok.inkMuted).fixedSize(horizontal: false, vertical: true) }
}

/// Label left, the text right; `number` keeps digits only (J+S-Nummer).
struct FormField: View {
    enum Kind { case text, email, number }
    let label: String
    @Binding var text: String
    var kind: Kind = .text
    var body: some View {
        LabeledContent(label) {
            TextField("", text: kind == .number ? Binding(get: { text }, set: { text = String($0.filter(\.isNumber).prefix(10)) }) : $text)
                .multilineTextAlignment(.trailing).textInputAutocapitalization(kind == .email || kind == .number ? .never : .words).autocorrectionDisabled(kind != .text)
                .keyboardType(kind == .email ? .emailAddress : kind == .number ? .numberPad : .default)
        }
        .tok("body").foregroundStyle(Tok.ink)
    }
}

/// A row that opens a picker sheet: label left, the current value right.
struct FormPick: View {
    let label: String
    let value: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: Tok.space2) {
                Text(label).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.space2)
                Text(value).foregroundStyle(Tok.inkMuted).lineLimit(2).multilineTextAlignment(.trailing)
                Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Tok.inkMuted)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .tok("body").buttonStyle(.plain).accessibilityLabel("\(label): \(value)")
    }
}

/// A full-width text button inside a form; `danger` is red.
struct FormButton: View {
    let title: String
    var danger = false
    var enabled = true
    let action: () -> Void
    var body: some View {
        Button(title, action: action).tok("body").fontWeight(.semibold).foregroundStyle(!enabled ? Tok.inkMuted : danger ? Tok.absent : Tok.petrol).disabled(!enabled).frame(maxWidth: .infinity, minHeight: 44)
    }
}

/// Two-line row of the boards: round lead, bold primary, muted secondary and third line, chevron.
struct AdminRow<Lead: View, Trail: View>: View {
    let primary: String
    var secondary = ""
    var third = ""
    var chevron = true
    @ViewBuilder var lead: Lead
    @ViewBuilder var trail: Trail

    var body: some View {
        HStack(spacing: 12) {
            lead.frame(width: 40, height: 40).background(Tok.surface, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(primary).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                if !secondary.isEmpty { Muted(secondary) }
                if !third.isEmpty { Muted(third) }
            }
            Spacer(minLength: 0)
            trail
            if chevron { Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Tok.inkMuted).accessibilityHidden(true) }
        }
        .frame(minHeight: 56).contentShape(Rectangle())
    }
}

extension AdminRow where Trail == EmptyView {
    init(_ primary: String, _ secondary: String = "", third: String = "", chevron: Bool = true, @ViewBuilder lead: () -> Lead) {
        self.init(primary: primary, secondary: secondary, third: third, chevron: chevron, lead: lead, trail: { EmptyView() })
    }
}

/// The first letter of a name in the round lead.
struct Initial: View {
    let name: String
    var body: some View { Text(String(name.prefix(1))).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink).accessibilityHidden(true) }
}

/// Page of a section: the list on the paper colour, the error and the empty text above it.
extension View {
    func adminList() -> some View { listStyle(.plain).scrollContentBackground(.hidden).background(Tok.surface) }
}

/// «dd.MM.yyyy HH:mm» in Zurich time (Android's `stamp`).
func stamp(_ d: Date) -> String {
    let f = DateFormatter(); f.locale = Locale(identifier: "de_CH"); f.timeZone = TimeZone(identifier: "Europe/Zurich"); f.dateFormat = "dd.MM.yyyy HH:mm"
    return f.string(from: d)
}

/// The system share sheet with plain text or a link (invite links; part 2 shares files the same way).
struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

/// A sheet's payload for `.sheet(item:)`.
struct Shared: Identifiable { let id = UUID(); let text: String }

/// A date field on the system date picker; the value is YYYY-MM-DD.
struct FormDate: View {
    let label: String
    @Binding var value: String
    var body: some View {
        DatePicker(label, selection: Binding(get: { dateOf(value) }, set: { value = isoOf($0) }), displayedComponents: .date)
            .environment(\.timeZone, TimeZone(identifier: "UTC")!).environment(\.locale, Locale(identifier: "de_CH"))
            .tok("body").foregroundStyle(Tok.ink).frame(minHeight: 44)
    }
}

/// A time field HH:MM on the system time picker.
struct FormTime: View {
    let label: String
    @Binding var value: String
    var body: some View {
        DatePicker(label, selection: Binding(get: { dateOf("1970-01-01").addingTimeInterval(Double((Int(value.prefix(2)) ?? 0) * 3600 + (Int(value.dropFirst(3).prefix(2)) ?? 0) * 60)) },
                                             set: { let s = Int($0.timeIntervalSince1970); value = String(format: "%02d:%02d", s / 3600 % 24, s / 60 % 60) }), displayedComponents: .hourAndMinute)
            .environment(\.timeZone, TimeZone(identifier: "UTC")!).environment(\.locale, Locale(identifier: "de_CH"))
            .tok("body").foregroundStyle(Tok.ink).frame(minHeight: 44)
    }
}

/// A whole number with minus and plus; the value is shown at the right.
struct FormStepper: View {
    let label: String
    @Binding var value: Int
    let range: ClosedRange<Int>
    var body: some View {
        Stepper(value: $value, in: range) {
            HStack { Text(label); Spacer(minLength: Tok.space2); Text("\(value)").foregroundStyle(Tok.inkMuted).monospacedDigit() }
        }
        .tok("body").foregroundStyle(Tok.ink).frame(minHeight: 44).accessibilityValue("\(value)")
    }
}

/// A switch row (Android's SwitchRow).
struct FormSwitch: View {
    let label: String
    @Binding var isOn: Bool
    var body: some View { Toggle(label, isOn: $isOn).tint(Tok.petrol).tok("body").foregroundStyle(Tok.ink).frame(minHeight: 44) }
}

/// People with a check mark each and a search field; «Fertig» returns the selection (Android's PeopleSheet).
struct PeopleSheet: View {
    let title: String
    let people: [(id: String, name: String)]
    let onDone: (Set<String>) -> Void
    let onClose: () -> Void
    @State private var sel: Set<String>
    @State private var query = ""

    init(title: String, people: [(id: String, name: String)], selected: Set<String>, onDone: @escaping (Set<String>) -> Void, onClose: @escaping () -> Void) {
        self.title = title; self.people = people; self.onDone = onDone; self.onClose = onClose; _sel = State(initialValue: selected)
    }

    var body: some View {
        let shown = query.isEmpty ? people : people.filter { $0.name.localizedCaseInsensitiveContains(query) }
        NavigationStack {
            List(shown, id: \.id) { p in
                Button { if sel.contains(p.id) { sel.remove(p.id) } else { sel.insert(p.id) } } label: {
                    HStack(spacing: 12) {
                        Image(systemName: sel.contains(p.id) ? "checkmark.circle.fill" : "circle").foregroundStyle(sel.contains(p.id) ? Tok.petrol : Tok.inkMuted).accessibilityHidden(true)
                        Text(p.name).tok("body").foregroundStyle(Tok.ink)
                        Spacer()
                    }
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityAddTraits(sel.contains(p.id) ? .isSelected : [])
            }
            .listStyle(.plain).searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Suchen")
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onClose).foregroundStyle(Tok.petrol) }
                ToolbarItem(placement: .confirmationAction) { Button("Fertig") { onDone(sel) }.fontWeight(.semibold).foregroundStyle(Tok.petrol) }
            }
        }
        .presentationDetents([.large])
    }
}

/// A file for the share sheet, which also offers «In Dateien sichern» (Android's `shareFile`).
struct SharedFile: Identifiable {
    let id = UUID()
    let url: URL
    /// Writes `data` as `name` in the temporary folder.
    init(_ name: String, _ data: Data) throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        url = dir.appendingPathComponent(name)
        try data.write(to: url)
    }
}

/// A status line in the colour of its meaning (Android's `Text(color = ...)` lines).
struct Note: View {
    let text: String
    var color: Color = Tok.inkMuted
    init(_ text: String, _ color: Color = Tok.inkMuted) { self.text = text; self.color = color }
    var body: some View { Text(text).tok("label").foregroundStyle(color).fixedSize(horizontal: false, vertical: true) }
}

/// Android's `scope.save`: busy while the call runs, the German error in the sheet when it fails, `done` when it worked.
@Observable @MainActor
final class Saving {
    var busy = false
    var error = ""
    func run(_ block: @escaping @MainActor () async throws -> Void, done: @escaping @MainActor () -> Void) {
        busy = true; error = ""
        Task {
            do { try await block(); busy = false; done() } catch let e { busy = false; error = errText(e) }
        }
    }
}

/// An optional date row: «–» until one is set, then the date picker and a clear button.
struct FormOptDate: View {
    let label: String
    @Binding var value: String
    var body: some View {
        HStack(spacing: Tok.space2) {
            if value.isEmpty {
                Text(label).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.space2)
                Button { value = today() } label: { Text("–").foregroundStyle(Tok.inkMuted).frame(minWidth: 44, minHeight: 44) }.buttonStyle(.plain).accessibilityLabel("\(label) wählen")
            } else {
                FormDate(label: label, value: $value)
                Button { value = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Tok.inkMuted).frame(width: 44, height: 44) }.buttonStyle(.borderless).accessibilityLabel("\(label) entfernen")
            }
        }
        .tok("body").frame(minHeight: 44)
    }
}
