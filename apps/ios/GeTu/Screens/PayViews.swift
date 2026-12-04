import SwiftUI

typealias PayRates = Components.Schemas.PayRates
typealias PayOverview = Components.Schemas.PayOverview
typealias PayPerson = Components.Schemas.PayPerson
typealias MyEinsaetze = Components.Schemas.MyEinsaetze

/// The period of Entschädigung and Meine Einsätze: segment, season/year picker or two dates. `season` is the club's.
struct PeriodControl: View {
    let season: Season
    @Binding var period: PayPeriod
    @State private var pick = false

    var body: some View {
        let p = period, r = resolve(p, season)
        let options = p.kind == .season ? seasonOptions(season, today()) : yearOptions(today())
        VStack(alignment: .leading, spacing: Tok.space2) {
            Text("Zeitraum").tok("caption").foregroundStyle(Tok.inkMuted)
            Picker("Zeitraum", selection: Binding(get: { p.kind }, set: { period = withKind(p, $0, season, today()) })) {
                Text("Saison").tag(PeriodKind.season); Text("Jahr").tag(PeriodKind.year); Text("Eigener").tag(PeriodKind.custom)
            }
            .pickerStyle(.segmented)
            if p.kind != .custom {
                GCard { FormPick(label: p.kind == .season ? "Saison" : "Jahr", value: options.first { $0.0 == "\(p.year)" }?.1 ?? "\(p.year)") { pick = true }.padding(.horizontal, Tok.space4) }
                Muted(r.range)
            } else {
                GCard {
                    VStack(spacing: 0) {
                        FormDate(label: "Von", value: Binding(get: { p.from }, set: { period.from = $0 })).padding(.horizontal, Tok.space4)
                        Divider().overlay(Tok.line)
                        FormDate(label: "Bis", value: Binding(get: { p.to }, set: { period.to = $0 })).padding(.horizontal, Tok.space4)
                    }
                }
                if !validRange(p.from, p.to) { ErrorBox("Von darf nicht nach Bis liegen, und der Zeitraum umfasst höchstens \(MAX_DAYS) Tage.") }
            }
        }
        .sheet(isPresented: $pick) {
            PickerSheet(title: p.kind == .season ? "Saison" : "Jahr", options: options.map { Opt(id: $0.0, label: $0.1) }, selected: "\(p.year)", onPick: { period.year = Int($0)!; pick = false }, onClose: { pick = false })
        }
    }
}

/// The club's season start (one setting, shared by the J+S and Entschädigung screens). `elsewhere` names the other screen that shows it.
struct SeasonCard: View {
    let app: AppModel
    let elsewhere: String
    var onSaved: (Season) -> Void = { _ in }
    @State private var saved: Season?
    @State private var month: Int
    @State private var day: String
    @State private var pick = false

    init(app: AppModel, elsewhere: String, saved: Season? = nil, onSaved: @escaping (Season) -> Void = { _ in }) {
        self.app = app; self.elsewhere = elsewhere; self.onSaved = onSaved
        _saved = State(initialValue: saved); _month = State(initialValue: saved?.startMonth ?? 8); _day = State(initialValue: saved.map { "\($0.startDay)" } ?? "1")
    }

    var body: some View {
        Group {
            if let s = saved {
                GCard {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        Text("Saison").tok("heading").foregroundStyle(Tok.ink)
                        FormField(label: "Beginnt am, Tag", text: Binding(get: { day }, set: { day = String($0.filter(\.isNumber).prefix(2)) }), kind: .number)
                        FormPick(label: "Monat", value: MONTH_NAMES[month - 1]) { pick = true }
                        Muted(seasonLine(s, today()))
                        Muted("Gilt für den ganzen Verein: J+S-Kurse, Entschädigung und «Meine Einsätze». Ändern dürfen J+S-Coaches und Vereinsadmins; dieselbe Einstellung steht unter «\(elsewhere)».")
                        GButton("Speichern", primary: true) { save() }.disabled(Int(day) == nil)
                    }
                    .padding(Tok.space4)
                }
                .sheet(isPresented: $pick) {
                    PickerSheet(title: "Monat", options: MONTH_NAMES.enumerated().map { Opt(id: "\($0.offset + 1)", label: $0.element) }, selected: "\(month)", onPick: { month = Int($0)!; pick = false }, onClose: { pick = false })
                }
            }
        }
        .task {
            if saved == nil, let s = try? await Api.call({ try await Api.client.getSeason().ok.body.json }) { saved = s; month = s.startMonth; day = "\(s.startDay)" }
        }
    }

    private func save() {
        let (m, d) = (month, Int(day) ?? 0), cb = onSaved
        Task {
            await app.act(reload: {}) {
                let n = try await Api.call { try await Api.client.setSeason(body: .json(.init(startMonth: m, startDay: d))).ok.body.json }
                saved = n; day = "\(n.startDay)"; cb(n)
                return "Gespeichert."
            }
        }
    }
}

