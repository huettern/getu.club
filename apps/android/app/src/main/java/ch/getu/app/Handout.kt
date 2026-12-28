package ch.getu.app

import ch.getu.api.models.ElementList
import ch.getu.app.logic.CAT_LABEL
import ch.getu.app.logic.cleanTitle
import ch.getu.app.logic.code
import ch.getu.app.logic.isHeld

private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")

/** The `.ph` rules of `apps/web/src/app.css`. */
private const val CSS = """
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

/**
 * The handout of `apps/web/src/ElementPrint.tsx` for an opened list: one page set per assignee (people, then groups), otherwise one blank.
 * [pictograms] maps a pictogram id to its `data:` URI, so the page loads nothing.
 */
fun handoutHtml(l: ElementList, leader: String, club: String, today: String, pictograms: Map<String, String>): String {
    val routine = l.kind == "routine"
    val rows = l.items.mapIndexed { i, item ->
        val e = item.element
        val meta = listOfNotNull(code(e.apparatus), e.difficulty, "Halteelement".takeIf { isHeld(e.title) }, e.levels.take(3).joinToString(", "), "Nr. ${e.id}")
        val pic = e.pictogram?.let(pictograms::get)?.let { "<img alt=\"\" src=\"${esc(it)}\">" }.orEmpty()
        val criteria = e.criteria.take(2).joinToString("") { "<li>${esc(it)}</li>" }
        "<li><span class=\"ph-n\">${if (routine) i + 1 else "•"}</span><span class=\"ph-pic\">$pic</span><div>" +
            "<p class=\"ph-t\">${esc(cleanTitle(e.title))}</p><span class=\"ph-m\">${esc(meta.filter { it.isNotEmpty() }.joinToString(" · "))}</span>" +
            (if (criteria.isEmpty()) "" else "<ul>$criteria</ul>") +
            (item.note?.takeIf { it.isNotEmpty() }?.let { "<span class=\"ph-note\">${esc(it)}</span>" }.orEmpty()) +
            "</div><span class=\"ph-box\"></span></li>"
    }.joinToString("")
    val pages = (l.people + l.groups).map { it.name }.ifEmpty { listOf("") }.joinToString("") { who ->
        "<article class=\"ph\"><header><div><p class=\"ph-club\">${esc(club.uppercase())} · GERÄTETURNEN</p>" +
            "<h1>${esc(l.name)}${l.category?.let { " · ${esc(CAT_LABEL[it] ?: it)}" }.orEmpty()}</h1></div>" +
            "<div class=\"ph-who\"><div>Turner:in: <strong>${if (who.isEmpty()) "…………………………" else esc(who)}</strong></div><div>Leitung: ${esc(leader)}</div><div>Stand: ${esc(today)}</div></div></header>" +
            "<p>${l.items.size} Elemente${if (routine) " in Wettkampf-Reihenfolge" else ""} · Kästchen: abhaken, wenn das Element sitzt.</p>" +
            "<ol class=\"ph-rows\">$rows</ol><p class=\"ph-foot\">Bilder und Kriterien: STV-Elementkatalog, nur für den internen Vereinsgebrauch. Erstellt mit GeTu.</p></article>"
    }
    return "<!doctype html><html lang=\"de-CH\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
        "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"><title>${esc(l.name)}</title><style>$CSS</style></head><body>$pages</body></html>"
}
