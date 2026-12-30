import SwiftUI

// Bits the Start and the Trainingsplan screens share (as in apps/android/app/src/main/java/ch/getu/app/PlanUi.kt).

struct ColorSquare: View {
    var body: some View { RoundedRectangle(cornerRadius: 2).fill(Tok.color("sport-getu")).frame(width: 10, height: 10).accessibilityHidden(true) }
}

/// Round ringed dot before a group name (docs/adr/0017-group-colour.md); nothing for no or an unknown colour. The name beside it carries the information.
struct GroupDot: View {
    let color: String?
    var body: some View {
        if let c = groupColor(color) { Circle().fill(Color(hex: c)).overlay(Circle().stroke(Tok.line, lineWidth: 1)).frame(width: 10, height: 10).accessibilityHidden(true) }
    }
}

/// The planned absences of a group on a training day (docs/adr/0029-planning-absences.md): one chip per person; `editable` adds «Turner:in abmelden», which `open` gets as nil.
struct GroupAbsences: View {
    let group: String
    let away: [Day.participantAbsencesPayloadPayload]
    let editable: Bool
    let open: (Day.participantAbsencesPayloadPayload?) -> Void
    var body: some View {
        // A kind this build does not know is left out, as with the coaches' absences.
        let known = away.compactMap { a in (a.kind == V.A ? "Abwesend" : a.kind == V.E ? "Eventuell" : nil).map { (a: a, text: "\(a.person.name) · \($0)") } }
        if !known.isEmpty || editable {
            VStack(alignment: .leading, spacing: Tok.space1) {
                if !known.isEmpty { Text("Abmeldungen").tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink) }
                FlowLayout(hSpacing: Tok.space2, vSpacing: Tok.space2) {
                    ForEach(known, id: \.a.person.id) { x in
                        if editable { FlowButton(title: x.text) { open(x.a) }.accessibilityLabel("\(x.text), \(group)") }
                        else { Text(x.text).tok("label").foregroundStyle(Tok.ink) }
                    }
                    if editable {
                        Button { open(nil) } label: { Text("Turner:in abmelden").tok("label").fontWeight(.semibold).underline().foregroundStyle(Tok.petrol).frame(minHeight: 44).contentShape(Rectangle()) }
                            .accessibilityLabel("Turner:in abmelden, \(group)")
                    }
                }
                .buttonStyle(.borderless)
            }
            .padding(.bottom, Tok.space2)
        }
    }
}

/// White card with a hairline border, as the design's `.card`.
struct GCard<Content: View>: View {
    var fill: Color = Tok.surfaceRaised
    var edge: Color = Tok.line
    var edgeWidth: CGFloat = 1
    var radius: CGFloat = Tok.radiusLg
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(fill)
            .clipShape(RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).stroke(edge, lineWidth: edgeWidth))
    }
}

/// The two-capital apparatus code with its icon; the full name is the spoken description.
struct Apparatus: View {
    let code: String
    var style = "caption"
    var color: Color = Tok.inkMuted
    var textColor: Color?
    var body: some View {
        HStack(spacing: 2) {
            Image("Apparatus" + code.uppercased()).resizable().scaledToFit().frame(width: 14, height: 14).foregroundStyle(color)
            Text(code.uppercased()).tok(style).foregroundStyle(textColor ?? color).lineLimit(1).minimumScaleFactor(0.6)
        }
        .accessibilityElement(children: .ignore).accessibilityLabel(apparatusName(code) ?? code)
    }
}

/// Wraps its children onto lines (as `FlowRow` in apps/android/app/src/main/java/ch/getu/app/PlanUi.kt).
struct FlowLayout: Layout {
    var hSpacing: CGFloat = Tok.space4
    var vSpacing: CGFloat = Tok.space1

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { place(proposal.width ?? .infinity, subviews).size }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (s, p) in zip(subviews, place(bounds.width, subviews).points) { s.place(at: CGPoint(x: bounds.minX + p.x, y: bounds.minY + p.y), proposal: ProposedViewSize(width: min(s.sizeThatFits(.unspecified).width, bounds.width), height: nil)) }
    }
    private func place(_ width: CGFloat, _ subviews: Subviews) -> (size: CGSize, points: [CGPoint]) {
        var points: [CGPoint] = [], x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, maxX: CGFloat = 0
        for s in subviews {
            let ideal = s.sizeThatFits(.unspecified)
            // an item wider than the line wraps its own text instead of widening the layout
            let sz = ideal.width > width ? s.sizeThatFits(ProposedViewSize(width: width, height: nil)) : ideal
            if x > 0 && x + sz.width > width { x = 0; y += line + vSpacing; line = 0 }
            points.append(CGPoint(x: x, y: y)); x += sz.width + hSpacing; line = max(line, sz.height); maxX = max(maxX, x - hSpacing)
        }
        return (CGSize(width: maxX, height: y + line), points)
    }
}

