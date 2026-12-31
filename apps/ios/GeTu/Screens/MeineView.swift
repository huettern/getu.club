import SwiftUI

typealias HeadCoach = Operations.listHeadCoaches.Output.Ok.Body.jsonPayloadPayload

/// The page of apps/web/src/MeineEinsaetze.tsx: the next 60 days of plan (two queries, the API allows 62 days) and the absences of its first 8 training days.
@Observable @MainActor
final class MeineModel {
    var days: [Day]?
    var absences: [Components.Schemas.Absence] = []
    var heads: [HeadCoach] = []
    var error = false
    /// How many training days «Meine Verfügbarkeit» lists; «Weitere Tage laden» raises it.
    var count = 8
    var rangeFrom = today()
    var rangeTo = today()

    init(days: [Day]? = nil, absences: [Components.Schemas.Absence] = [], heads: [HeadCoach] = [], error: Bool = false) {
        self.days = days; self.absences = absences; self.heads = heads; self.error = error
    }

    func more() async { count += 8; await reload() }

    func reload() async {
        let from = today(), count = count
        do {
            let o = await owners()
            let days = try await planDays(from, addDays(from, 30), o) + (try await planDays(addDays(from, 31), addDays(from, 61), o))
            // the contact list is a nicety: the page works without it
            var heads = (try? await Api.call { try await Api.client.listHeadCoaches().ok.body.json }) ?? []
            if !o.people.isEmpty { heads = heads.map { var h = $0; h.name = o.people[h.id] ?? h.name; return h }.sorted { byName($0.name, $1.name) } }
            var absences: [Components.Schemas.Absence] = []
            if let last = trainingDates(days, count).last {
                absences = try await Api.call { try await Api.client.listMyAbsences(query: .init(from: from, to: last, includePresent: true)).ok.body.json }
            }
            if Task.isCancelled { return }
            self.days = days; self.heads = heads; self.absences = absences; error = false
        } catch {
            if !Task.isCancelled { self.error = true }
        }
    }
}

struct DateField: View {
    let title: String
    @Binding var date: String
    var min: String? = nil
    var body: some View {
        DatePicker(title, selection: Binding(get: { dateOf(date) }, set: { date = isoOf($0) }), in: (min.map(dateOf) ?? .distantPast)..., displayedComponents: .date)
            .environment(\.timeZone, TimeZone(identifier: "UTC")!).environment(\.locale, Locale(identifier: "de_CH")).tok("body").foregroundStyle(Tok.ink)
    }
}

