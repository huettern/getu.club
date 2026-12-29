import SwiftUI

@MainActor private func sectionLabel(_ t: String) -> some View { Text(t).tok("caption").foregroundStyle(Tok.inkMuted).accessibilityAddTraits(.isHeader) }

/// «Ich gehe früher» / «Leitung nur bis»: the end time of a Leitung, picked on a wheel (the API takes HH:MM).
private struct UntilSheet: View {
    let initial: String
    let onSave: (String) -> Void
    let onClose: () -> Void
    @State private var date: Date
    private static let utc: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }()

    init(initial: String, onSave: @escaping (String) -> Void, onClose: @escaping () -> Void) {
        let p = initial.split(separator: ":").map { Int($0)! }
        _date = State(initialValue: Self.utc.date(from: DateComponents(year: 2000, month: 1, day: 1, hour: p[0], minute: p[1]))!)
        self.initial = initial; self.onSave = onSave; self.onClose = onClose
    }

    var body: some View {
        NavigationStack {
            DatePicker("Uhrzeit", selection: $date, displayedComponents: .hourAndMinute).datePickerStyle(.wheel).labelsHidden()
                .environment(\.timeZone, Self.utc.timeZone).environment(\.locale, Locale(identifier: "de_CH"))
                .navigationTitle("Leitung nur bis").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Abbrechen", action: onClose).foregroundStyle(Tok.petrol) }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Speichern") { let c = Self.utc.dateComponents([.hour, .minute], from: date); onSave(String(format: "%02d:%02d", c.hour!, c.minute!)) }.fontWeight(.semibold).foregroundStyle(Tok.petrol)
                    }
                }
        }
        .presentationDetents([.height(320)])
    }
}

/// Who may edit and cancel trainings in the plan.
func managesPlan(_ me: Components.Schemas.Me) -> Bool { me.roles.contains { $0 == V.head_coach || $0 == V.club_admin } }

/// The sheet of a group session: Geräte, Leitung with claim / release / «früher gehen», absence, head-coach actions.
struct GroupSheetView: View {
    let app: AppModel
    let model: PlanModel
    @State private var confirmAbsent = false
    @State private var untilFor: CoachSlot?

