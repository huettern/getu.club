import SwiftUI

typealias ElementListDoc = Components.Schemas.ElementList

/// The editable copy of a list; apparatus and category are the contract's codes ("BO", "K5").
struct Draft: Equatable {
    var routine: Bool
    var name: String
    var apparatus: String?
    var category: String?
    var items: [ListItem]
    var people: [PersonRef]
    var groups: [PersonRef]
    /// The assignees envelope did not open: nothing is shown or saved of it.
    var assigneesUnreadable = false
    /// Row keys are not content.
    func plain() -> Draft { var d = self; d.items = items.map { var i = $0; i.key = 0; return i }; return d }
}

@MainActor private func toDraft(_ l: ElementListDoc) -> Draft {
    let k = KeyModel.current
    func shown(_ ct: String?, _ plain: String, _ f: Field, _ row: String) -> String { k?.text(ct, plain: plain, f, row: row) ?? plain }
    // The opened envelope narrows the assignees; one that does not open leaves none and marks the draft, which a save refuses.
    var people = l.people, groups = l.groups, unreadable = false
    if let a = assignees(l.assigneesCt, row: l.id, people: people, groups: groups, Owners()) { people = a.people; groups = a.groups }
    else { people = []; groups = []; unreadable = true }
    return Draft(routine: l.kind == V.routine, name: shown(l.nameCt, l.name, .listName, l.id), apparatus: l.apparatus, category: l.category,
          items: l.items.enumerated().map { ListItem(element: $0.element.element, note: shown($0.element.noteCt, $0.element.note ?? "", .itemNote, $0.element.id ?? ""), key: $0.offset, id: $0.element.id ?? "") }, people: people, groups: groups, assigneesUnreadable: unreadable)
}

typealias ListInput = Components.Schemas.ElementListInput

func listInput(_ kind: String, _ name: String, _ apparatus: String?, _ category: String?, _ items: [(Int, String?)], _ people: [String], _ groups: [String]) -> ListInput {
    ListInput(kind: kind, name: name, apparatus: apparatus, category: category, items: items.map { .init(elementId: $0.0, note: $0.1) }, people: people, groups: groups)
}

@Observable @MainActor
final class UebungModel {
    var base: ElementListDoc?
    var draft: Draft?
    var loadError = ""
    var err = ""
    var stale = false
    var busy = false
    var saved = false
    var people: [Components.Schemas.Participant] = []
    var groups: [Components.Schemas.GroupBase] = []
    /// The catalogue of the «Element» sheet, loaded on first use.
    let catalogue = ElementeModel()
    private var nextKey = 0

    init(base: ElementListDoc? = nil) { if let base { adopt(base) } }

    var dirty: Bool { if let draft, let base { return draft.plain() != toDraft(base).plain() } else { return false } }

    private func adopt(_ l: ElementListDoc, saved: Bool = false) {
        nextKey = l.items.count
        base = l; draft = toDraft(l); stale = false; err = ""; self.saved = saved; loadError = ""
    }

    func load(_ id: String) async {
        do {
            let l = try await Api.call { try await Api.client.getElementList(path: .init(id: id)).ok.body.json }
            let o = await owners()
            if !Task.isCancelled { adopt(opened(l, o)) }
        }
        catch _ where Task.isCancelled {}
        catch let e as ApiError { loadError = e.status == 404 ? "Diese Übung gibt es nicht (mehr)." : errText(e) }
        catch { loadError = errText(error) }
    }

    /// People and groups for the assignee pickers; loaded once, failures leave the pickers empty.
    func loadPeople() async {
        if !people.isEmpty { return }
        do {
            let names = await peopleNames()
            let p = try await Api.call { try await Api.client.listParticipants().ok.body.json }
            let g = try await Api.call { try await Api.client.listGroups().ok.body.json }
            if Task.isCancelled { return }
            people = renamed(p, names).filter { !$0.archived }
            groups = g.filter { !$0.archived }.map(openedGroup)
        } catch { if !Task.isCancelled { err = errText(error) } }
    }

