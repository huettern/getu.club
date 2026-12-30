import SwiftUI

/// Wrapping button of the Leitung rows and the plan's planned absences: the secondary button from AuthKit.swift at its text width.
struct FlowButton: View {
    let title: String
    var primary = false
    let action: () -> Void
    var body: some View {
        Button(title, action: action).tok("label").fontWeight(.semibold).foregroundStyle(Tok.ink).padding(.horizontal, Tok.space4).frame(minHeight: 48)
            .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd)).overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1))
    }
}

/// A leader of the group: dark when saved; dashed petrol-soft with the tag «aus Plan» while it only comes from the plan. Tap removes; the × shows it.
private struct LeaderChip: View {
    let name: String
    let plan: Bool
    let onRemove: () -> Void
    var body: some View {
        let fg = plan ? Tok.ink : Color.white, shape = RoundedRectangle(cornerRadius: Tok.radiusMd)
        Button(action: onRemove) {
            HStack(spacing: 6) {
                Text(name).tok("body").fontWeight(.semibold)
                if plan { Text("aus Plan").tok("caption").padding(.horizontal, 4).overlay(RoundedRectangle(cornerRadius: Tok.radiusSm).stroke(Tok.petrol, lineWidth: 1)).foregroundStyle(Tok.petrol) }
                Image(systemName: "xmark").font(.caption.weight(.bold))
            }
            .foregroundStyle(fg).padding(.horizontal, 12).frame(minHeight: 48)
            .background(plan ? Tok.petrolSoft : Tok.ink, in: shape)
            .overlay { if plan { shape.stroke(Tok.petrol, style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])) } }
        }
        .buttonStyle(.plain).accessibilityLabel(plan ? "\(name), aus Plan, entfernen" : "\(name) entfernen")
    }
}

/// An empty coach slot of the plan (amber, always with the word).
private struct OpenChip: View {
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "exclamationmark.triangle.fill").font(.caption)
            Text("Offen").tok("body").fontWeight(.semibold)
        }
        .foregroundStyle(Tok.amber).padding(.horizontal, 12).frame(minHeight: 48)
        .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd)).overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.amber, lineWidth: 1.5))
    }
}

/// Selected = sport colour with white text and a check, so selection never rests on colour alone; a moved member is greyed and cannot be changed.
private struct NameToggle: View {
    let name: String
    let on: Bool
    let moved: Bool
    let absence: String?
    let onChange: () -> Void
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 20)
        Button(action: onChange) {
            HStack(spacing: 6) {
                if on { Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(.white) }
                VStack(spacing: 0) {
                    Text(name).tok("body").fontWeight(on ? .semibold : .regular).foregroundStyle(on ? .white : Tok.ink).lineLimit(1).truncationMode(.tail)
                    if moved { Text("nicht mehr in der Gruppe").tok("caption").foregroundStyle(Tok.inkMuted).multilineTextAlignment(.center) }
                    else if let absence { Text(absence).tok("caption").foregroundStyle(on ? .white : Tok.inkMuted) }
                }
            }
            .padding(.horizontal, Tok.space2).padding(.vertical, Tok.space1).frame(maxWidth: .infinity, minHeight: 48)
            .background(on ? Tok.color("sport-getu") : Tok.surfaceRaised, in: shape)
            .overlay(shape.stroke(on ? Tok.color("sport-getu") : Tok.inkMuted, lineWidth: 1))
            .opacity(moved ? 0.5 : 1)
        }
        .buttonStyle(.plain).disabled(moved)
        .accessibilityLabel(name + (moved ? ", nicht mehr in der Gruppe" : absence.map { ", \($0)" } ?? "")).accessibilityAddTraits(on ? [.isSelected] : []).accessibilityValue(on ? "anwesend" : "abwesend")
    }
}

/// A text link that marks the group «Kein Training» or «Nicht erfasst»; «✓» while chosen but unsaved.
private struct MarkButton: View {
    let title: String
    let on: Bool
    let warn: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: Tok.space1) {
                if warn && !on { Image(systemName: "exclamationmark.triangle.fill").font(.caption).foregroundStyle(Tok.amber) }
                Text((on ? "✓ " : "") + title).tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol)
            }
            .frame(minHeight: 48)
        }
    }
}

/// One group of the day: status, members, «Kein Training / niemand da», «Nicht erfasst», Leitung, the page saves all changes at once.
struct GroupCard: View {
    let model: AnwesendModel
    let g: AttGroup
    let overline: String?
    let names: [String: String]
    @Environment(\.dynamicTypeSize) private var dts
    /// Smallest member button; it grows with the text, so a large Dynamic Type gets one column.
    @ScaledMetric private var column: CGFloat = 150

