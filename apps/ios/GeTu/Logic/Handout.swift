import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/Handout.kt; change both sides together.

private func esc(_ s: String) -> String {
    s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
        .replacingOccurrences(of: "\"", with: "&quot;").replacingOccurrences(of: "'", with: "&#39;")
}

/// The `.ph` rules of `apps/web/src/app.css`.
private let CSS = """
@page{size:A4;margin:15mm}
body{margin:0;background:#fff;color:#000;font-family:sans-serif}
.ph{display:flex;flex-direction:column;gap:8px;font-size:13px;line-height:18px;padding:24px 16px}
@media print{.ph{padding:0}.ph:not(:last-of-type){break-after:page}}
p,h1{margin:0}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:12px;border-bottom:2px solid #000}
h1{font-size:22px;line-height:28px}
.ph-club{font-size:12px;font-weight:600;letter-spacing:.06em}
.ph-who{text-align:right}
.ph-rows{list-style:none;margin:0;padding:0}
.ph-rows>li{display:flex;gap:12px;align-items:flex-start;padding:6px 0;border-top:1px solid #8a8a8a;break-inside:avoid}
.ph-rows>li:last-child{border-bottom:1px solid #8a8a8a}
.ph-rows>li>div{flex:1 1 auto;min-width:0}
.ph-n{flex:0 0 32px;height:32px;border:1.5px solid #000;border-radius:16px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:16px}
.ph-pic{flex:0 0 136px;max-width:30%;height:64px;border:1px solid #8a8a8a;border-radius:4px;display:flex;align-items:center;justify-content:center}
.ph-pic img{max-width:100%;max-height:100%;object-fit:contain}
.ph-t{font-size:15px;line-height:19px;font-weight:700}
.ph-m{font-size:12px;line-height:16px;color:#555}
ul{margin:2px 0 0;padding-left:16px;font-size:12px;line-height:15px}
.ph-note{display:block;font-style:italic}
.ph-box{flex:0 0 22px;height:22px;border:1.5px solid #000;border-radius:3px}
.ph-foot{font-size:12px;line-height:16px;color:#555}
"""

/// The handout of `apps/web/src/ElementPrint.tsx` for an opened list: one page set per assignee (people, then groups), otherwise one blank.
/// `pictograms` maps a pictogram id to its `data:` URI, so the page loads nothing.
func handoutHtml(_ l: Components.Schemas.ElementList, leader: String, club: String, today: String, pictograms: [String: String]) -> String {
    let routine = l.kind == "routine"
    let rows = l.items.enumerated().map { i, item -> String in
        let e = item.element
        let meta: [String?] = [code(e.apparatus), e.difficulty, isHeld(e.title) ? "Halteelement" : nil, e.levels.prefix(3).joined(separator: ", "), "Nr. \(e.id)"]
        let pic = e.pictogram.flatMap { pictograms[$0] }.map { "<img alt=\"\" src=\"\(esc($0))\">" } ?? ""
        let criteria = e.criteria.prefix(2).map { "<li>\(esc($0))</li>" }.joined()
        let note = item.note.flatMap { $0.isEmpty ? nil : "<span class=\"ph-note\">\(esc($0))</span>" } ?? ""
        return "<li><span class=\"ph-n\">\(routine ? String(i + 1) : "•")</span><span class=\"ph-pic\">\(pic)</span><div>"
            + "<p class=\"ph-t\">\(esc(cleanTitle(e.title)))</p><span class=\"ph-m\">\(esc(meta.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")))</span>"
            + (criteria.isEmpty ? "" : "<ul>\(criteria)</ul>") + note
            + "</div><span class=\"ph-box\"></span></li>"
    }.joined()
    let assigned = (l.people + l.groups).map(\.name)
    let pages = (assigned.isEmpty ? [""] : assigned).map { who -> String in
        let head = "<article class=\"ph\"><header><div><p class=\"ph-club\">\(esc(club.uppercased())) · GERÄTETURNEN</p>"
            + "<h1>\(esc(l.name))\(l.category.map { " · \(esc(CAT_LABEL[$0] ?? $0))" } ?? "")</h1></div>"
        let meta = "<div class=\"ph-who\"><div>Turner:in: <strong>\(who.isEmpty ? "…………………………" : esc(who))</strong></div><div>Leitung: \(esc(leader))</div><div>Stand: \(esc(today))</div></div></header>"
        return head + meta
            + "<p>\(l.items.count) Elemente\(routine ? " in Wettkampf-Reihenfolge" : "") · Kästchen: abhaken, wenn das Element sitzt.</p>"
            + "<ol class=\"ph-rows\">\(rows)</ol><p class=\"ph-foot\">Bilder und Kriterien: STV-Elementkatalog, nur für den internen Vereinsgebrauch. Erstellt mit GeTu.</p></article>"
    }.joined()
    return "<!doctype html><html lang=\"de-CH\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        + "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"><title>\(esc(l.name))</title><style>\(CSS)</style></head><body>\(pages)</body></html>"
}