    /// The name of an assignee from the opened people and groups; the draft's own until they are loaded.
    func name(_ r: PersonRef, group: Bool) -> String { (group ? groups.first { $0.id == r.id }?.name : people.first { $0.id == r.id }?.name) ?? r.name }

    func edit(_ f: (inout Draft) -> Void) { guard var d = draft else { return }; f(&d); draft = d; saved = false }

    func add(_ e: CatElement) {
        if (draft?.items.count ?? 0) >= MAX_ITEMS { err = "Höchstens \(MAX_ITEMS) Elemente."; return }
        let k = nextKey; nextKey += 1
        edit { $0.items.append(ListItem(element: e, note: "", key: k)) }
    }

    func moveItems(from: IndexSet, to: Int) { edit { $0.items.move(fromOffsets: from, toOffset: to) } }
    func moveBy(_ key: Int, _ d: Int) { edit { x in if let i = x.items.firstIndex(where: { $0.key == key }) { x.items = move(x.items, i, d) } } }
    func remove(_ key: Int) { edit { $0.items.removeAll { $0.key == key } } }
    func setNote(_ key: Int, _ n: String) { edit { x in if let i = x.items.firstIndex(where: { $0.key == key }) { x.items[i].note = String(n.prefix(200)) } } }

    func save() async {
        guard let d = draft, let base else { return }
        if d.assigneesUnreadable || (d.people + d.groups).contains(where: { $0.name == UNREADABLE }) { err = errText(ApiError(status: 0, code: "unreadable")); return }
        if let m = validate(d.routine ? "routine" : "list", d.name, d.apparatus, d.items.count) { err = m; return }
        busy = true; err = ""
        do {
            _ = try await KeyModel.current?.beforeSeal([1, 2])
            let items = d.items.map { ($0.element.id, $0.note.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0.note.trimmingCharacters(in: .whitespaces)) }
            let input = try sealedList(listInput(d.routine ? "routine" : "list", d.name.trimmingCharacters(in: .whitespaces), d.apparatus, d.routine ? d.category : nil, items, d.people.map(\.id), d.groups.map(\.id)), row: base.id, create: false, itemIds: d.items.map(\.id))
            let r = try await Api.call { try await Api.client.replaceElementList(path: .init(id: base.id), body: .json(.init(value1: input, value2: .init(updatedAt: base.updatedAt)))).ok.body.json }
            adopt(opened(r, await owners()), saved: true)
        } catch let e as ApiError { if e.code == "list_stale" { stale = true } else { err = errText(e) } }
        catch { err = errText(error) }
        busy = false
    }

    /// «Neu laden» after a 409: drops the draft.
    func reload() async { if let id = base?.id { await load(id) } }

    func delete() async -> Bool {
        guard let id = base?.id else { return false }
        do { _ = try await Api.call { try await Api.client.deleteElementList(path: .init(id: id)).noContent }; draft = nil; return true } catch { err = errText(error); return false }
    }

    /// Duplizieren (`asList` false) or «Als Liste speichern» from the saved list: a new list, assignees not copied; its id.
    func copy(asList: Bool) async -> String? {
        guard let l = base else { return nil }
        let routine = l.kind == V.routine && !asList
        do {
            let d = toDraft(l)
            if d.name == UNREADABLE || d.items.contains(where: { $0.note == UNREADABLE }) { throw ApiError(status: 0, code: "unreadable") }
            _ = try await KeyModel.current?.beforeSeal([1, 2])
            let name = String((d.name + (asList ? " (Liste)" : " (Kopie)")).prefix(120)), row = newId()
            let b = try sealedList(listInput(routine ? "routine" : "list", name, routine ? l.apparatus : nil, routine ? l.category : nil, d.items.map { ($0.element.id, $0.note.isEmpty ? nil : $0.note) }, [], []), row: row, create: true)
            return try await Api.call { try await Api.client.createElementList(body: .json(b)).created.body.json.id }
        } catch { err = errText(error); return nil }
    }
}

