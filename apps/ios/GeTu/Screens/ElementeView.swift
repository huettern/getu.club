import SwiftUI

private let SW = ["SW4", "SW5", "SW6", "SW7", NO_SW]
private func swLabel(_ v: String) -> String { v == NO_SW ? "Ohne SW (K, B)" : v }

enum ElSheet: String, Identifiable { case geraet, abk, sw, gruppe, stufe; var id: String { rawValue } }

/// The catalogue: the whole list is loaded once, searched and filtered here (`searchElements` in apps/web/src/elementSearch.ts). The state lives here so snapshots can set it.
@Observable @MainActor
final class ElementeModel {
    static let page = 60
    var index: [Indexed]?
    var levels: [String] = []
    var abbr: [Abbreviation] = []
    var error = false
    var q = ""
    var app = ""
    var sw: [String] = []
    var group = ""
    var level = ""
    var limit = page
    var selecting = false
    var selected: [Int] = []
    var onlySel = false
    var sheet: ElSheet?
    var adding: [Int]?
    /// The element shown (pushed on a phone, the detail column on an iPad).
    var openId: Int?
    /// 0 = Katalog, 1 = Übungen und Listen.
    var tab = 0
    @ObservationIgnored private var memo: (key: String, r: ElementResult)?

    init(elements: [CatElement]? = nil, abbr: [Abbreviation] = [], error: Bool = false) {
        index = elements.map(buildIndex); levels = Self.levels(of: elements ?? []); self.abbr = abbr; self.error = error
    }

    private static func levels(of els: [CatElement]) -> [String] { Set(els.flatMap(\.levels)).sorted { naturalCompare($0, $1) < 0 } }

    func load() async {
        error = false
        do {
            let els = try await Api.call { try await Api.client.listElements().ok.body.json }
            abbr = try await Api.call { try await Api.client.listElementAbbreviations().ok.body.json }
            index = buildIndex(els); levels = Self.levels(of: els)
        } catch { self.error = true }
    }

    var filters: Filters { Filters(app: app, sw: sw.filter(SW.contains), group: app.isEmpty ? "" : group, level: level) }
    var filtered: Bool { !q.trimmingCharacters(in: .whitespaces).isEmpty || !app.isEmpty || !sw.isEmpty || !group.isEmpty || !level.isEmpty }
    /// Changes whenever the shown list changes, so the page size starts over.
    var key: String { "\(q)|\(filters)" }

    func result() -> ElementResult? {
        guard let index else { return nil }
        let k = "\(key)|\(index.count)|\(abbr.count)"
        if let memo, memo.key == k { return memo.r }
        let r = searchElements(index, q, abbr, filters)
        memo = (k, r)
        return r
    }

    var groups: [String] {
        var seen = Set<String>()
        return (index ?? []).map(\.e).filter { appCode($0) == app }.flatMap(\.groups).filter { seen.insert($0).inserted }
    }

    func reset() { q = ""; app = ""; sw = []; group = ""; level = "" }
    func toggle(_ id: Int) { if let i = selected.firstIndex(of: id) { selected.remove(at: i) } else { selected.append(id) } }
    func setSelecting(_ on: Bool) { selecting = on; selected = []; onlySel = false }
}

/// A small label in a hairline box: the apparatus and difficulty ones are bold (`strong`).
struct ElChip: View {
    let text: String
    var strong = false
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Tok.radiusSm)
        Text(text).tok("caption").fontWeight(strong ? .bold : .medium).foregroundStyle(Tok.ink)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(strong ? Tok.petrolSoft : Tok.surfaceRaised, in: shape).overlay(shape.stroke(strong ? Tok.petrolSoft : Tok.line, lineWidth: 1))
    }
}

/// Gerät (apparatus), difficulty and the first two levels (`more` = all of them).
struct ElChips: View {
    let e: CatElement
    var more = false
    var body: some View {
        FlowLayout(hSpacing: 4, vSpacing: 4) {
            if let a = e.apparatus, !a.isEmpty {
                Apparatus(code: a, style: "caption", color: Tok.ink).fontWeight(.bold)
                    .padding(.horizontal, 6).padding(.vertical, 1).background(Tok.petrolSoft, in: RoundedRectangle(cornerRadius: Tok.radiusSm))
            } else { ElChip(text: "–", strong: true) }
            if isHeld(e.title) { ElChip(text: "Halteelement") }
            if let d = e.difficulty { ElChip(text: d, strong: true) }
            ForEach(more ? e.levels : Array(e.levels.prefix(2)), id: \.self) { ElChip(text: $0) }
            if !more && e.levels.count > 2 { ElChip(text: "+\(e.levels.count - 2)") }
        }
    }
}