    var body: some View {
        @Bindable var m = model
        if let me = app.me, let d = m.all?.first(where: { $0.date == m.selDate }),
           let s = d.sessions.first(where: { $0.groups.contains { $0.id == m.selGs } }), let g = s.groups.first(where: { $0.id == m.selGs }) {
            content(me, d, s, g)
                .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Tok.surfaceRaised)
                .alert("Ich bin an diesem Tag abwesend", isPresented: $confirmAbsent) {
                    Button("Abwesend setzen") { absent(s) }
                    Button("Abbrechen", role: .cancel) {}
                } message: { Text("Alle deine Trainings an diesem Tag werden freigegeben.") }
                .sheet(item: $untilFor) { x in
                    UntilSheet(initial: untilInitial(x.until, s.endTime), onSave: { v in untilFor = nil; setUntil(x, v, s) }, onClose: { untilFor = nil })
                }
                .sheet(isPresented: Binding(get: { m.editing && managesPlan(me) }, set: { m.editing = $0 })) { EditSheetView(app: app, model: model, sessionId: s.id, groupId: g.id) }
        }
    }

    private func run(undo: (() async throws -> Void)? = nil, _ block: @escaping () async throws -> String) {
        let m = model
        Task { await app.act(reload: { await m.reload() }, undo: undo, block) }
    }

    private func content(_ me: Components.Schemas.Me, _ d: Day, _ s: Session, _ g: GroupSession) -> some View {
        let date = s.date, cancelled = s.status == V.cancelled || g.status == V.cancelled
        let ended = hasEnded(date, s.endTime) // no actions once it has taken place
        let take = canTake(d, s, g, me.id) && !ended
        let holdsToday = d.sessions.contains { $0.groups.contains { $0.holds(me.id) } }
        return ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Tok.space2) { ColorSquare(); Text(s.training.name).tok("label").foregroundStyle(Tok.ink) }
                    Text("\(g.group.name) · \(g.group.level)").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    Muted("\(formatDay(date)) · \(s.startTime)–\(s.endTime) · \(s.facility.name)")
                    if cancelled { Text("Fällt aus").tok("label").fontWeight(.semibold).foregroundStyle(Tok.absent) }
                }
                if !g.resources.isEmpty {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        sectionLabel("GERÄTE")
                        HStack(spacing: Tok.space2) {
                            ForEach(g.resources, id: \.self) { c in
                                VStack(spacing: 0) {
                                    Apparatus(code: c, style: "body", color: Tok.ink, textColor: Tok.ink).fontWeight(.bold)
                                    Muted(resourceName(c) ?? "")
                                }
                                .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2)
                                .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.line, lineWidth: 1))
                            }
                        }
                    }
                }
                VStack(alignment: .leading, spacing: Tok.space1) {
                    sectionLabel("LEITUNG")
                    ForEach(g.slots, id: \.id) { x in slotRow(x, me, d, s, g, cancelled: cancelled, ended: ended, take: take) }
                }
                if holdsToday && !ended { GTextButton("Ich bin an diesem Tag abwesend") { confirmAbsent = true } }
                if managesPlan(me) && !ended {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        sectionLabel("NUR FÜR HAUPTLEITUNG")
                        GButton("Termin bearbeiten") { model.editing = true }
                    }
                }
            }
            .padding(.horizontal, Tok.space4).padding(.top, Tok.space6).padding(.bottom, Tok.space6)
            .frame(maxWidth: 720, alignment: .leading).frame(maxWidth: .infinity)
        }
    }

    private func slotRow(_ x: CoachSlot, _ me: Components.Schemas.Me, _ d: Day, _ s: Session, _ g: GroupSession, cancelled: Bool, ended: Bool, take: Bool) -> some View {
        let own = x.person?.id == me.id, ok = canRelease(s.date, s.startTime)
        return HStack(spacing: Tok.space2) {
            VStack(alignment: .leading, spacing: 2) {
                if let p = x.person { Text(p.name + (own ? " (Du)" : "")).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink) }
                else { Text("Offen").tok("body").fontWeight(.semibold).foregroundStyle(Tok.amber) }
                if x.person != nil && x.origin == V.regular { Muted("Stammleitung") }
                if let w = untilWarning(x.until, s.endTime) { Text(w).tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber) }
                if x.person != nil && !cancelled && !ended && canSetUntil(own, me.roles) { untilButtons(x, g, s, own: own) }
                if own && !cancelled && !ended { Muted(ok ? "Abgeben möglich bis \(releaseDeadline(s.date, s.startTime))" : "Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung.") }
            }
            Spacer(minLength: 0)
            if own && !cancelled && !ended && ok {
                let label = untilWarning(x.until, s.endTime) != nil ? "Ersatz suchen" : "Abgeben"
                GTextButton(label) { model.close(); run { _ = try await Api.call { try await Api.client.releaseSlot(path: .init(id: x.id)).ok }; return "Abgegeben." } }
                    .fixedSize().accessibilityLabel("\(label), \(g.group.name), \(formatDay(s.date))")
            }
            if x.person == nil && take {
                GTextButton("Übernehmen") { model.close(); claim(x, g, s.date) }.fixedSize().accessibilityLabel("Übernehmen, \(g.group.name), \(formatDay(s.date))")
            }
        }
        .frame(minHeight: 56)
    }

    /// «Ich gehe früher: bis …» (holder) / «Leitung nur bis …» (head coach) opens the time picker; «Zurücksetzen» clears it.
    private func untilButtons(_ x: CoachSlot, _ g: GroupSession, _ s: Session, own: Bool) -> some View {
        HStack {
            // own early-leave is a button, the others' «Leitung von X nur bis …» stays a link
            Group {
                if x.until == nil && own { GButton("Früher gehen…") { untilFor = x } }
                else { GTextButton(x.until != nil ? "Gehen früher: bis \(x.until!) ändern" : "Leitung von \(x.person?.name ?? "") nur bis …") { untilFor = x } }
            }
            .accessibilityLabel("Gehen früher, \(g.group.name), \(x.person?.name ?? "")")
            if x.until != nil { GTextButton("Zurücksetzen") { setUntil(x, nil, s) } }
        }
    }

    private func setUntil(_ x: CoachSlot, _ v: String?, _ s: Session) {
        model.close()
        let (start, end, id) = (s.startTime, s.endTime, x.id)
        run {
            if let v, let err = untilError(v, start, end) { return err }
            _ = try await Api.call { try await Api.client.setSlotUntil(path: .init(id: id), body: .json(.init(until: v))).ok }
            return "Gespeichert."
        }
    }

    private func claim(_ slot: CoachSlot, _ g: GroupSession, _ date: String) {
        let id = slot.id, name = g.group.name
        run(undo: { _ = try await Api.call { try await Api.client.releaseSlot(path: .init(id: id)).ok } }) {
            _ = try await Api.call { try await Api.client.claimSlot(path: .init(id: id)).ok }
            return "\(name) am \(formatDay(date)) übernommen"
        }
    }

    private func absent(_ s: Session) {
        model.close()
        let date = s.date
        run {
            let n = try await Api.call { try await Api.client.setMyAbsence(path: .init(date: date), body: .json(.init(kind: V.A))).ok.body.json.value2.releasedSlots }
            return "Abwesend gesetzt. \(n) Trainings freigegeben."
        }
    }
}

extension CoachSlot: Identifiable {}