private func apparatusLabel(_ c: String) -> String { "\(c.uppercased()) · \(appName(c))" }

/// An Übung or Liste: fields, assignees, the routine check and the elements in order (drag handles at the right, or «Nach oben/unten»).
struct UebungView: View {
    let app: AppModel
    let id: String
    var onChange: () -> Void = {}
    /// What «Löschen» does besides closing; the lists screen clears its selection (a pushed page pops with it).
    var onDeleted: (() -> Void)?
    var checkOpen = false
    @State private var m: UebungModel
    /// The set of the session this screen was opened in.
    @State private var drafts: ListDrafts
    @State private var menu = false
    @State private var sure = false
    @State private var adding = false
    @State private var printing = false
    @State private var element: Int?
    @State private var other: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var type

    init(app: AppModel, id: String, model: UebungModel = UebungModel(), checkOpen: Bool = false, onChange: @escaping () -> Void = {}, onDeleted: (() -> Void)? = nil) {
        self.app = app; self.id = id; self.checkOpen = checkOpen; self.onChange = onChange; self.onDeleted = onDeleted; _m = State(initialValue: app.listDrafts.models[id] ?? model); _drafts = State(initialValue: app.listDrafts)
    }

    var body: some View {
        Group {
            if let d = m.draft, let base = m.base { UebungEditor(m: m, d: d, base: base, onOpenElement: { element = $0 }, checkOpen: checkOpen).disabled(m.busy) } // the answer to a save replaces the draft
            else { VStack { if !m.loadError.isEmpty { ErrorBox(m.loadError) } else { Muted("Lädt …") } }.padding(Tok.space4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        .background(Tok.surface)
        .safeAreaInset(edge: .bottom, spacing: 0) { if m.draft != nil { bar } }
        .navigationTitle(m.base?.name ?? "Übung").lightBar()
        .toolbar { if let base = m.base { toolbar(base) } }
        .task(id: id) { if m.base?.id != id { await m.load(id) } }
        // Registered while on screen, so leaving the club or an expired session counts it; back, another list or closing Elemente keeps the changes.
        .onAppear { drafts.models[id] = m }
        .onDisappear { drafts.models[id] = m.dirty ? m : nil }
        .navigationDestination(item: $element) { ElementView(app: app, id: $0) }
        .navigationDestination(item: $other) { UebungView(app: app, id: $0, onChange: onChange) }
        .navigationDestination(isPresented: $printing) { PrintView(id: id, leader: app.me?.name ?? "", club: app.club?.name ?? "") }
        .sheet(isPresented: $adding) { if let d = m.draft { AddElementSheet(d: d, m: m) { adding = false } } }
        .alert("Löschen?", isPresented: $sure) {
            Button("Ja, löschen", role: .destructive) { Task { if await m.delete() { onChange(); if let onDeleted { onDeleted() } else { dismiss() } } } }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("«\(m.base?.name ?? "")» wirklich löschen?") }
    }

    @ToolbarContentBuilder private func toolbar(_ base: ElementListDoc) -> some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button { printing = true } label: { Image(systemName: "printer") }.disabled(m.dirty).foregroundStyle(m.dirty ? Tok.inkMuted : Tok.petrol).accessibilityLabel("Drucken oder als PDF speichern")
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                Button("Duplizieren") { Task { if let n = await m.copy(asList: false) { onChange(); other = n } } }.disabled(m.dirty)
                if base.kind == V.routine { Button("Als Liste speichern") { Task { if let n = await m.copy(asList: true) { onChange(); other = n } } }.disabled(m.dirty) }
                Button("Löschen", role: .destructive) { sure = true }
            } label: { Image(systemName: "ellipsis.circle") }.foregroundStyle(Tok.petrol).accessibilityLabel("Mehr")
        }
    }