    var body: some View {
        let m = model
        let ms = g.members.filter { $0.moved != true }
        let here = ms.filter { m.present.contains(presentKey(g, $0.id)) }.count
        let all = allMarked(g.members) { m.present.contains(presentKey(g, $0)) }
        let ids = m.leadersOf(g)
        let plan = g.leadersPrefilled ? Set(g.leaders.map(\.id)) : []
        let status = leaderStatus(g)
        let key = entryKey(g), ro = g.readOnly == true
        let changed = m.diff.contains { $0.key == key }
        let need = needsRecording(g, changed)
        let gs = groupStatus(g.recordedBy != nil, g.empty, here, ms.count, changed, need, g.skipped == true)
        let header = dts.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tok.space2)) : AnyLayout(HStackLayout(alignment: .top, spacing: Tok.space2))
        GCard(fill: g.mine ? Tok.petrolSoft : Tok.surfaceRaised, edge: need ? Tok.amber : Tok.line, edgeWidth: need ? 2 : 1) {
            VStack(alignment: .leading, spacing: 12) {
                if let overline { Text(overline.uppercased()).tok("caption").fontWeight(.bold).foregroundStyle(Tok.petrol) }
                header {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: Tok.space1) { GroupDot(color: g.group.color); Text(groupLabel(g.group.name, g.group.level)).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader) }
                        Muted((g.startTime != nil ? "\(slotLabel(g)) · " : g.sessionId == nil && (m.loaded?.groups.contains { $0.group.id == g.group.id && $0.sessionId != nil } ?? false) ? "Ohne Trainingszeit · " : "") + "\(ms.count) Turner:innen")
                        if !gs.text.isEmpty {
                            Text(gs.text).tok("label").fontWeight(gs.tone == .changed || gs.tone == .none ? .regular : .bold)
                                .foregroundStyle(gs.tone == .done ? Tok.present : gs.tone == .need ? Tok.amber : gs.tone == .empty ? Tok.ink : Tok.inkMuted)
                        }
                        if !changed, let by = g.recordedBy, let at = g.recordedAt { Muted("Erfasst von \(by.name), \(nowTime(at))") }
                    }
                    if dts.isAccessibilitySize { Spacer(minLength: 0).frame(height: 0) } else { Spacer(minLength: 0) }
                    Button(all ? "Keine" : "Alle") { m.setAll(g, !all) }.buttonStyle(GButtonStyle()).frame(width: dts.isAccessibilitySize ? nil : 88)
                        .accessibilityLabel("\(all ? "Keine" : "Alle"), \(g.group.name)")
                }
                if presentUnreadable(g) { Muted(UNREADABLE) } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: column), spacing: Tok.space2)], spacing: Tok.space2) {
                        ForEach(g.members, id: \.id) { mem in NameToggle(name: mem.name, on: m.present.contains(presentKey(g, mem.id)), moved: mem.moved == true, absence: absenceWord(mem.absence)) { m.toggle(g, mem.id) } }
                    }
                    let line = absenceLine(g.members)
                    if !line.isEmpty { Muted(line) }
                }
                if gs.action {
                    FlowLayout(hSpacing: Tok.space4, vSpacing: 0) {
                        MarkButton(title: "Kein Training / niemand da", on: m.empties.contains(key), warn: gs.tone == .need) { m.markEmpty(key) }
                        MarkButton(title: "Nicht erfasst", on: m.skips.contains(key), warn: false) { m.markSkipped(key) }
                    }
                }
                if ro { Muted("Nur lesbar, hier lässt sich nichts ändern.") }
                Divider().overlay(Tok.line)
                HStack {
                    Text("Leitung").tok("caption").foregroundStyle(Tok.inkMuted)
                    Spacer()
                    if !status.isEmpty { Text(status).tok("label").foregroundStyle(status.contains("offen") ? Tok.amber : Tok.inkMuted) }
                }
                FlowLayout(hSpacing: Tok.space2, vSpacing: Tok.space2) {
                    ForEach(ids, id: \.self) { id in LeaderChip(name: names[id] ?? "", plan: plan.contains(id)) { m.setLeaders(g, ids.filter { $0 != id }) } }
                    ForEach(0..<g.openSlots, id: \.self) { _ in OpenChip() }
                    if g.leadersPrefilled && !ids.isEmpty && m.leaders[key] == nil { FlowButton(title: "Leitung bestätigen") { m.setLeaders(g, ids) } }
                    FlowButton(title: "+ Leitung") { m.adding = key }.accessibilityLabel("Leitung hinzufügen, \(g.group.name)")
                }
                if let end = g.endTime {
                    ForEach(Array(Set(g.leaders.filter { ids.contains($0.id) }.compactMap { untilWarning($0.until, end) })).sorted(), id: \.self) {
                        Text($0).tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber)
                    }
                }
            }
            .padding(Tok.space4)
            .disabled(ro).opacity(ro ? 0.6 : 1)
        }
        .accessibilityIdentifier("anwesend.group")
    }
}