/// Always-visible legend of the apparatus codes, near the first use on the Trainingsplan.
struct ApparatusLegend: View {
    /// Only the Tabelle uses «–» and «frei».
    var table = false
    var body: some View {
        FlowLayout {
            ForEach(["BA", "RE", "BO", "SSB", "SR", "SP"], id: \.self) { c in
                HStack(spacing: 0) { Apparatus(code: c); Text(" \(apparatusName(c) ?? "")").tok("caption").foregroundStyle(Tok.ink) }
            }
            if table { Text(LEGEND.components(separatedBy: "Sprung. ").last ?? "").tok("caption").foregroundStyle(Tok.ink) }
        }
        .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A title with the group's apparatus icons after it, as the Trainingsplan rows.
struct WithDisc<Title: View>: View {
    let g: GroupSession
    var color: Color = Tok.inkMuted
    @ViewBuilder var title: Title
    var body: some View {
        HStack(spacing: Tok.space2) { title; ForEach(g.resources, id: \.self) { Apparatus(code: $0, color: color) } }
    }
}

/// "Leitung: <name>, Du" / "Leitung offen": the coach line of a group on the Start.
func coachNames(_ g: GroupSession, _ me: String) -> String {
    let names = g.slots.compactMap { x in x.person.map { $0.id == me ? "Du" : $0.name } }
    return names.isEmpty ? "Leitung offen" : "Leitung: " + names.joined(separator: ", ") + (g.slots.count > names.count ? ", offen" : "")
}

/// The phone plan's coach line: names (yours bold with "(Du)"), one amber "Offen" per open slot; a group without any coach shows one "Offen".
func coachesLine(_ g: GroupSession, _ me: String) -> Text {
    let named = g.slots.compactMap(\.person)
    let open = !named.isEmpty ? g.slots.count - named.count : min(1, g.slots.count)
    var parts: [Text] = named.map { $0.id == me ? Text("\($0.name) (Du)").bold() : Text($0.name) }
    parts += (0..<open).map { _ in Text("Offen").fontWeight(.semibold).foregroundStyle(Tok.amber) }
    return parts.enumerated().reduce(Text("")) { $0 + ($1.offset > 0 ? Text(", ") : Text("")) + $1.element }
}

/// Pill button of the filter row; the dropdown one opens a picker sheet.
struct GChip: View {
    let label: String
    let selected: Bool
    var dropdown = false
    let action: () -> Void
    var body: some View {
        // A tap gesture instead of a Button: on a screen with a navigation bar the button style drew stray vertical edges around the capsule in snapshots.
        HStack(spacing: Tok.space1) {
            Text(label).tok("label")
            if dropdown { Image(systemName: "chevron.down").font(.caption2.weight(.semibold)) }
        }
        .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(minHeight: 44)
        .background { Capsule().fill(selected ? Tok.petrolSoft : Tok.surfaceRaised); Capsule().stroke(selected ? Tok.petrolSoft : Tok.inkMuted, lineWidth: 1) }
        .contentShape(Capsule()).onTapGesture(perform: action)
        .accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

struct Opt: Identifiable { let id: String; let label: String; var square = false; var sub: String? = nil; var enabled = true }

/// One choice out of many as a sheet with a list (search above 10 options or on demand).
struct PickerSheet: View {
    let title: String
    let options: [Opt]
    let selected: String
    var search = false
    let onPick: (String) -> Void
    let onClose: () -> Void
    @State private var query = ""

    var body: some View {
        let shown = query.isEmpty ? options : options.filter { $0.label.localizedCaseInsensitiveContains(query) }
        NavigationStack {
            List(shown) { o in
                Button { onPick(o.id) } label: {
                    HStack(spacing: Tok.space2) {
                        if o.square { ColorSquare() }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(o.label).tok("body").foregroundStyle(o.enabled || o.id == selected ? Tok.ink : Tok.inkMuted)
                            if let sub = o.sub { Text(sub).tok("caption").foregroundStyle(Tok.inkMuted) }
                        }
                        Spacer()
                        if o.id == selected { Image(systemName: "checkmark").foregroundStyle(Tok.petrol) }
                    }
                    .frame(minHeight: 44)
                }
                .disabled(!o.enabled && o.id != selected)
                .accessibilityAddTraits(o.id == selected ? .isSelected : [])
            }
            .listStyle(.plain)
            .modifier(Searchable(on: search || options.count > 10, text: $query))
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onClose).foregroundStyle(Tok.petrol) } }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }
}

private struct Searchable: ViewModifier {
    let on: Bool
    @Binding var text: String
    func body(content: Content) -> some View { if on { content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Suchen") } else { content } }
}