    private var bar: some View {
        let flow = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: Tok.space2)) : AnyLayout(HStackLayout(spacing: Tok.space2))
        return VStack(spacing: Tok.space2) {
            Muted(m.saved ? "Gespeichert." : m.dirty ? "Nicht gespeichert" : "").frame(maxWidth: .infinity, alignment: .leading)
            flow {
                GButton("Element") { adding = true }.disabled(m.busy).accessibilityIdentifier("uebung.add")
                GButton("Speichern", primary: true) { Task { await m.save(); if m.saved { onChange() } } }.disabled(!m.dirty || m.busy).accessibilityIdentifier("uebung.save")
            }
        }
        .padding(Tok.space4).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
    }
}

private struct UebungEditor: View {
    @Bindable var m: UebungModel
    let d: Draft
    let base: ElementListDoc
    let onOpenElement: (Int) -> Void
    let checkOpen: Bool
    @State private var sheet = ""

    var body: some View {
        let dup = duplicates(d.items)
        List {
            fields.listRowBackground(Tok.surface).listRowSeparator(.hidden)
            CheckSection(d: d, open: checkOpen).listRowBackground(Tok.surface).listRowSeparator(.hidden).listRowInsets(EdgeInsets(top: Tok.space2, leading: Tok.space4, bottom: Tok.space2, trailing: Tok.space4))
            HStack(spacing: Tok.space2) {
                Text("\(d.items.count) Elemente").tok("heading").foregroundStyle(Tok.ink)
                Muted(d.routine ? "wie geturnt, letztes = Abgang" : "Reihenfolge frei")
            }
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader).listRowBackground(Tok.surface).listRowSeparator(.hidden)
            if d.items.isEmpty { Muted("Noch keine Elemente. Such mit «Element» oder im Katalog und füge welche hinzu.").listRowBackground(Tok.surface).listRowSeparator(.hidden) }
            ForEach(Array(d.items.enumerated()), id: \.element.key) { i, item in
                row(i, item, dup.contains(i)).listRowBackground(Tok.surface).listRowSeparatorTint(Tok.line)
            }
            .onMove { m.moveItems(from: $0, to: $1) }
            if d.items.count > 1 { Muted("Ziehgriff am Rand halten und schieben ordnet um. Bedienungshilfe: Aktionen › Nach oben / Nach unten.").listRowBackground(Tok.surface).listRowSeparator(.hidden) }
            VStack(alignment: .leading, spacing: Tok.space2) {
                if m.stale { ErrorBox(errText(ApiError(status: 409, code: "list_stale"))); GButton("Neu laden") { Task { await m.reload() } } }
                ErrorBox(m.err)
            }
            .listRowBackground(Tok.surface).listRowSeparator(.hidden)
        }
        .listStyle(.plain).scrollContentBackground(.hidden)
        .environment(\.editMode, .constant(d.items.count > 1 ? .active : .inactive))
        .task { await m.loadPeople() }
        .sheet(isPresented: Binding(get: { !sheet.isEmpty }, set: { if !$0 { sheet = "" } })) { picker }
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: Tok.space4) {
            GField(label: "Name", text: Binding(get: { d.name }, set: { n in m.edit { $0.name = String(n.prefix(120)) } }), id: "uebung.name")
            VStack(alignment: .leading, spacing: Tok.space1) {
                Muted("Art")
                Picker("Art", selection: Binding(get: { d.routine }, set: { r in m.edit { $0.routine = r } })) { Text("Übung").tag(true); Text("Liste").tag(false) }.pickerStyle(.segmented)
            }
            PickerField(label: "Gerät", value: d.apparatus.map(apparatusLabel) ?? (d.routine ? "Gerät wählen …" : "Gemischt")) { sheet = "app" }
            if d.routine { PickerField(label: "Geturnt in Kategorie", value: d.category.flatMap { CAT_LABEL[$0] } ?? "Kategorie wählen …") { sheet = "cat" } }
            VStack(alignment: .leading, spacing: Tok.space2) {
                Muted("Zugewiesen an")
                FlowLayout(hSpacing: Tok.space2, vSpacing: Tok.space2) {
                    if d.assigneesUnreadable { Text(UNREADABLE).tok("label").foregroundStyle(Tok.ink).padding(12).background(Tok.petrolSoft, in: RoundedRectangle(cornerRadius: Tok.radiusMd)) }
                    ForEach(d.people.map { ($0, false) } + d.groups.map { ($0, true) }, id: \.0.id) { p, g in
                        HStack(spacing: 0) {
                            Text(m.name(p, group: g) + (g ? " (Gruppe)" : "")).tok("label").foregroundStyle(Tok.ink).padding(.leading, 12)
                            if p.name != UNREADABLE {
                                Button { m.edit { x in if g { x.groups.removeAll { $0.id == p.id } } else { x.people.removeAll { $0.id == p.id } } } } label: {
                                    Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(Tok.ink).frame(width: 44, height: 44)
                                }
                                .buttonStyle(.plain).accessibilityLabel("\(m.name(p, group: g)) entfernen")
                            }
                        }
                        .background(Tok.petrolSoft, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                    }
                }
                PickerField(label: "Turner:in hinzufügen", value: "Turner:in wählen …") { sheet = "people" }
                PickerField(label: "Gruppe hinzufügen", value: "Gruppe wählen …") { sheet = "groups" }
            }
            Muted("Geändert von \(base.updatedBy.name), \(whenText(base.updatedAt))")
        }
        .padding(.vertical, Tok.space2)
    }

    @ViewBuilder private var picker: some View {
        let close = { sheet = "" }
        switch sheet {
        case "app":
            PickerSheet(title: "Gerät", options: (d.routine ? [] : [Opt(id: "", label: "Gemischt")]) + APPARATUS.map { Opt(id: $0.0, label: apparatusLabel($0.0)) }, selected: d.apparatus ?? "",
                        onPick: { v in m.edit { $0.apparatus = v.isEmpty ? nil : v }; close() }, onClose: close)
        case "cat":
            PickerSheet(title: "Geturnt in Kategorie", options: CATS.map { Opt(id: $0, label: CAT_LABEL[$0]!) }, selected: d.category ?? "", onPick: { v in m.edit { $0.category = v }; close() }, onClose: close)
        case "people":
            PickerSheet(title: "Turner:in hinzufügen", options: m.people.filter { g in !d.people.contains { $0.id == g.id } }.map { Opt(id: $0.id, label: $0.name) }, selected: "", search: true,
                        onPick: { v in if let g = m.people.first(where: { $0.id == v }), d.people.count < 50 { m.edit { $0.people.append(PersonRef(id: g.id, name: g.name)) } }; close() }, onClose: close)
        default:
            PickerSheet(title: "Gruppe hinzufügen", options: m.groups.filter { g in !d.groups.contains { $0.id == g.id } }.map { Opt(id: $0.id, label: groupLabel($0.name, $0.level)) }, selected: "",
                        onPick: { v in if let g = m.groups.first(where: { $0.id == v }), d.groups.count < 20 { m.edit { $0.groups.append(PersonRef(id: g.id, name: g.name)) } }; close() }, onClose: close)
        }
    }

    private func row(_ i: Int, _ item: ListItem, _ dup: Bool) -> some View {
        let e = item.element
        let others = d.routine && d.apparatus != nil && e.apparatus != d.apparatus
        return HStack(alignment: .top, spacing: Tok.space2) {
            Text(d.routine ? "\(i + 1)" : "•").tok("label").foregroundStyle(Tok.ink).frame(minWidth: 20, minHeight: 44, alignment: .center).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: Tok.space2) {
                    PictogramView(sha: e.pictogram).frame(width: 63, height: 32)
                    Button { onOpenElement(e.id) } label: { Text(cleanTitle(e.title)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink).multilineTextAlignment(.leading).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading) }
                        .buttonStyle(.plain).accessibilityHint("Element öffnen")
                }
                FlowLayout(hSpacing: 4, vSpacing: 4) {
                    ElChips(e: e)
                    if dup { flag("doppelt") }
                    if e.withdrawn { flag("nicht mehr im Katalog") }
                    if others { flag("anderes Gerät") }
                }
                TextField("Notiz (z. B. Verbindung, Hilfestellung)", text: Binding(get: { item.note }, set: { m.setNote(item.key, $0) })).tok("label").fontWeight(.regular)
                    .textInputAutocapitalization(.sentences).padding(.horizontal, 12).frame(minHeight: 44)
                    .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd)).overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.line, lineWidth: 1))
                    .accessibilityLabel("Notiz zu \(e.title)")
            }
            Menu {
                Button("Nach oben") { m.moveBy(item.key, -1) }.disabled(i == 0)
                Button("Nach unten") { m.moveBy(item.key, 1) }.disabled(i == d.items.count - 1)
                Button("Entfernen", role: .destructive) { m.remove(item.key) }
            } label: { Image(systemName: "ellipsis").foregroundStyle(Tok.inkMuted).frame(width: 36, height: 44) }
                .accessibilityLabel("Mehr zu \(e.title)")
        }
        .padding(.vertical, Tok.space2)
        .accessibilityAction(named: "Nach oben") { m.moveBy(item.key, -1) }
        .accessibilityAction(named: "Nach unten") { m.moveBy(item.key, 1) }
        .accessibilityAction(named: "Entfernen") { m.remove(item.key) }
    }

    private func flag(_ t: String) -> some View { Text(t).tok("caption").foregroundStyle(Tok.absent) }
}

