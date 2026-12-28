import SwiftUI

private let MAX = 4000
private let whenFormat: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "Europe/Zurich"); f.dateFormat = "dd.MM.yyyy, HH:mm"
    return f
}()

typealias ElementHint = Components.Schemas.ElementHint
typealias ElementDetail = Components.Schemas.ElementDetail

@Observable @MainActor
final class ElementModel {
    var detail: ElementDetail?
    var error = ""
    /// The club has the lists feature: without it `GET /element-lists` answers 403 `feature_off`, on which the app reads `me` again.
    var lists = false

    init(detail: ElementDetail? = nil, error: String = "") { self.detail = detail; self.error = error }

    func load(_ id: Int) async {
        do {
            var d = try await Api.call { try await Api.client.getElement(path: .init(id: id)).ok.body.json }
            let names = await peopleNames(), k = KeyModel.current
            d.hints = d.hints.map { var h = $0; h.body = k?.text(h.bodyCt, plain: h.body, .hintBody, row: h.id) ?? h.body; h.author.name = names[h.author.id] ?? h.author.name; return h }
            // The lists of an element are copies without an envelope: their names open from the list of lists.
            if lists, !d.lists.isEmpty, let all = try? await elementLists() { d.lists = d.lists.map { var x = $0; x.name = all.first { $0.id == x.id }?.name ?? x.name; return x } }
            if Task.isCancelled { return }
            detail = d; error = ""
        }
        catch _ where Task.isCancelled {}
        catch let e as ApiError { error = e.status == 404 ? "Dieses Element gibt es nicht." : errText(e) }
        catch { self.error = errText(error) }
    }

    /// Creates (`hint == nil`) or edits a Hinweis; the error text, or nil when it worked.
    func saveHint(_ id: Int, _ hint: String?, _ body: String, new: String = newId()) async -> String? {
        do {
            let k = KeyModel.current
            if body == UNREADABLE { throw ApiError(status: 0, code: "unreadable") }
            _ = try await k?.beforeSeal([1])
            try k?.checkWritable(1)
            func update(_ row: String) async throws {
                _ = try await Api.call { try await Api.client.updateElementHint(path: .init(id: row), body: .json(.init(body: body, bodyCt: k?.seal(body, .hintBody, row: row)))).ok }
            }
            if let hint { try await update(hint) }
            else {
                do { _ = try await Api.call { try await Api.client.createElementHint(path: .init(id: id), body: .json(.init(id: new, body: body, bodyCt: k?.seal(body, .hintBody, row: new)))).created } }
                // An earlier try arrived and only its answer was lost: the text of now goes over it.
                catch let e as ApiError where e.code == "id_taken" { try await update(new) }
            }
            await load(id)
            return nil
        } catch { await load(id); return errText(error) }
    }

    func deleteHint(_ id: Int, _ hint: String) async -> String? {
        do { _ = try await Api.call { try await Api.client.deleteElementHint(path: .init(id: hint)).noContent }; await load(id); return nil }
        catch { await load(id); return errText(error) }
    }
}

/// An element: pictogram, criteria, the coaches' hints, the Übungen and Listen it is in.
struct ElementView: View {
    let app: AppModel
    let id: Int
    @State private var model: ElementModel
    @State private var adding = false
    init(app: AppModel, id: Int, model: ElementModel = ElementModel()) { self.app = app; self.id = id; _model = State(initialValue: model) }

