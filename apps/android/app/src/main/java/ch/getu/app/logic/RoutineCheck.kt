package ch.getu.app.logic

import ch.getu.api.models.Element

// Port of apps/web/src/routineCheck.ts. The rules are the STV «Weisungen Einzelgeräteturnen 2026» (STV: Swiss Gymnastics Federation; Einzelgeräteturnen: individual apparatus gymnastics). A reference like «STV Weisungen 2.11.1.5» names the section. The Weisungen are re-issued every year, so only the tables change.

val CATS = listOf("K1", "K2", "K3", "K4", "K5", "K6", "K7", "DH")

private sealed interface Format
private data class PW(val p: Int, val w: Int) : Format
private data object Pflicht : Format
private data object Kuer : Format
private data object Sprung : Format

private val FORMAT: Map<String, Map<String, Format>> = mapOf(
    "K1" to mapOf("RE" to PW(2, 2), "BO" to PW(2, 4), "SR" to Pflicht, "SP" to Pflicht, "BA" to Pflicht),
    "K2" to mapOf("RE" to PW(2, 3), "BO" to PW(2, 4), "SR" to Pflicht, "SP" to Pflicht, "BA" to Pflicht),
    "K3" to mapOf("RE" to PW(2, 3), "BO" to PW(2, 4), "SR" to Pflicht, "SP" to Pflicht, "BA" to PW(2, 3)),
    "K4" to mapOf("RE" to PW(2, 3), "BO" to PW(2, 4), "SR" to PW(2, 3), "SP" to Pflicht, "BA" to PW(2, 3)),
    "K5" to mapOf("RE" to Kuer, "BO" to Kuer, "SR" to Kuer, "SP" to Sprung, "BA" to Kuer),
    "K6" to mapOf("RE" to Kuer, "BO" to Kuer, "SR" to Kuer, "SP" to Sprung, "BA" to Kuer),
    "K7" to mapOf("RE" to Kuer, "BO" to Kuer, "SR" to Kuer, "SP" to Sprung, "BA" to Kuer),
    "DH" to mapOf("RE" to Kuer, "BO" to Kuer, "SR" to Kuer, "SP" to Sprung, "BA" to Kuer),
)

private class Fixed(val n: Int, val sw: Int)
private class Range(val n: Int, val min: Int, val max: Int)
private class KuerRule(val fixed: Fixed?, val range: Range, val dismountMin: Int)

// STV Weisungen 3.1.1. Kür (free routine): at least 6 different elements; fixed = exactly this SW (Schwierigkeitswert, difficulty value), range = SW within min..max, dismountMin = SW of the Abgang (dismount).
private val KUER = mapOf(
    "K5" to KuerRule(Fixed(2, 5), Range(4, 4, 7), 5),
    "K6" to KuerRule(Fixed(2, 6), Range(4, 5, 7), 6),
    "K7" to KuerRule(Fixed(2, 7), Range(4, 6, 7), 7),
    "DH" to KuerRule(null, Range(6, 5, 7), 5),
)
private const val KUER_MIN_ELEMENTS = 6
private val DISMOUNT_FREE = setOf("BO")
// Assumption, not stated in the Weisungen and the same as `apps/web/src/routineCheck.ts`: the Abgang (dismount) is the last element and one of the 6 counted ones.
private const val DISMOUNT_IS_ONE_OF_THE_SIX = true

// STV Weisungen 3.1.2. Sprung (vault), K5-K7, D/H (Damen/Herren, women and men): two different jumps, one per slot.
private val SPRUNG = mapOf(
    "K5" to listOf(5..5, 5..7), "K6" to listOf(6..6, 6..7), "K7" to listOf(7..7, 7..7), "DH" to listOf(5..7, 5..7),
)