/// The routine check, folded away until opened.
private struct CheckSection: View {
    let d: Draft
    @Environment(\.dynamicTypeSize) private var type
    @State private var open: Bool
    init(d: Draft, open: Bool) { self.d = d; _open = State(initialValue: open) }

    var body: some View {
        if d.routine, let app = d.apparatus {
            let cat = d.category
            let res = cat.map { checkRoutine(app, $0, d.items.map(\.element.id), Dictionary(d.items.map { ($0.element.id, $0.element) }, uniquingKeysWith: { a, _ in a })) }
            let title = "Prüfung für \(cat.flatMap { CAT_LABEL[$0] } ?? "Kategorie") · \(appName(app))"
            VStack(alignment: .leading, spacing: 0) {
                Button { open.toggle() } label: {
                    HStack(spacing: Tok.space2) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(title).tok("heading").foregroundStyle(Tok.ink).multilineTextAlignment(.leading)
                            Muted(res.map { $0.format + ($0.totalDeduction > 0 ? " · Abzug total \(String(format: "%.2f", $0.totalDeduction))" : "") } ?? "Wähle eine Kategorie, um die Übung zu prüfen.")
                        }
                        Spacer(minLength: 0)
                        Image(systemName: open ? "chevron.up" : "chevron.down").foregroundStyle(Tok.inkMuted)
                    }
                    .padding(.horizontal, Tok.space4).frame(minHeight: 56).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel(title).accessibilityHint(open ? "Prüfung zuklappen" : "Prüfung aufklappen").accessibilityIdentifier("uebung.check")
                if open, let res {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        ForEach(Array(res.checks.enumerated()), id: \.offset) { _, c in checkRow(c) }
                        Muted("Nach STV «Weisungen Einzelgeräteturnen 2026». ✓ erfüllt · ✗ fehlt (mit Abzug) · ? von Hand prüfen. Hinweis, kein Ersatz für das Kampfgericht.")
                    }
                    .padding(Tok.space4)
                }
            }
            .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd)).overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.line, lineWidth: 1))
        }
    }

    private func checkRow(_ c: Check) -> some View {
        let (icon, word, color): (String, String, Color) = switch c.status {
        case .ok: ("✓", "erfüllt", Tok.present)
        case .miss: ("✗", "fehlt", Tok.absent)
        case .check: ("?", "von Hand prüfen", Tok.amber)
        case .info: ("i", "Hinweis", Tok.inkMuted)
        }
        let label = c.label + (c.status == .miss && (c.deduction ?? 0) > 0 ? " (−\(String(format: "%.2f", c.deduction!)))" : "")
        // The word is for screen readers only (the `sr` class of the web page).
        let text = VStack(alignment: .leading, spacing: 0) {
            Text(label).tok("body").foregroundStyle(Tok.ink)
            if c.text != c.label { Muted(c.text) }
        }
        // The section number goes below the text at the accessibility sizes, so the text keeps its width.
        return HStack(alignment: .top, spacing: Tok.space2) {
            Text(icon).tok("label").fontWeight(.bold).foregroundStyle(color).frame(width: 20)
            if type.isAccessibilitySize { VStack(alignment: .leading, spacing: 2) { text; Muted(c.section) } }
            else { text; Spacer(minLength: 0); Muted(c.section) }
        }
        .accessibilityElement(children: .ignore).accessibilityLabel("\(word): \(label)" + (c.text != c.label ? ". \(c.text)" : ""))
    }
}