/// «Mehr › Elemente»: the catalogue or the Übungen und Listen; on an iPad the list and the page side by side, on a phone the page is pushed.
struct ElementeView: View {
    let app: AppModel
    @State private var model: ElementeModel
    @State private var lists: UebungenModel
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dismiss) private var dismiss
    init(app: AppModel, model: ElementeModel = ElementeModel(), lists: UebungenModel = UebungenModel()) { self.app = app; _model = State(initialValue: model); _lists = State(initialValue: lists) }

    var body: some View {
        @Bindable var m = model
        @Bindable var l = lists
        let reload: () -> Void = { Task { await lists.load() } }
        if sizeClass == .regular {
            NavigationSplitView {
                Group {
                    if m.tab == 1 && app.on(V.lists) { UebungenList(app: app, m: l, tab: $m.tab) } else { ElementeCatalogue(app: app, m: m) }
                }
                .navigationSplitViewColumnWidth(min: 320, ideal: 380)
                .toolbar { ToolbarItem(placement: .topBarLeading) { Button { dismiss() } label: { Label("Mehr", systemImage: "chevron.backward") }.foregroundStyle(Tok.petrol) } }
            } detail: {
                if m.tab == 1 && app.on(V.lists) {
                    if let id = l.openId { UebungView(app: app, id: id, onChange: { reload() }, onDeleted: { l.openId = nil }).id(id) }
                    else { Muted("Wähle eine Übung oder Liste.").frame(maxWidth: .infinity, maxHeight: .infinity).background(Tok.surface) }
                } else if let id = m.openId { ElementView(app: app, id: id).id(id) }
                else { Muted("Wähle ein Element.").frame(maxWidth: .infinity, maxHeight: .infinity).background(Tok.surface) }
            }
            .toolbar(.hidden, for: .navigationBar) // the pushed «Mehr» bar would double the split view's own
        } else {
            Group {
                if m.tab == 1 && app.on(V.lists) { UebungenList(app: app, m: l, tab: $m.tab) } else { ElementeCatalogue(app: app, m: m) }
            }
            .navigationDestination(item: $m.openId) { id in ElementView(app: app, id: id) }
            .navigationDestination(item: $l.openId) { id in UebungView(app: app, id: id, onChange: { reload() }, onDeleted: { l.openId = nil }) }
        }
    }
}

struct ElementeCatalogue: View {
    let app: AppModel
    @Bindable var m: ElementeModel
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var type