/// One Einsatz line of the boards: day, then «Tätigkeit · Gruppen · Zeit · Als».
struct EinsatzRow: View {
    let e: Einsatz
    var year = false
    var body: some View {
        HStack(spacing: Tok.space2) {
            VStack(alignment: .leading, spacing: 2) {
                Text(year ? einsatzDay(e.date) : formatDay(e.date)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                Muted("\(e.kind.rawValue) · \(groupNames(e)) · \(einsatzWhen(e)) · \(functionLabel(e.function))")
            }
            Spacer(minLength: 0)
            if e.drove { Pill(text: "Fahrt", fill: Tok.surface) }
        }
        .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2).accessibilityElement(children: .combine)
    }
}

/// Own Einsätze for a period: counts and days, never money (web `MeineEinsaetze`); the state lives here so snapshots can set it.
@Observable @MainActor
final class EinsaetzeModel {
    var season: Season?
    var period: PayPeriod?
    var data: MyEinsaetze?
    var error = false
    var all = false
    var help = false
    let live: Bool

    init(season: Season? = nil, period: PayPeriod? = nil, data: MyEinsaetze? = nil, error: Bool = false, all: Bool = false, help: Bool = false, live: Bool = true) {
        self.season = season; self.period = period; self.data = data; self.error = error; self.all = all; self.help = help; self.live = live
    }

    func loadSeason() async {
        guard live, season == nil else { return }
        season = (try? await Api.call { try await Api.client.getSeason().ok.body.json }) ?? DEFAULT_SEASON
    }

    func load() async {
        guard live, let s = season else { return }
        let r = resolve(period ?? initialPeriod(s, today()), s)
        data = nil; error = false
        if validRange(r.from, r.to) { do { data = try await Api.call { try await Api.client.getMyEinsaetze(query: .init(from: r.from, to: r.to)).ok.body.json } } catch { self.error = true } }
    }
}

/// «Statistik und Verlauf» of Meine Einsätze (shown with Anwesenheit).
struct MeineEinsaetzeSection: View {
    @State private var model: EinsaetzeModel
    init(model: EinsaetzeModel = EinsaetzeModel()) { _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        VStack(alignment: .leading, spacing: Tok.space4) {
            Text("Statistik und Verlauf").tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
            if let s = m.season {
                let p = m.period ?? initialPeriod(s, today())
                PeriodControl(season: s, period: Binding(get: { p }, set: { m.period = $0 }))
                if m.error { ErrorBox("Die Einsätze konnten nicht geladen werden.") }
                if let d = m.data {
                    HStack(spacing: Tok.space2) {
                        ForEach([(d.counts.leiter + d.counts.hilfsleiter, "Einsätze"), (d.counts.leiter, "als Leitung"), (d.counts.hilfsleiter, "als Hilfsleitung"), (d.counts.fahrten, "Fahrten")], id: \.1) { n, l in
                            GCard { VStack(alignment: .leading, spacing: 2) { Text("\(n)").tok("title").foregroundStyle(Tok.ink); Text(l).tok("caption").fontWeight(.regular).foregroundStyle(Tok.inkMuted).fixedSize(horizontal: false, vertical: true) }.padding(Tok.space2) }
                                .accessibilityElement(children: .combine)
                        }
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        GTextButton("Wie wird gezählt?") { m.help.toggle() }
                        if m.help { Muted("Tage, an denen du als Leitung erfasst bist, aus der Anwesenheit. Zwei Gruppen zur selben Zeit zählen einmal.") }
                    }
                    let shown = m.all ? d.rows : Array(d.rows.sorted { $0.date > $1.date }.prefix(12))
                    ForEach(byMonth(shown), id: \.0) { month, rows in
                        VStack(alignment: .leading, spacing: Tok.space2) {
                            Text(month).tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                            GCard { ForEach(Array(rows.enumerated()), id: \.offset) { i, e in if i > 0 { Divider().overlay(Tok.line) }; EinsatzRow(e: e) } }
                        }
                    }
                    if d.rows.isEmpty { Muted("In diesem Zeitraum bist du bei keiner Gruppe als Leitung erfasst.") }
                    if d.rows.count > 12 && !m.all { GButton("Ältere Einsätze zeigen") { m.all = true } }
                    Muted("Fehlt ein Tag? Er zählt erst, wenn du in der Anwesenheit bei einer Gruppe als Leitung erfasst bist. Ergänze dich dort beim richtigen Tag; hier erscheint er nach dem Speichern.")
                } else if !m.error { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity) }
            }
        }
        .task { await m.loadSeason() }
        .task(id: m.period) { await m.load() }
        .task(id: m.season) { await m.load() }
    }
}