/// Catalogue search, same engine as the Elemente tab, pre-filtered to the list's Gerät; the sheet stays open to add several.
private struct AddElementSheet: View {
    let d: Draft
    let m: UebungModel
    let onDone: () -> Void
    @State private var q = ""
    @State private var all = false
    @State private var added = ""

    var body: some View {
        let cat = m.catalogue
        let r = cat.index.map { searchElements($0, q, cat.abbr, Filters(app: all ? "" : d.apparatus ?? "")) }
        NavigationStack {
            List {
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Muted("Gleiche Suche wie im Katalog" + (d.apparatus != nil && !all ? ", vorgefiltert auf \(code(d.apparatus))." : "."))
                    if let a = d.apparatus { GTextButton(all ? "Nur \(code(a)) suchen" : "Im ganzen Katalog suchen") { all.toggle() } }
                    if cat.error { ErrorBox("Die Elemente konnten nicht geladen werden.") }
                    if r == nil && !cat.error { Muted("Lädt …") }
                    if !added.isEmpty { Muted(added) }
                }
                .listRowBackground(Tok.surface).listRowSeparator(.hidden)
                ForEach((r?.results ?? []).prefix(30), id: \.id) { e in
                    HStack(spacing: 12) {
                        PictogramView(sha: e.pictogram).frame(width: 84, height: 42)
                        VStack(alignment: .leading, spacing: 2) { Text(cleanTitle(e.title)).tok("body").fontWeight(.semibold).foregroundStyle(Tok.ink); ElChips(e: e) }
                        Spacer(minLength: 0)
                        Button { m.add(e); added = "\(cleanTitle(e.title)) hinzugefügt." } label: { Image(systemName: "plus").font(.title3).foregroundStyle(Tok.petrol).frame(width: 48, height: 48) }
                            .buttonStyle(.plain).accessibilityLabel("\(cleanTitle(e.title)) hinzufügen")
                    }
                    .frame(minHeight: 64).listRowBackground(Tok.surface).listRowSeparatorTint(Tok.line)
                }
                if (r?.results.count ?? 0) > 30 { Muted("Weitere Treffer: Suche eingrenzen.").listRowBackground(Tok.surface).listRowSeparator(.hidden) }
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(Tok.surface)
            .searchable(text: $q, placement: .navigationBarDrawer(displayMode: .always), prompt: "z. B. «rolle rw», «salto vw geh», «#222»")
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .navigationTitle("Element hinzufügen").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig", action: onDone).fontWeight(.semibold).foregroundStyle(Tok.petrol) } }
            .task { if cat.index == nil { await cat.load() } }
        }
        .presentationDetents([.large]).presentationDragIndicator(.visible)
    }
}