// STV Weisungen 3.1.1. Gerätespezifische Anforderungen (apparatus-specific requirements): heuristics on the element title, as in `apps/web/src/routineCheck.ts`.
private class Req(val label: String, val test: ((Element) -> Boolean)? = null, val rotations: Int? = null, val manual: Boolean = false)
private val APPARATUS_REQ = mapOf(
    "BO" to listOf(
        Req("1 Element zum oder durch den Handstand (I-Pose)", { Regex("handstand", RegexOption.IGNORE_CASE).containsMatchIn(it.title) }),
        Req("2 Elemente mit unterschiedlicher Rotation (mind. 2 von 3)", rotations = 2),
    ),
    "BA" to listOf(Req("1 Halteelement (2 Sekunden, im Titel «--»)", { it.title.contains("--") })),
    "RE" to listOf(Req("Nur Hochreck: mind. 1 Schwungelement durch den Hang", manual = true)),
)
private val ROTATION = listOf(
    "sw" to Regex("seitwärts|\\bRad\\b", RegexOption.IGNORE_CASE),
    "rw" to Regex("rückwärts|Flick", RegexOption.IGNORE_CASE),
    "vw" to Regex("vorwärts", RegexOption.IGNORE_CASE),
)

// STV Weisungen 2.11.1.5 and 2.11.1.6: Leer- und Zwischenschwünge (swing elements), only for Reck, Barren and Schaukelringe: a reminder.
fun swingRule(cat: String, app: String): String? {
    if (app !in listOf("RE", "BA", "SR")) return null
    if (cat in listOf("K1", "K2", "K3")) return "Leer- und Zwischenschwünge erlaubt."
    if (cat == "K4") return if (app == "SR") "Höchstens 1 Leerschwung (auch im Sturzhang), keine Zwischenschwünge." else "Leer- und Zwischenschwünge frei."
    val leer = mapOf("RE" to "Höchstens 1 Leerschwung", "SR" to "Höchstens 1 Leerschwung (auch im Sturzhang)", "BA" to "Höchstens 2 Leerschwünge, nicht nacheinander").getValue(app)
    return "$leer, keine Zwischenschwünge."
}

// STV Weisungen 2.11.2.7, 2.11.2.8 and 2.11.3.4: deductions in points.
private const val MISSING_ELEMENT = 1.20
private const val SW_STEP = 0.30
private const val BASIS_COUNTED = 1.20
private const val MISSING_REQ = 0.30
private const val NO_DISMOUNT = 1.20
private const val DISMOUNT_SW_STEP = 0.30
private const val SPRUNG_WRONG = 3.00
private const val SPRUNG_SAME = 3.00

enum class Status { ok, miss, check, info }
data class Check(val section: String, val label: String, val status: Status, val deduction: Double? = null, val text: String = label)
data class RoutineCheck(val format: String, val checks: List<Check>, val totalDeduction: Double)

private fun sw(e: Element) = e.difficulty?.drop(2)?.toInt() ?: 0
private fun app(e: Element) = e.apparatus