/// Entschädigung; the state lives here so snapshots can set it.
@Observable @MainActor
final class PayModel {
    var season: Season?
    var rates: PayRates?
    var period: PayPeriod?
    var data: PayOverview?
    var person: PersonRef?
    var edit = false
    var error = ""
    let live: Bool

    init(season: Season? = nil, rates: PayRates? = nil, period: PayPeriod? = nil, data: PayOverview? = nil, person: PersonRef? = nil, edit: Bool = false, error: String = "", live: Bool = true) {
        self.season = season; self.rates = rates; self.period = period; self.data = data; self.person = person; self.edit = edit; self.error = error; self.live = live
    }

    var resolved: Resolved? { season.map { resolve(period ?? initialPeriod($0, today()), $0) } }

    func loadSeason() async {
        guard live, season == nil else { return }
        season = (try? await Api.call { try await Api.client.getSeason().ok.body.json }) ?? DEFAULT_SEASON
    }

    func loadRates() async {
        guard live else { return }
        do { rates = try await Api.call { try await Api.client.getPayRates().ok.body.json } } catch { self.error = errText(error) }
    }

    func load() async {
        guard live, let r = resolved else { return }
        data = nil
        if validRange(r.from, r.to) { do { data = try await Api.call { try await Api.client.getPay(query: .init(from: r.from, to: r.to)).ok.body.json }; error = "" } catch { self.error = errText(error) } }
    }

    func saveRates(_ r: PayRates) async throws { rates = try await Api.call { try await Api.client.setPayRates(body: .json(r)).ok.body.json } }
}

/// Mehr › Admin › Entschädigung: Ansätze, Saison, the table of a period with a person's Einsätze and the CSV (web `AdminPay`).
struct AdminPayView: View {
    let app: AppModel
    @State private var model: PayModel
    @State private var file: SharedFile?
    init(app: AppModel, model: PayModel = PayModel()) { self.app = app; _model = State(initialValue: model) }

    var body: some View {
        @Bindable var m = model
        ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                Muted("Nur für Admins. Leiterinnen und Leiter sehen unter «Meine Einsätze» ihre eigenen Tage und Fahrten, aber keine Beträge.")
                ErrorBox(m.error)
                if let x = m.rates {
                    GCard {
                        VStack(alignment: .leading, spacing: Tok.space2) {
                            HStack { Text("Ansätze").tok("heading").foregroundStyle(Tok.ink); Spacer(); Button("Ändern") { m.edit = true }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44) }
                            Text("Leitung: CHF \(chf(x.leiter)) pro Einsatz").tok("body").foregroundStyle(Tok.ink)
                            Text("Hilfsleitung: CHF \(chf(x.hilfsleiter)) pro Einsatz").tok("body").foregroundStyle(Tok.ink)
                            Text("Fahrt: CHF \(chf(x.fahrt)) pro Fahrt").tok("body").foregroundStyle(Tok.ink)
                        }
                        .padding(Tok.space4)
                    }
                }
                SeasonCard(app: app, elsewhere: "J+S", saved: m.season) { m.season = $0; m.period = nil; Task { await m.loadRates(); await m.load() } }
                if let s = m.season, let r = m.resolved {
                    let p = m.period ?? initialPeriod(s, today())
                    Text("Abrechnung").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    PeriodControl(season: s, period: Binding(get: { p }, set: { m.period = $0 }))
                    Muted("Stand: Anwesenheit bis \(einsatzDay(today())). Gezählt werden nur gespeicherte Tage.")
                    if let d = m.data {
                        GCard {
                            if d.rows.isEmpty { Muted("Keine Einsätze in diesem Zeitraum.").padding(Tok.space4) }
                            ForEach(d.rows, id: \.person.id) { x in
                                Button { m.person = x.person } label: {
                                    AdminRow(primary: x.person.name, secondary: "\(x.leiter) Leitung · \(x.hilfsleiter) Hilfsleitung · \(x.fahrten) \(x.fahrten == 1 ? "Fahrt" : "Fahrten")", lead: {}, trail: {
                                        Text(chf(x.total)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                                    })
                                    .padding(.horizontal, Tok.space4)
                                }
                                .buttonStyle(.plain)
                                Divider().overlay(Tok.line)
                            }
                            if !d.rows.isEmpty {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Total CHF \(chf(d.sum.total))").tok("body").fontWeight(.bold).foregroundStyle(Tok.ink)
                                    Muted("\(d.sum.leiter) Leitung · \(d.sum.hilfsleiter) Hilfsleitung · \(d.sum.fahrten) Fahrten · \(d.rows.count) \(d.rows.count == 1 ? "Person" : "Personen")")
                                }
                                .padding(Tok.space4)
                            }
                        }
                        GButton("CSV herunterladen") {
                            Task { await app.act(reload: {}) { file = try SharedFile("abrechnung-\(d.from)-\(d.to).csv", try await Api.sendRaw("GET", "pay.csv", query: ["from": d.from, "to": d.to]).0); return "" } }
                        }
                        Muted("Die CSV enthält diese Tabelle und pro Person die Einsätze mit Datum (Trennzeichen Semikolon, für Excel).")
                    } else if m.error.isEmpty && validRange(r.from, r.to) { ProgressView().tint(Tok.petrol).frame(maxWidth: .infinity) }
                }
            }
            .padding(Tok.space4).frame(maxWidth: 720).frame(maxWidth: .infinity)
        }
        .background(Tok.surface)
        .navigationTitle("Entschädigung").lightBar()
        .refreshable { await m.loadRates(); await m.load() }
        .task { await m.loadSeason(); await m.loadRates() }
        .task(id: m.period) { await m.load() }
        .task(id: m.season) { await m.load() }
        .sheet(item: $file) { ActivityView(items: [$0.url]) }
        .sheet(isPresented: $m.edit) { if let x = m.rates { RatesDialog(rates: x, onClose: { m.edit = false }, onSave: { n in
            m.edit = false
            Task { await app.act(reload: { await m.load() }) { try await m.saveRates(n); return "Gespeichert." } }
        }) } }
        .sheet(isPresented: Binding(get: { m.person != nil && m.resolved != nil }, set: { if !$0 { m.person = nil } })) {
            if let who = m.person, let r = m.resolved { PayPersonDialog(who: who, from: r.from, to: r.to, label: r.label, onClose: { m.person = nil }) }
        }
    }
}

