package ch.getu.app.logic

import ch.getu.api.models.Element
import ch.getu.api.models.ElementAbbreviation

// Port of apps/web/src/elementSearch.ts.

/** UI order, codes and names of the apparatus filter. */
val APPARATUS = listOf("BO", "RE", "BA", "SSB", "SR", "SP").map { it to Packet.name(it) }
fun appCode(e: Element) = e.apparatus ?: ""
/** The catalogue marks held elements with a trailing `--`; it reads like an import error, so it is not shown. */
fun cleanTitle(t: String) = t.replace(Regex("\\s*--(?=[\\s),]|$)"), "")
fun isHeld(t: String) = cleanTitle(t) != t
fun code(a: String?) = (a ?: "").uppercase()
fun appName(a: String?) = APPARATUS.find { it.first == a }?.second ?: "Ohne Gerät"

/** Lower case, umlauts and ae/oe/ue to a/o/u, ss, fractions as 1/2, punctuation to spaces, one space around. */
fun fold(s: String) =
    " " + norm(s).replace(Regex("ae|oe|ue")) { it.value.take(1) }.replace("½", " 1/2 ").replace("¼", " 1/4 ").replace("¾", " 3/4 ").replace("⅞", " 7/8 ")
        .replace(Regex("[,.:;()'’\"«»!?–-]"), " ").replace(Regex("\\s+"), " ") + " "

class Indexed(val e: Element, val ft: String, val fg: String)
fun buildIndex(els: List<Element>) = els.map { Indexed(it, fold(it.title), fold(it.groups.joinToString(" "))) }

data class Filters(val app: String = "", val sw: List<String> = emptyList(), val group: String = "", val level: String = "")
val NO_FILTERS = Filters()
/** Filter value "none" (NO_SW): matches every element without a difficulty value (SW). */
const val NO_SW = "none"

data class Exp(val from: String, val to: String)
private class Parsed(val terms: MutableList<String> = mutableListOf(), val ids: MutableList<String> = mutableListOf(), val sws: MutableList<String> = mutableListOf(), val exps: MutableList<Exp> = mutableListOf())

private fun parse(q: String, abbr: Map<String, String>): Parsed {
    val p = Parsed()
    for (t in fold(q).trim().split(" ").filter { it.isNotEmpty() }) {
        if (Regex("^#?\\d{2,4}$").matches(t)) p.ids.add(t.replace("#", ""))
        else if (Regex("^sw[4-7]$").matches(t)) { p.sws.add(t.uppercase()); p.exps.add(Exp(t, "Schwierigkeit " + t.uppercase())) }
        else if (abbr.containsKey(t)) { p.exps.add(Exp(t, abbr.getValue(t))); p.terms.add(fold(abbr.getValue(t)).trim()) }
        else p.terms.add(t)
    }
    return p
}

/** A null result drops the element. */
private fun score(x: Indexed, p: Parsed): Double? {
    val e = x.e
    var s = 0.0
    for (id in p.ids) {
        val n = e.id.toString()
        if (!n.startsWith(id)) return null
        s += if (n == id) 15 else 5
    }
    if (p.sws.isNotEmpty() && (e.difficulty ?: "") !in p.sws) return null
    for (t in p.terms) {
        s += when {
            x.ft.contains(" $t") -> 3.0
            t.length >= 3 && x.ft.contains(t) -> 1.5
            x.fg.contains(t) -> 0.5
            else -> return null
        }
    }
    if (p.terms.isNotEmpty() && x.ft.startsWith(" " + p.terms[0])) s += 2
    return s - e.title.length / 400.0
}

private val ORDER = APPARATUS.map { it.first }
private val byDefault = Comparator<Element> { a, b ->
    val ia = a.apparatus?.let { ORDER.indexOf(it) } ?: 99
    val ib = b.apparatus?.let { ORDER.indexOf(it) } ?: 99
    ia.compareTo(ib).takeIf { it != 0 } ?: (a.difficulty ?: "").compareTo(b.difficulty ?: "").takeIf { it != 0 } ?: deCompare(a.title, b.title)
}

class Result(val results: List<Element>, val counts: Map<String, Int>, val total: Int, val exps: List<Exp>)

/** Gerät (apparatus) counts ignore the Gerät and Gruppe (group) filters; the query and the other filters apply. */
fun searchElements(index: List<Indexed>, q: String, abbreviations: List<ElementAbbreviation>, f: Filters): Result {
    val p = parse(q, abbreviations.associate { it.abbr to it.expansion })
    val base = mutableListOf<Pair<Element, Double>>()
    for (x in index) {
        val s = score(x, p) ?: continue
        if (f.sw.isNotEmpty() && (x.e.difficulty ?: NO_SW) !in f.sw) continue
        if (f.level.isNotEmpty() && f.level !in x.e.levels) continue
        base.add(x.e to s)
    }
    val counts = mutableMapOf<String, Int>()
    for ((e, _) in base) counts.merge(appCode(e), 1, Int::plus)
    val hit = base.filter { (e, _) -> (f.app.isEmpty() || appCode(e) == f.app) && (f.group.isEmpty() || f.group in e.groups) }
    val ranked = p.terms.isNotEmpty() || p.ids.isNotEmpty()
    val sorted = hit.sortedWith { a, b -> (if (ranked) b.second.compareTo(a.second) else 0).takeIf { it != 0 } ?: byDefault.compare(a.first, b.first) }
    return Result(sorted.map { it.first }, counts, base.size, p.exps)
}

/** What a level tag of the STV catalogue (Swiss gymnastics federation) means: «B» Basiselement (basic element), «K1-W» Wahlelement (optional element) in K1, «K3-P» Pflichtelement (compulsory element) in K3; unknown tags give null. */
fun levelName(tag: String): String? {
    if (tag == "B") return "Basiselement"
    val m = Regex("^(K\\d)-([WP])$").find(tag) ?: return null
    return "${if (m.groupValues[2] == "W") "Wahlelement" else "Pflichtelement"} im ${m.groupValues[1]}"
}