/** `ids` are the list's element ids in order. shortcut: ids missing from `elements` are skipped silently, upgrade when the user must see a missing element. */
fun checkRoutine(app: String, cat: String, ids: List<Int>, elements: Map<Int, Element>): RoutineCheck {
    val list = ids.mapNotNull { elements[it] }
    val checks = mutableListOf<Check>()
    fun ok(text: String, section: String, label: String = text) { checks.add(Check(section, label, Status.ok, null, text)) }
    fun bad(label: String, section: String, deduction: Double = 0.0, text: String = label) { checks.add(Check(section, label, Status.miss, deduction, text)) }
    fun ask(label: String, section: String, text: String = label) { checks.add(Check(section, label, Status.check, null, text)) }
    fun done(format: String) = RoutineCheck(format, checks, Math.round(checks.sumOf { it.deduction ?: 0.0 } * 100) / 100.0)
    val fmt = FORMAT[cat]?.get(app)

    // Elements of another apparatus and repeated elements never count (STV Weisungen 2.11.1.3).
    val seen = mutableSetOf<Int>()
    val own = list.filter { app(it) == app && seen.add(it.id) }
    val foreign = list.count { app(it) != app }
    val dup = list.count { app(it) == app } - own.size
    if (foreign > 0) bad("$foreign Element(e) von einem anderen Gerät zählen nicht", "2.3")
    if (dup > 0) bad("$dup Element(e) doppelt: Wiederholungen zählen nicht für die Anforderung", "2.11.1.3")

    if (fmt == null) {
        checks.add(Check("2.3", "${Packet.name(app)} ist in den EGT-Weisungen für ${CAT_LABEL[cat]} nicht geregelt", Status.info, null, if (app == "SSB") "Schulstufenbarren kommt im Einzelgeräteturnen nicht vor." else ""))
        return done("Nicht geregelt")
    }
    if (app == "BA") ask("Barren turnen nur Turner (Turnerinnen: 4-Kampf ohne Barren)", "2.1")

    if (fmt is Pflicht) {
        checks.add(Check("2.3", "Pflichtübung: Ablauf ist im Wettkampfprogramm ${CAT_LABEL[cat]} vorgegeben", Status.info, null, "Keine Elementwahl. Liste dient nur als Gedankenstütze."))
        return done("Pflichtübung")
    }

    if (fmt is PW) { // K1-4: «xP/yW» (x compulsory and y optional elements)
        val pCode = "$cat-P"
        val wCode = "$cat-W"
        var nP = 0
        var nW = 0
        var off = 0
        for (e in own) if (pCode in e.levels) nP++ else if (wCode in e.levels) nW++ else off++
        if (nP >= fmt.p) ok("${fmt.p} Pflichtelemente ($pCode)", "2.3") else bad("Pflichtelemente: $nP von ${fmt.p}", "2.11.2.7", (fmt.p - nP) * MISSING_ELEMENT)
        if (nW >= fmt.w) ok("${fmt.w} Wahlelemente ($wCode)", "2.3") else bad("Wahlelemente: $nW von ${fmt.w}", "2.11.2.7", (fmt.w - nW) * MISSING_ELEMENT)
        if (off > 0) bad("$off Element(e) stehen nicht im Programm $cat und zählen nicht", "2.3")
        ask("Ausgang entspricht der Kategorie und steht im Wettkampfprogramm", "2.11.2.8", "Sonst 0.30 Pt, ohne Ausgang 1.20 Pt.")
        swingRule(cat, app)?.let { ask(it, "2.11.1.5, 2.11.1.6") }
        return done("${fmt.p} Pflicht- und ${fmt.w} Wahlelemente aus dem Wettkampfprogramm $cat")
    }

    if (fmt is Sprung) { // K5 and up: two different jumps
        val slots = SPRUNG.getValue(cat)
        val jumps = list.filter { app(it) == "SP" }
        fun fits(e: Element, s: IntRange) = sw(e) in s
        val desc = slots.joinToString(" + ") { if (it.first == it.last) "SW${it.first}" else "SW${it.first}–${it.last}" }
        if (jumps.size != 2) bad("Genau 2 Sprünge nötig, in der Liste: ${jumps.size}", "3.1.2")
        else {
            val (a, b) = jumps
            fun m(x: Element, s: IntRange) = if (fits(x, s)) 0 else 1
            val miss = minOf(m(a, slots[0]) + m(b, slots[1]), m(a, slots[1]) + m(b, slots[0]))
            if (miss == 0) ok("Schwierigkeit: $desc", "3.1.2") else bad("Schwierigkeit verlangt $desc, $miss Sprung passt nicht", "2.11.3.4", miss * SPRUNG_WRONG)
            if (a.id != b.id) ok("Zwei verschiedene Sprünge", "3.1.2") else bad("Beide Sprünge gleich", "2.11.3.4", SPRUNG_SAME)
        }
        ask(if (cat == "K6" || cat == "K7") "Gewertet wird der Durchschnitt beider Sprünge" else "Gewertet wird der bessere Sprung", "2.11.3.4")
        return done("2 verschiedene Sprünge ($desc)")
    }

    /* ---- Kür K5-K7, D/H ---- */
    val rule = KUER.getValue(cat)
    val basis = own.filter { "B" in it.levels || it.difficulty == null }
    val counted = own.filter { e -> basis.none { it === e } }
    if (basis.isNotEmpty()) bad("${basis.size} Basiselement(e) ohne SW zählen nicht als Anforderung", "3.1.1", basis.size * BASIS_COUNTED, basis.joinToString(", ") { it.title })

    var pool = counted.toList()
    if (!DISMOUNT_IS_ONE_OF_THE_SIX && pool.isNotEmpty()) pool = pool.dropLast(1)
    val need = KUER_MIN_ELEMENTS
    if (pool.size >= need) ok("Mindestens $need verschiedene Elemente mit SW (${pool.size})", "3.1.1") else bad("Elemente mit SW: ${pool.size} von $need", "2.11.2.7", (need - pool.size) * MISSING_ELEMENT)

    // Fill the fixed slots with the closest SW, then the range slots with the highest remaining; every SW step away costs SW_STEP.
    var rest = pool.toList()
    val fmtParts = mutableListOf<String>()
    rule.fixed?.let { f ->
        rest = rest.sortedBy { Math.abs(sw(it) - f.sw) }
        val fx = rest.take(f.n)
        rest = rest.drop(f.n)
        val dev = fx.sumOf { Math.abs(sw(it) - f.sw) }
        val lbl = "${f.n}× SW${f.sw}"
        fmtParts.add(lbl)
        if (dev == 0 && fx.size == f.n) ok(lbl, "3.1.1")
        else bad("$lbl: ${fx.joinToString(", ") { it.difficulty ?: "" }}", "2.11.2.7", dev * SW_STEP, "Je SW daneben 0.30 Pt; fehlende Elemente siehe oben.")
    }
    rest = rest.sortedByDescending { sw(it) }
    val r = rule.range
    val rg = rest.take(r.n)
    val devR = rg.sumOf { Math.max(0, r.min - sw(it)) + Math.max(0, sw(it) - r.max) }
    val lblR = "${r.n}× SW${r.min}–${r.max}"
    fmtParts.add(lblR)
    if (devR == 0 && rg.size == r.n) ok(lblR, "3.1.1")
    else bad(lblR + if (devR > 0) ": zu leichte Elemente werden aufgestuft" else ": zu wenige Elemente", "2.11.2.7", devR * SW_STEP)

    // Abgang (dismount) = last element of the list.
    val last = list.lastOrNull()
    fmtParts.add("Abgang mind. SW${rule.dismountMin}")
    if (app in DISMOUNT_FREE) ok("Boden: letztes Element und Schlusspose frei", "3.1.1")
    else if (last == null || basis.any { it === last } || app(last) != app) bad("Kein gültiger Abgang (letztes Element)", "2.11.2.8", NO_DISMOUNT)
    else if (sw(last) < rule.dismountMin) bad("Abgang ${last.difficulty}, verlangt mind. SW${rule.dismountMin}", "2.11.2.8", (rule.dismountMin - sw(last)) * DISMOUNT_SW_STEP)
    else ok("Abgang ${last.difficulty} (mind. SW${rule.dismountMin})", "3.1.1")

    // Bewegungsvielfalt (variety of movement): the app only has the Elementgruppe (element group).
    val groups = counted.flatMap { it.groups }.toSet()
    if (groups.size >= 2) ok("Elemente aus ${groups.size} verschiedenen Elementgruppen", "3.1.1") else ask("Elemente aus verschiedenen Strukturgruppen wählen (Bewegungsvielfalt)", "3.1.1")

    // Apparatus-specific requirements (STV Weisungen 3.1.1), each element used at most once.
    val used = mutableSetOf<Int>()
    fun rotOf(e: Element) = ROTATION.firstOrNull { it.second.containsMatchIn(e.title) }?.first
    for (req in APPARATUS_REQ[app].orEmpty()) {
        if (req.manual) { ask(req.label, "3.1.1"); continue }
        if (req.rotations != null) {
            val rot = LinkedHashMap<String, Element>()
            for (e in counted) {
                val k = if (e.id in used) null else rotOf(e)
                if (k != null && k !in rot) rot[k] = e
            }
            rot.values.forEach { used.add(it.id) }
            val keys = rot.keys.toList()
            if (keys.size >= req.rotations) ok(req.label + ": " + keys.joinToString(", "), "3.1.1", req.label + ": " + keys.joinToString(", ") + ". Geschätzt aus den Titeln.")
            else bad(req.label, "2.11.2.7", MISSING_REQ, "Gefunden: " + keys.joinToString(", ").ifEmpty { "keine" } + ". Geschätzt aus den Titeln.")
            continue
        }
        // Prefer an element without a rotation, so it stays free for the rotation requirement.
        val cand = counted.filter { it.id !in used && req.test!!(it) }.sortedBy { if (rotOf(it) != null) 1 else 0 }
        if (cand.isNotEmpty()) { used.add(cand[0].id); ok(req.label, "3.1.1") } else bad(req.label, "2.11.2.7", MISSING_REQ)
    }

    swingRule(cat, app)?.let { ask(it, "2.11.1.5, 2.11.1.6") }
    return done("Kür: " + fmtParts.joinToString(", "))
}