/// Meine Einsätze: own trainings with «Abgeben», own availability per training day, absence for a range.
/// Pushed from Mehr and from the Leiterplanung; its own NavigationStack is the caller's.
struct MeineView: View {
    let app: AppModel
    @State private var model: MeineModel
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var dts
    /// The day «Abwesend» was tapped on and the groups led there, while the question about releasing them is open.
    @State private var absentOn: (date: String, groups: [String])?
    init(app: AppModel, model: MeineModel = MeineModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        if let me = app.me {
            let m = model
            let days = m.days ?? []
            let dates = trainingDates(days, m.count)
            let mine = days.flatMap { d in
                d.sessions.filter { $0.status == V.planned }.flatMap { t in
                    t.groups.filter { $0.status == V.planned }.flatMap { g in g.slots.filter { $0.person?.id == me.id && !hasEnded(t.date, t.endTime) }.map { (slot: $0, t: t, g: g) } }
                }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: Tok.space4) {
                    Text("Meine nächsten Trainings").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    if m.error { ErrorBox("Deine Trainings konnten nicht geladen werden.") }
                    if m.days == nil && !m.error { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity) }
                    if m.days != nil && mine.isEmpty { Muted("Du hast in den nächsten 60 Tagen keine Trainings.") }
                    ForEach(groupByDate(mine) { $0.t.date }, id: \.0) { date, items in
                        VStack(alignment: .leading, spacing: Tok.space2) {
                            Text(formatHeading(date)).tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                            GCard {
                                ForEach(Array(items.enumerated()), id: \.offset) { i, x in
                                    if i > 0 { Divider().overlay(Tok.line) }
                                    einsatz(x.slot, x.t, x.g, date)
                                }
                            }
                        }
                    }
                    Text("Meine Verfügbarkeit").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    if m.days != nil && dates.isEmpty { Muted("Keine Trainingstage in den nächsten 60 Tagen.") }
                    ForEach(dates, id: \.self) { availability($0, me.id) }
                    if m.days != nil && dates.count < trainingDates(days, .max).count { GTextButton("Weitere Tage laden") { Task { await m.more() } } }
                    rangeCard
                }
                .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
            }
            .background(Tok.surface)
            .refreshable { await app.retryFailedKeys(); await m.reload() }
            .onChange(of: app.day) { _, d in
                if m.rangeFrom < d { m.rangeFrom = d; m.rangeTo = max(m.rangeTo, d) }
                Task { await m.reload() }
            }
            .alert("Ich bin an diesem Tag abwesend", isPresented: Binding(get: { absentOn != nil }, set: { if !$0 { absentOn = nil } }), presenting: absentOn) { x in
                Button("Abwesend setzen") { set(x.date, V.A, led: x.groups) }
                Button("Abbrechen", role: .cancel) {}
            } message: { x in Text(releaseQuestion(x.groups)) }
            .navigationTitle("Meine Einsätze").lightBar()
            .task { if m.days == nil && !m.error { await m.reload() } }
        }
    }

    private func einsatz(_ s: CoachSlot, _ t: Session, _ g: GroupSession, _ date: String) -> some View {
        let m = model, ok = canRelease(date, t.startTime), warn = untilWarning(s.until, t.endTime)
        let label = warn != nil ? "Ersatz suchen" : "Abgeben"
        let extra = ok ? "Abgeben möglich bis \(releaseDeadline(date, t.startTime))" : "Abgeben nicht mehr möglich. Melde dich bei der Hauptleitung" + (m.heads.isEmpty ? "." : ":")
        return SlotItem(t: t.training, start: t.startTime, end: t.endTime, g: g, extra: extra) {
            if ok, let d = deadlineToday(date, t.startTime, today()) { Pill(text: d, fill: Tok.surfaceRaised, ink: Tok.amber) }
            if let warn { Text(warn).tok("label").fontWeight(.semibold).foregroundStyle(Tok.amber) }
            if !ok {
                ForEach(m.heads, id: \.id) { h in
                    if let e = h.email, let url = URL(string: "mailto:\(e)") { Button(h.name) { openURL(url) }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44, alignment: .leading).accessibilityLabel("E-Mail an \(h.name)") } else { Muted(h.name) }
                }
            }
        } action: {
            if ok {
                GTextButton(label) { release(s.id) }.fixedSize().accessibilityLabel("\(label), \(g.group.name), \(formatDay(date))")
            }
        }
    }

    private func availability(_ date: String, _ meId: String) -> some View {
        let kind = model.absences.first { $0.date == date }?.kind
        let day = model.days?.first { $0.date == date }
        let led = ledGroups(day, meId), leads = !led.isEmpty
        return GCard {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text(formatDay(date)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                ForEach(day?.calendar ?? [], id: \.id) { Muted(calendarText($0)) }
                // Side by side the words break at accessibility sizes.
                let segments = dts.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 1)) : AnyLayout(HStackLayout(spacing: 0))
                segments {
                    ForEach([(V.P, "Da"), (V.E, "Eventuell"), (V.A, "Abwesend")], id: \.1) { k, label in
                        // A tap gesture on every segment: tapping the selected one clears it, which the system segmented picker cannot do.
                        Text(label).tok("label").foregroundStyle(Tok.ink).frame(maxWidth: .infinity, minHeight: 44)
                            .background(kind == k ? Tok.petrolSoft : Tok.surfaceRaised).contentShape(Rectangle())
                            .onTapGesture { let next = nextAnswer(kind, k); if next == V.A && leads { absentOn = (date, led) } else { set(date, next) } }
                            .accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityAddTraits(kind == k ? [.isButton, .isSelected] : .isButton)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: Tok.radiusMd)).overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1))
                if leads { Pill(text: "eingeteilt", fill: Tok.surfaceRaised, ink: Tok.petrol) }
                if kind == nil && !leads { Muted("keine Angabe") }
            }
            .padding(Tok.space4)
        }
        .accessibilityElement(children: .contain).accessibilityLabel("Verfügbarkeit \(formatDay(date))")
    }

    private var rangeCard: some View {
        @Bindable var m = model
        return GCard {
            VStack(alignment: .leading, spacing: Tok.space2) {
                Text("Zeitraum abwesend (von–bis)").tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                DateField(title: "Von", date: Binding(get: { m.rangeFrom }, set: { m.rangeFrom = $0; if m.rangeTo < $0 { m.rangeTo = $0 } }))
                DateField(title: "Bis", date: $m.rangeTo)
                GButton("Zeitraum abwesend setzen") { setRange() }
                Muted("Deine Trainings in diesem Zeitraum werden freigegeben.")
            }
            .padding(Tok.space4)
        }
    }

    private func run(_ block: @escaping () async throws -> String) {
        let m = model
        Task { await app.act(reload: { await m.reload() }, block) }
    }

    private func release(_ id: String) { run { _ = try await Api.call { try await Api.client.releaseSlot(path: .init(id: id)).ok }; return "Abgegeben." } }

    private func setRange() {
        let (from, to) = (model.rangeFrom, model.rangeTo)
        run {
            if let e = rangeError(from, to) { return e }
            let r = try await Api.call { try await Api.client.setMyAbsences(body: .json(.init(from: from, to: to, kind: V.A))).ok.body.json }
            return rangeMessage(r.days, r.releasedSlots)
        }
    }

    private func set(_ date: String, _ k: AbsenceKind?, led: [String] = []) {
        run {
            guard let k else { _ = try await Api.call { try await Api.client.clearMyAbsence(path: .init(date: date)).noContent }; return "Gespeichert." }
            let n = try await Api.call { try await Api.client.setMyAbsence(path: .init(date: date), body: .json(.init(kind: k))).ok.body.json.value2.releasedSlots }
            if n > 0 && !led.isEmpty { return reopenedText(led) }
            return k == V.A ? "Abwesend gesetzt. \(n) Trainings freigegeben." : "Gespeichert."
        }
    }
}