    var body: some View {
        let d = model.detail.flatMap { $0.element.id == id ? $0 : nil }
        let lists = app.on(V.lists)
        Group {
            if let d, let me = app.me { page(d, me, lists) }
            else { VStack { if !model.error.isEmpty { ErrorBox(model.error) } else { Muted("Lädt …") } }.padding(Tok.space4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        .background(Tok.surface)
        .refreshable { await app.retryFailedKeys(); await model.load(id) }
        .navigationTitle(d.map { cleanTitle($0.element.title) } ?? "Element").lightBar()
        .task(id: id) { model.lists = app.on(V.lists); if model.detail?.element.id != id { await model.load(id) } }
        .sheet(isPresented: $adding) {
            AddToSheet(ids: [id], onClose: { adding = false }) { msg in adding = false; app.show(msg); Task { await model.load(id) } }
        }
    }

    private func page(_ d: ElementDetail, _ me: Components.Schemas.Me, _ lists: Bool) -> some View {
        let e = d.element
        return ScrollView {
            VStack(alignment: .leading, spacing: Tok.space4) {
                Group {
                    if e.pictogram != nil {
                        PictogramView(sha: e.pictogram, thumb: false).accessibilityElement(children: .ignore).accessibilityLabel("Piktogramm: \(e.title)").accessibilityAddTraits(.isImage)
                    } else { Muted("Kein Piktogramm").frame(maxWidth: .infinity, maxHeight: .infinity).background(Tok.surfaceRaised) }
                }
                .aspectRatio(8.0 / 3.0, contentMode: .fit).frame(maxWidth: .infinity)
                VStack(alignment: .leading, spacing: Tok.space2) {
                    Text(cleanTitle(e.title)).tok("title").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    ElChips(e: e, more: true)
                    let names = e.levels.compactMap { l in levelName(l).map { "\(l) = \($0)" } }
                    if !names.isEmpty { Muted(names.joined(separator: " · ")) }
                    Muted("\(e.groups.isEmpty ? "Ohne Gruppe" : e.groups.joined(separator: " / ")) · STV-Nr. \(e.id)")
                    if e.withdrawn { Text("Nicht mehr im Katalog.").tok("label").foregroundStyle(Tok.absent) }
                }
                VStack(alignment: .leading, spacing: Tok.space2) {
                    // The soft hyphen lets the word break between its parts at large text sizes.
                    Text("Ausführungs\u{00AD}kriterien").accessibilityLabel("Ausführungskriterien").tok("heading").fixedSize(horizontal: false, vertical: true).foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    if e.criteria.isEmpty { Muted("Im STV-Katalog stehen für dieses Element keine Kriterien.") }
                    ForEach(Array(e.criteria.enumerated()), id: \.offset) { _, c in
                        HStack(alignment: .firstTextBaseline, spacing: Tok.space2) { Text("•"); Text(c).fixedSize(horizontal: false, vertical: true) }.tok("body").foregroundStyle(Tok.ink)
                    }
                }
                Divider().overlay(Tok.line)
                VStack(alignment: .leading, spacing: Tok.space4) {
                    Text("Hinweise der Leitung").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                    if d.hints.isEmpty { Muted("Noch keine Hinweise. Was hilft beim Lernen dieses Elements?") }
                    ForEach(d.hints, id: \.id) { HintCard(h: $0, admin: me.roles.contains(V.club_admin), elementId: id, model: model) }
                    // Keyed by the count so the form empties after a new Hinweis (a coach's note on the element).
                    HintEditor(elementId: id, hint: nil, model: model) {}.id(d.hints.count)
                }
                Divider().overlay(Tok.line)
                if lists {
                    VStack(alignment: .leading, spacing: Tok.space2) {
                        Text("In Übungen und Listen").tok("heading").foregroundStyle(Tok.ink).accessibilityAddTraits(.isHeader)
                        if d.lists.isEmpty { Muted("Dieses Element steckt noch in keiner Übung oder Liste.") }
                        ForEach(d.lists, id: \.id) { l in
                            NavigationLink { UebungView(app: app, id: l.id) } label: {
                                HStack(spacing: 0) {
                                    Text(l.name).foregroundStyle(Tok.petrol) + Text(" (\(l.kind == V.routine ? "Übung" : "Liste"))").foregroundStyle(Tok.inkMuted)
                                    Spacer(minLength: 0)
                                }
                                .tok("body").frame(minHeight: 48).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(Tok.space4).frame(maxWidth: 720, alignment: .leading).frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if lists {
                GButton("Zu Übung oder Liste", primary: true) { adding = true }
                    .padding(Tok.space4).background(Tok.surfaceRaised).overlay(alignment: .top) { Divider().overlay(Tok.line) }
            }
        }
    }
}

/// The mini-markdown tree as text: bold, italic, line breaks, bullets.
struct MarkdownText: View {
    let src: String
    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            ForEach(Array(miniMarkdown(src).enumerated()), id: \.offset) { _, b in
                switch b {
                case .para(let lines): Text(attributed(lines))
                case .bullets(let items):
                    ForEach(Array(items.enumerated()), id: \.offset) { _, i in HStack(alignment: .firstTextBaseline, spacing: Tok.space2) { Text("•"); Text(attributed([i])) } }
                }
            }
        }
        .tok("body").foregroundStyle(Tok.ink).frame(maxWidth: .infinity, alignment: .leading)
    }
}

private func attributed(_ lines: [[Span]]) -> AttributedString {
    var out = AttributedString()
    for (i, l) in lines.enumerated() {
        if i > 0 { out += AttributedString("\n") }
        for s in l {
            var a = AttributedString(s.text)
            var intent: InlinePresentationIntent = []
            if s.bold { intent.insert(.stronglyEmphasized) }
            if s.italic { intent.insert(.emphasized) }
            if !intent.isEmpty { a.inlinePresentationIntent = intent }
            out += a
        }
    }
    return out
}

private struct HintCard: View {
    let h: ElementHint
    let admin: Bool
    let elementId: Int
    let model: ElementModel
    @State private var edit = false
    @State private var sure = false
    @State private var err = ""

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.space2) {
            (Text(h.author.name).bold() + Text(" · \(whenFormat.string(from: h.createdAt))\(h.updatedAt != h.createdAt ? " (bearbeitet)" : "")\(h.mine ? " · von dir" : "")"))
                .tok("label").fontWeight(.regular).foregroundStyle(Tok.inkMuted)
            if edit { HintEditor(elementId: elementId, hint: h, model: model) { edit = false } } else { MarkdownText(src: h.body) }
            if !edit && (h.mine || admin) {
                HStack(spacing: Tok.space2) {
                    // An unreadable hint would be saved over with the placeholder in it.
                    if h.mine && h.body != UNREADABLE { GTextButton("Bearbeiten") { edit = true }.fixedSize().accessibilityLabel("Hinweis von \(h.author.name) bearbeiten") }
                    GTextButton("Hinweis löschen", danger: true) { sure = true }.fixedSize().accessibilityLabel("Hinweis von \(h.author.name) löschen")
                }
            }
            ErrorBox(err)
        }
        .padding(Tok.space4).frame(maxWidth: .infinity, alignment: .leading)
        .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
        .alert("Hinweis löschen?", isPresented: $sure) {
            Button("Wirklich löschen", role: .destructive) { Task { err = await model.deleteHint(elementId, h.id) ?? "" } }
            Button("Abbrechen", role: .cancel) {}
        } message: { Text("Der Hinweis von \(h.author.name) ist dann weg.") }
    }
}

/// Schreiben/Vorschau editor; `hint` set = editing that hint.
private struct HintEditor: View {
    let elementId: Int
    let hint: ElementHint?
    let model: ElementModel
    let onDone: () -> Void
    @State private var text: String
    @State private var preview = false
    @State private var err = ""
    @State private var busy = false
    /// Kept until the hint is saved, so a retry does not add a second one.
    @State private var newHint = newId()

    init(elementId: Int, hint: ElementHint?, model: ElementModel, onDone: @escaping () -> Void) {
        self.elementId = elementId; self.hint = hint; self.model = model; self.onDone = onDone
        _text = State(initialValue: hint?.body ?? "")
    }

    var body: some View {
        let n = text.count
        let bad = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || n > MAX
        VStack(alignment: .leading, spacing: Tok.space2) {
            Picker("Ansicht", selection: $preview) { Text("Schreiben").tag(false); Text("Vorschau").tag(true) }.pickerStyle(.segmented)
            if !preview {
                TextEditor(text: $text).tok("body").scrollContentBackground(.hidden).frame(minHeight: 120).padding(Tok.space2)
                    .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd))
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty { Text("Was hilft beim Lernen? **fett**, *kursiv*, Listen mit «- ».").tok("body").foregroundStyle(Tok.inkMuted).padding(.horizontal, 13).padding(.vertical, 16).allowsHitTesting(false) }
                    }
                    .overlay(RoundedRectangle(cornerRadius: Tok.radiusMd).stroke(Tok.inkMuted, lineWidth: 1))
                    .accessibilityLabel(hint != nil ? "Hinweis bearbeiten" : "Neuer Hinweis")
            } else {
                Group { if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { Muted("Nichts zu zeigen.") } else { MarkdownText(src: text) } }
                    .padding(Tok.space4).frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading)
                    .background(Tok.surfaceRaised, in: RoundedRectangle(cornerRadius: Tok.radiusMd)).accessibilityLabel("Vorschau")
            }
            Text("\(n) / \(MAX)\(n > MAX ? ": zu lang" : "")").tok("caption").foregroundStyle(n > MAX ? Tok.absent : Tok.inkMuted)
            ErrorBox(err)
            HStack(spacing: Tok.space2) {
                GButton(hint != nil ? "Speichern" : "Hinweis speichern", primary: true) {
                    Task {
                        busy = true
                        err = await model.saveHint(elementId, hint?.id, text, new: newHint) ?? ""
                        busy = false
                        if err.isEmpty { if hint == nil { text = ""; newHint = newId() }; onDone() }
                    }
                }
                .disabled(bad || busy)
                if hint != nil { GButton("Abbrechen", action: onDone) }
            }
        }
    }
}