/// Head coach: who coaches, open slots, cancel, devices; each change is saved at once.
struct EditSheetView: View {
    let app: AppModel
    let model: PlanModel
    let sessionId: String
    let groupId: String
    @State private var error = ""
    @State private var pickSlot: CoachSlot?
    @State private var confirmCancel = false
    @State private var busy = false

    var body: some View {
        if let d = model.all?.first(where: { $0.date == model.selDate }), let s = d.sessions.first(where: { $0.id == sessionId }), let g = s.groups.first(where: { $0.id == groupId }) {
            let coaches = (model.people ?? []).filter { $0.roles.contains("coach") }
            let cancelled = g.status == V.cancelled
            NavigationStack {
                Form {
                    // The toast of the screen would sit behind this sheet, so the API's error (e.g. already_coaching) is shown here.
                    if !error.isEmpty { Section { ErrorBox(error).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) } }
                    Section {
                        ForEach(Array(g.slots.enumerated()), id: \.element.id) { i, x in
                            HStack {
                                Button { pickSlot = x } label: {
                                    HStack {
                                        VStack(alignment: .leading, spacing: 0) {
                                            Text("Leitung \(i + 1)").tok("caption").foregroundStyle(Tok.inkMuted)
                                            Text(x.person?.name ?? "Offen").tok("body").foregroundStyle(Tok.ink)
                                        }
                                        Spacer()
                                        Image(systemName: "chevron.up.chevron.down").font(.footnote).foregroundStyle(Tok.inkMuted)
                                    }
                                    .frame(minHeight: 44).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                if x.person == nil {
                                    Button("Entfernen", role: .destructive) { save { _ = try await Api.client.deleteSlot(path: .init(id: x.id)).noContent } }
                                        .buttonStyle(.borderless).tok("label").fontWeight(.semibold).foregroundStyle(Tok.absent).accessibilityLabel("Leitung \(i + 1) entfernen")
                                }
                            }
                        }
                    } header: { Text("Leitung") }
                    Section {
                        Button("Offene Stelle hinzufügen") { busy = true; save { try await Unsent.once("slot \(g.id)", 1) { made in _ = try await Api.client.addSlot(path: .init(id: g.id), body: .json(.init(id: made[0]))).created } } }.disabled(busy)
                        Button(cancelled ? "Findet statt" : "Fällt aus") {
                            if cancelled { save { _ = try await Api.client.patchGroupSession(path: .init(id: g.id), body: .json(.init(status: "planned"))).ok } } else { confirmCancel = true }
                        }
                    }
                    .foregroundStyle(Tok.petrol)
                    Section {
                        ForEach(RESOURCE_TYPES, id: \.code) { dc in
                            let on = g.resources.contains(dc.code), enabled = on || g.resources.count < 3
                            Toggle(dc.name, isOn: Binding(get: { on }, set: { _ in
                                let next = on ? g.resources.filter { $0 != dc.code } : g.resources + [dc.code]
                                save { _ = try await Api.client.patchGroupSession(path: .init(id: g.id), body: .json(.init(resources: next))).ok }
                            }))
                            .tint(Tok.petrol).disabled(!enabled).tok("body").foregroundStyle(enabled ? Tok.ink : Tok.inkMuted)
                        }
                    } header: { Text("Disziplinen (höchstens 3)") }
                }
                .scrollContentBackground(.hidden).background(Tok.surface)
                .navigationTitle("Termin bearbeiten").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { model.editing = false }.fontWeight(.semibold).foregroundStyle(Tok.petrol) } }
                .task { await model.loadPeople() }
                .alert("Fällt aus?", isPresented: $confirmCancel) {
                    Button("Fällt aus", role: .destructive) { save { _ = try await Api.client.patchGroupSession(path: .init(id: g.id), body: .json(.init(status: "cancelled"))).ok } }
                    Button("Abbrechen", role: .cancel) {}
                } message: { Text("\(g.group.name) am \(formatDay(s.date)) fällt dann aus.") }
                .sheet(item: $pickSlot) { x in
                    let n = g.slots.firstIndex { $0.id == x.id }.map { $0 + 1 } ?? 1
                    PickerSheet(title: "Leitung \(n)", options: [Opt(id: "", label: "Offen")] + coaches.map { Opt(id: $0.id, label: $0.name) }, selected: x.person?.id ?? "", search: true, onPick: { v in
                        pickSlot = nil
                        if v != (x.person?.id ?? "") { save { _ = try await Api.call { try await Api.client.assignSlot(path: .init(id: x.id), body: .json(.init(personId: v.isEmpty ? nil : v))).ok } } }
                    }, onClose: { pickSlot = nil })
                }
            }
            .presentationDetents([.large]).presentationDragIndicator(.visible)
        }
    }

    private func save(_ block: @escaping () async throws -> Void) {
        let m = model
        Task {
            do { try await Api.call(block); error = "" } catch { self.error = errText(error) }
            await m.reload()
            busy = false
        }
    }
}