struct RatesDialog: View {
    let onClose: () -> Void
    let onSave: (PayRates) -> Void
    @State private var l: String
    @State private var h: String
    @State private var f: String

    init(rates x: PayRates, onClose: @escaping () -> Void, onSave: @escaping (PayRates) -> Void) {
        self.onClose = onClose; self.onSave = onSave
        _l = State(initialValue: String(format: "%.2f", x.leiter)); _h = State(initialValue: String(format: "%.2f", x.hilfsleiter)); _f = State(initialValue: String(format: "%.2f", x.fahrt))
    }

    var body: some View {
        let ok = [l, h, f].allSatisfy { parseRate($0) != nil }
        FormSheet(title: "Ansätze", enabled: ok, onAction: { onSave(PayRates(leiter: parseRate(l)!, hilfsleiter: parseRate(h)!, fahrt: parseRate(f)!)) }, onClose: onClose) {
            SwiftUI.Section {
                rate("Leitung, pro Einsatz, CHF", $l); rate("Hilfsleitung, pro Einsatz, CHF", $h); rate("Fahrt, pro Fahrt, CHF", $f)
            } footer: { FormNote("Ein Einsatz ist eine Trainingszeit mit Leitung (zwei Gruppen zur selben Zeit zählen einmal); Wettkampf, Trainingstag und Lagertag einmal pro Tag. Die Funktion steht bei der Person.") }
        }
    }

    private func rate(_ label: String, _ v: Binding<String>) -> some View {
        LabeledContent(label) { TextField("", text: v).multilineTextAlignment(.trailing).keyboardType(.decimalPad).accessibilityLabel(label) }.tok("body").foregroundStyle(Tok.ink)
    }
}

/// One person's Einsätze of the period with the sum as a formula.
struct PayPersonDialog: View {
    let who: PersonRef
    let from: String
    let to: String
    let label: String
    let onClose: () -> Void
    @State var d: PayPerson?
    @State private var error = ""

    var body: some View {
        FormSheet(title: who.name, action: "Fertig", onAction: onClose, onClose: onClose) {
            SwiftUI.Section { Muted("Entschädigung · \(label)") }.listRowBackground(Color.clear)
            if !error.isEmpty { SwiftUI.Section { ErrorBox(error) }.listRowBackground(Color.clear) }
            if let p = d {
                SwiftUI.Section {
                    VStack(alignment: .leading, spacing: Tok.space1) {
                        Text(formula(p.counts.leiter, p.counts.hilfsleiter, p.counts.fahrten, p.rates.leiter, p.rates.hilfsleiter, p.rates.fahrt, p.total)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink)
                        Muted("\(p.rows.count) Einsätze")
                    }
                }
                SwiftUI.Section {
                    ForEach(Array(p.rows.reversed().enumerated()), id: \.offset) { _, e in EinsatzRow(e: e, year: true).listRowInsets(EdgeInsets()) }
                } footer: { FormNote("Korrekturen in der Anwesenheit beim Tag; die Abrechnung rechnet neu.") }
            }
        }
        .task { if d == nil { do { d = try await Api.call { try await Api.client.getPayPerson(path: .init(personId: who.id), query: .init(from: from, to: to)).ok.body.json } } catch { self.error = errText(error) } } }
    }
}