    /// Side by side normally, stacked at the accessibility text sizes.
    private var flow: AnyLayout { type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: Tok.space2)) }

    var body: some View {
        let lists = app.on(V.lists)
        let r = m.result()
        VStack(spacing: 0) {
            if lists { ElementeTabs(tab: $m.tab) }
            // What the abbreviations in the query were read as; the full list is behind the «?».
            flow {
                Text(expText(r?.exps ?? [])).tok("caption").foregroundStyle(Tok.inkMuted).frame(maxWidth: .infinity, alignment: .leading)
                Button("? Abkürzungen") { m.sheet = .abk }.tok("label").fontWeight(.semibold).foregroundStyle(Tok.petrol).frame(minHeight: 44)
            }
            .padding(.horizontal, Tok.space4)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Tok.space2) {
                    GChip(label: "Gerät" + (m.app.isEmpty ? "" : ": \(code(m.app))"), selected: !m.app.isEmpty, dropdown: true) { m.sheet = .geraet }
                    GChip(label: "Schwierigkeit" + (m.sw.isEmpty ? "" : ": \(m.sw.count)"), selected: !m.sw.isEmpty, dropdown: true) { m.sheet = .sw }
                    GChip(label: "Gruppe" + (!m.group.isEmpty && !m.app.isEmpty ? ": \(m.group)" : ""), selected: !m.group.isEmpty && !m.app.isEmpty, dropdown: true) { m.sheet = .gruppe }
                    GChip(label: "Stufe" + (m.level.isEmpty ? "" : ": \(m.level)"), selected: !m.level.isEmpty, dropdown: true) { m.sheet = .stufe }
                }
                .padding(.horizontal, Tok.space4).padding(.vertical, Tok.space2)
            }
            Divider().overlay(Tok.line)
            if m.error {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    ErrorBox("Die Elemente konnten nicht geladen werden.")
                    GButton("Nochmals versuchen") { Task { await m.load() } }
                }
                .padding(Tok.space4).frame(maxHeight: .infinity, alignment: .top)
            } else if let r {
                list(r, lists)
            } else {
                Muted("Lädt …").padding(Tok.space4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
        .background(Tok.surface)
        .navigationTitle("Elemente").lightBar()
        .searchable(text: $m.q, placement: .navigationBarDrawer(displayMode: .always), prompt: "z. B. «rolle rw», «salto vw geh», «#222»")
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .safeAreaInset(edge: .bottom, spacing: 0) { if m.selecting && !m.selected.isEmpty { selectionBar } }
        .onChange(of: m.key) { _, _ in m.limit = ElementeModel.page }
        .task { if m.index == nil { await m.load() } }
        .sheet(item: $m.sheet) { sheet($0, r) }
        .sheet(isPresented: Binding(get: { m.adding != nil }, set: { if !$0 { m.adding = nil } })) {
            AddToSheet(ids: m.adding ?? [], onClose: { m.adding = nil }) { msg in m.adding = nil; m.setSelecting(false); app.show(msg) }
        }
    }

    private func expText(_ exps: [Exp]) -> AttributedString {
        if exps.isEmpty { return AttributedString("Abkürzungen: rw, vw, geh …") }
        var out = AttributedString("Gesucht nach: ")
        for (i, x) in exps.enumerated() {
            if i > 0 { out += AttributedString("  ") }
            var from = AttributedString(x.from); from.foregroundColor = Tok.inkMuted
            var to = AttributedString(x.to); to.inlinePresentationIntent = .stronglyEmphasized
            out += from + AttributedString(" → ") + to
        }
        return out
    }

    @ViewBuilder private func list(_ r: ElementResult, _ lists: Bool) -> some View {
        let shown = m.onlySel ? (m.index ?? []).map(\.e).filter { m.selected.contains($0.id) } : r.results
        List {
            VStack(alignment: .leading, spacing: 0) {
                flow {
                    Text("**\(shown.count)** \(m.onlySel ? "ausgewählte Elemente" : "Elemente")").tok("label").foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                    if m.filtered { GTextButton("Filter zurücksetzen") { m.reset() }.fixedSize() }
                    if lists { GTextButton(m.selecting ? "Fertig" : "Auswählen") { m.setSelecting(!m.selecting) }.fixedSize() }
                }
                // the row stays, so the list does not jump when selecting starts
                if lists { Muted(!m.selected.isEmpty ? "\(m.selected.count) ausgewählt" : m.selecting ? "Elemente antippen zum Auswählen" : "Auswählen, um zu Übung/Liste hinzuzufügen") }
            }
            .listRowInsets(EdgeInsets(top: 0, leading: Tok.space4, bottom: Tok.space2, trailing: Tok.space2)).listRowBackground(Tok.surface).listRowSeparator(.hidden)
            if m.index?.isEmpty == true {
                Muted("Der Elementkatalog ist noch leer.").listRowBackground(Tok.surface).listRowSeparator(.hidden)
            } else if shown.isEmpty {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Text("Kein Element gefunden.").tok("heading").foregroundStyle(Tok.ink)
                    Muted("Weniger Wörter versuchen oder Filter zurücksetzen. Gesucht wird im Titel und in der Elementgruppe.")
                    GButton("Alles zurücksetzen") { m.reset() }
                }
                .listRowBackground(Tok.surface).listRowSeparator(.hidden)
            }
            ForEach(shown.prefix(m.limit), id: \.id) { e in
                row(e, lists)
                    .listRowInsets(EdgeInsets(top: 0, leading: Tok.space4, bottom: 0, trailing: 0))
                    .listRowBackground(sizeClass == .regular && m.openId == e.id ? Tok.petrolSoft : Tok.surface).listRowSeparatorTint(Tok.line)
            }
            if shown.count > m.limit {
                GTextButton("Weitere anzeigen (\(shown.count - m.limit))") { m.limit += ElementeModel.page }.listRowBackground(Tok.surface)
            }
        }
        .listStyle(.plain).scrollContentBackground(.hidden).environment(\.defaultMinListRowHeight, 0)
        .refreshable { await app.retryFailedKeys(); await m.load() }
    }

    private func row(_ e: CatElement, _ lists: Bool) -> some View {
        let checked = m.selected.contains(e.id)
        return HStack(spacing: 0) {
            Button { if m.selecting { m.toggle(e.id) } else { m.openId = e.id } } label: {
                flow {
                    if m.selecting {
                        Image(systemName: checked ? "checkmark.square.fill" : "square").font(.title2).foregroundStyle(checked ? Tok.petrol : Tok.inkMuted)
                    }
                    PictogramView(sha: e.pictogram).frame(width: 84, height: 42)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(cleanTitle(e.title)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink).lineLimit(type.isAccessibilitySize ? nil : 2).multilineTextAlignment(.leading)
                        ElChips(e: e)
                        if !e.groups.isEmpty { Muted(e.groups.joined(separator: " / ")) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, Tok.space2).frame(minHeight: 72).contentShape(Rectangle())
                .accessibilityElement(children: .ignore).accessibilityLabel(cleanTitle(e.title)).accessibilityIdentifier("element.row")
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(checked ? .isSelected : [])
            if !m.selecting && lists {
                Button { m.adding = [e.id] } label: { Image(systemName: "plus").font(.title3).foregroundStyle(Tok.petrol).frame(width: 48, height: 48) }
                    .buttonStyle(.plain).accessibilityLabel("Zu Übung oder Liste: \(cleanTitle(e.title))")
            } else { Color.clear.frame(width: Tok.space2, height: 1) }
        }
    }

    private var selectionBar: some View {
        VStack(spacing: Tok.space2) {
            HStack {
                Text("\(m.selected.count) ausgewählt").tok("heading").foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
                GTextButton(m.onlySel ? "Alle Treffer zeigen" : "Auswahl anzeigen") { m.onlySel.toggle() }.fixedSize()
            }
            HStack(spacing: Tok.space2) {
                GButton("Zu Übung/Liste hinzufügen", primary: true) { m.adding = m.selected }
                GButton("Aufheben") { m.selected = []; m.onlySel = false }
            }
        }
        .padding(Tok.space4).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
    }

    @ViewBuilder func sheet(_ s: ElSheet, _ r: ElementResult?) -> some View {
        let counts = r?.counts ?? [:]
        let close = { m.sheet = nil }
        switch s {
        case .geraet:
            // no counts before the catalogue is there: «0» reads as «no elements»
            PickerSheet(title: "Gerät", options: [Opt(id: "", label: "Alle Geräte" + (r.map { " · \($0.total)" } ?? ""))]
                + APPARATUS.map { (c, n) in Opt(id: c, label: "\(c.uppercased()) \(n)" + (r != nil ? " · \(counts[c] ?? 0)" : ""), enabled: r == nil || (counts[c] ?? 0) > 0) },
                        selected: m.app, onPick: { m.app = $0; m.group = ""; close() }, onClose: close)
        case .abk:
            InfoSheet(title: "Abkürzungen", text: m.abbr.map { "\($0.abbr) = \($0.expansion)" }.joined(separator: "\n") + "\n½ = 1/2 = halb. Gross/klein und Umlaute sind egal.", onClose: close)
        case .sw:
            MultiSheet(title: "Schwierigkeit", options: SW.map { ($0, swLabel($0)) }, selected: m.sw.filter(SW.contains), onChange: { m.sw = $0 }, onClose: close)
        case .gruppe:
            if m.app.isEmpty { InfoSheet(title: "Elementgruppe", text: "Wähle zuerst ein Gerät.", onClose: close) }
            else {
                PickerSheet(title: "Elementgruppe (\(appName(m.app)))", options: [Opt(id: "", label: "Alle Gruppen")] + m.groups.map { Opt(id: $0, label: $0) }, selected: m.group, search: true,
                            onPick: { m.group = $0; close() }, onClose: close)
            }
        case .stufe:
            PickerSheet(title: "Stufe", options: [Opt(id: "", label: "Alle")] + m.levels.map { l in Opt(id: l, label: levelName(l).map { "\(l) · \($0)" } ?? l) }, selected: m.level,
                        onPick: { m.level = $0; close() }, onClose: close)
        }
    }
}

private struct InfoSheet: View {
    let title: String
    let text: String
    let onClose: () -> Void
    var body: some View {
        NavigationStack {
            ScrollView { Muted(text).frame(maxWidth: .infinity, alignment: .leading).padding(Tok.space4) }
                .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig", action: onClose).fontWeight(.semibold).foregroundStyle(Tok.petrol) } }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }
}

/// Several options, each toggles; «Alle» clears; «Fertig» closes.
private struct MultiSheet: View {
    let title: String
    let options: [(String, String)]
    let selected: [String]
    let onChange: ([String]) -> Void
    let onClose: () -> Void
    var body: some View {
        NavigationStack {
            List(([("", "Alle")] + options), id: \.0) { v, label in
                let on = v.isEmpty ? selected.isEmpty : selected.contains(v)
                Button { onChange(v.isEmpty ? [] : on ? selected.filter { $0 != v } : selected + [v]) } label: {
                    HStack {
                        Text(label).tok("body").fontWeight(on ? .semibold : .regular).foregroundStyle(Tok.ink)
                        Spacer()
                        if on { Image(systemName: "checkmark").foregroundStyle(Tok.petrol) }
                    }
                    .frame(minHeight: 44)
                }
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            .listStyle(.plain)
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig", action: onClose).fontWeight(.semibold).foregroundStyle(Tok.petrol) } }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }
}
