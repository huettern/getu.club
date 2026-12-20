import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/RoutineCheck.kt (itself apps/web/src/routineCheck.ts). Rules: STV «Weisungen Einzelgeräteturnen 2026», cited as «STV Weisungen 2.11.1.5». Re-issued every year: edit the tables only.
// Terms: Kür is the freely composed routine (K5 to K7, D/H); SW is the Schwierigkeitswert, the difficulty value (SW5 = 5); Abgang is the dismount.

let CATS = ["K1", "K2", "K3", "K4", "K5", "K6", "K7", "DH"]

private enum Format { case pw(Int, Int), pflicht, kuer, sprung }

private let FORMAT: [String: [String: Format]] = [
    "K1": ["RE": .pw(2, 2), "BO": .pw(2, 4), "SR": .pflicht, "SP": .pflicht, "BA": .pflicht],
    "K2": ["RE": .pw(2, 3), "BO": .pw(2, 4), "SR": .pflicht, "SP": .pflicht, "BA": .pflicht],
    "K3": ["RE": .pw(2, 3), "BO": .pw(2, 4), "SR": .pflicht, "SP": .pflicht, "BA": .pw(2, 3)],
    "K4": ["RE": .pw(2, 3), "BO": .pw(2, 4), "SR": .pw(2, 3), "SP": .pflicht, "BA": .pw(2, 3)],
    "K5": ["RE": .kuer, "BO": .kuer, "SR": .kuer, "SP": .sprung, "BA": .kuer],
    "K6": ["RE": .kuer, "BO": .kuer, "SR": .kuer, "SP": .sprung, "BA": .kuer],
    "K7": ["RE": .kuer, "BO": .kuer, "SR": .kuer, "SP": .sprung, "BA": .kuer],
    "DH": ["RE": .kuer, "BO": .kuer, "SR": .kuer, "SP": .sprung, "BA": .kuer],
]

private struct Fixed { let n: Int; let sw: Int }
private struct Range_ { let n: Int; let min: Int; let max: Int }
private struct KuerRule { let fixed: Fixed?; let range: Range_; let dismountMin: Int }

// STV Weisungen 3.1.1: a Kür has at least 6 different elements. `fixed` is n elements at exactly `sw`, `range` is n elements with SW from `min` to `max`, `dismountMin` is the lowest SW of the Abgang.
private let KUER: [String: KuerRule] = [
    "K5": KuerRule(fixed: Fixed(n: 2, sw: 5), range: Range_(n: 4, min: 4, max: 7), dismountMin: 5),
    "K6": KuerRule(fixed: Fixed(n: 2, sw: 6), range: Range_(n: 4, min: 5, max: 7), dismountMin: 6),
    "K7": KuerRule(fixed: Fixed(n: 2, sw: 7), range: Range_(n: 4, min: 6, max: 7), dismountMin: 7),
    "DH": KuerRule(fixed: nil, range: Range_(n: 6, min: 5, max: 7), dismountMin: 5),
]
private let KUER_MIN_ELEMENTS = 6
private let DISMOUNT_FREE: Set<String> = ["BO"]
// Assumption, as in apps/web/src/routineCheck.ts: the Abgang is the last element and one of the six counted elements.
private let DISMOUNT_IS_ONE_OF_THE_SIX = true

// STV Weisungen 3.1.2: Sprung (vault) in K5 to K7 and D/H needs two different jumps, one per slot.
private let SPRUNG: [String: [ClosedRange<Int>]] = ["K5": [5...5, 5...7], "K6": [6...6, 6...7], "K7": [7...7, 7...7], "DH": [5...7, 5...7]]

// STV Weisungen 3.1.1, apparatus-specific requirements, guessed from the element titles as in apps/web/src/routineCheck.ts.
private struct Req: Sendable { let label: String; var test: (@Sendable (CatElement) -> Bool)? = nil; var rotations: Int? = nil; var manual = false }
private let APPARATUS_REQ: [String: [Req]] = [
    "BO": [
        Req(label: "1 Element zum oder durch den Handstand (I-Pose)", test: { $0.title.range(of: "handstand", options: .caseInsensitive) != nil }),
        Req(label: "2 Elemente mit unterschiedlicher Rotation (mind. 2 von 3)", rotations: 2),
    ],
    "BA": [Req(label: "1 Halteelement (2 Sekunden, im Titel «--»)", test: { $0.title.contains("--") })],
    "RE": [Req(label: "Nur Hochreck: mind. 1 Schwungelement durch den Hang", manual: true)],
]
private let ROTATION: [(String, String)] = [("sw", "seitwärts|\\bRad\\b"), ("rw", "rückwärts|Flick"), ("vw", "vorwärts")]

// STV Weisungen 2.11.1.5 and 2.11.1.6: empty and in-between swings. Only Reck (high bar), Barren (parallel bars) and Schaukelringe (rings) get a reminder.
func swingRule(_ cat: String, _ app: String) -> String? {
    if !["RE", "BA", "SR"].contains(app) { return nil }
    if ["K1", "K2", "K3"].contains(cat) { return "Leer- und Zwischenschwünge erlaubt." }
    if cat == "K4" { return app == "SR" ? "Höchstens 1 Leerschwung (auch im Sturzhang), keine Zwischenschwünge." : "Leer- und Zwischenschwünge frei." }
    let leer = ["RE": "Höchstens 1 Leerschwung", "SR": "Höchstens 1 Leerschwung (auch im Sturzhang)", "BA": "Höchstens 2 Leerschwünge, nicht nacheinander"][app]!
    return "\(leer), keine Zwischenschwünge."
}

// Deductions in points, STV Weisungen 2.11.2.7, 2.11.2.8 and 2.11.3.4.
private let MISSING_ELEMENT = 1.20
private let SW_STEP = 0.30
private let BASIS_COUNTED = 1.20
private let MISSING_REQ = 0.30
private let NO_DISMOUNT = 1.20
private let DISMOUNT_SW_STEP = 0.30
private let SPRUNG_WRONG = 3.00
private let SPRUNG_SAME = 3.00

enum Status { case ok, miss, check, info }
struct Check: Equatable { var section: String; var label: String; var status: Status; var deduction: Double? = nil; var text: String }
struct RoutineCheck: Equatable { var format: String; var checks: [Check]; var totalDeduction: Double }

private func swOf(_ e: CatElement) -> Int { e.difficulty.flatMap { Int($0.dropFirst(2)) } ?? 0 }

/// The sort must keep equal keys in order; Swift's `sort` does not promise that.
private func stableSorted<T>(_ a: [T], by key: (T) -> Int, descending: Bool = false) -> [T] {
    a.enumerated().sorted { x, y in
        let (kx, ky) = (key(x.element), key(y.element))
        return kx == ky ? x.offset < y.offset : (descending ? kx > ky : kx < ky)
    }.map(\.element)
}

/// `ids` are the list's element ids in order; ids missing from `elements` are skipped, as in apps/web/src/routineCheck.ts.
func checkRoutine(_ app: String, _ cat: String, _ ids: [Int], _ elements: [Int: CatElement]) -> RoutineCheck {
    let list = ids.compactMap { elements[$0] }
    var checks: [Check] = []
    func ok(_ text: String, _ section: String, _ label: String? = nil) { checks.append(Check(section: section, label: label ?? text, status: .ok, deduction: nil, text: text)) }
    func bad(_ label: String, _ section: String, _ deduction: Double = 0.0, _ text: String? = nil) { checks.append(Check(section: section, label: label, status: .miss, deduction: deduction, text: text ?? label)) }
    func ask(_ label: String, _ section: String, _ text: String? = nil) { checks.append(Check(section: section, label: label, status: .check, deduction: nil, text: text ?? label)) }
    func done(_ format: String) -> RoutineCheck { RoutineCheck(format: format, checks: checks, totalDeduction: (checks.reduce(0.0) { $0 + ($1.deduction ?? 0) } * 100).rounded() / 100) }
    let fmt = FORMAT[cat]?[app]

    // Elements of another apparatus and repeated elements never count (STV Weisungen 2.11.1.3).
    var seen = Set<Int>()
    let own = list.filter { appCode($0) == app && seen.insert($0.id).inserted }
    let foreign = list.filter { appCode($0) != app }.count
    let dup = list.filter { appCode($0) == app }.count - own.count
    if foreign > 0 { bad("\(foreign) Element(e) von einem anderen Gerät zählen nicht", "2.3") }
    if dup > 0 { bad("\(dup) Element(e) doppelt: Wiederholungen zählen nicht für die Anforderung", "2.11.1.3") }

    guard let fmt else {
        checks.append(Check(section: "2.3", label: "\(resourceName(app) ?? app) ist in den EGT-Weisungen für \(CAT_LABEL[cat] ?? cat) nicht geregelt", status: .info, deduction: nil, text: app == "SSB" ? "Schulstufenbarren kommt im Einzelgeräteturnen nicht vor." : ""))
        return done("Nicht geregelt")
    }
    if app == "BA" { ask("Barren turnen nur Turner (Turnerinnen: 4-Kampf ohne Barren)", "2.1") }

    if case .pflicht = fmt {
        checks.append(Check(section: "2.3", label: "Pflichtübung: Ablauf ist im Wettkampfprogramm \(CAT_LABEL[cat] ?? cat) vorgegeben", status: .info, deduction: nil, text: "Keine Elementwahl. Liste dient nur als Gedankenstütze."))
        return done("Pflichtübung")
    }

    if case .pw(let p, let w) = fmt { // K1 to K4: «xP/yW» means x Pflichtelemente and y Wahlelemente.
        let pCode = "\(cat)-P", wCode = "\(cat)-W"
        var nP = 0, nW = 0, off = 0
        for e in own { if e.levels.contains(pCode) { nP += 1 } else if e.levels.contains(wCode) { nW += 1 } else { off += 1 } }
        if nP >= p { ok("\(p) Pflichtelemente (\(pCode))", "2.3") } else { bad("Pflichtelemente: \(nP) von \(p)", "2.11.2.7", Double(p - nP) * MISSING_ELEMENT) }
        if nW >= w { ok("\(w) Wahlelemente (\(wCode))", "2.3") } else { bad("Wahlelemente: \(nW) von \(w)", "2.11.2.7", Double(w - nW) * MISSING_ELEMENT) }
        if off > 0 { bad("\(off) Element(e) stehen nicht im Programm \(cat) und zählen nicht", "2.3") }
        ask("Ausgang entspricht der Kategorie und steht im Wettkampfprogramm", "2.11.2.8", "Sonst 0.30 Pt, ohne Ausgang 1.20 Pt.")
        if let s = swingRule(cat, app) { ask(s, "2.11.1.5, 2.11.1.6") }
        return done("\(p) Pflicht- und \(w) Wahlelemente aus dem Wettkampfprogramm \(cat)")
    }

    if case .sprung = fmt { // Sprung in K5 to K7 and D/H: two different jumps.
        let slots = SPRUNG[cat]!
        let jumps = list.filter { appCode($0) == "SP" }
        let desc = slots.map { $0.lowerBound == $0.upperBound ? "SW\($0.lowerBound)" : "SW\($0.lowerBound)–\($0.upperBound)" }.joined(separator: " + ")
        if jumps.count != 2 { bad("Genau 2 Sprünge nötig, in der Liste: \(jumps.count)", "3.1.2") }
        else {
            let a = jumps[0], b = jumps[1]
            func m(_ x: CatElement, _ s: ClosedRange<Int>) -> Int { s.contains(swOf(x)) ? 0 : 1 }
            let miss = min(m(a, slots[0]) + m(b, slots[1]), m(a, slots[1]) + m(b, slots[0]))
            if miss == 0 { ok("Schwierigkeit: \(desc)", "3.1.2") } else { bad("Schwierigkeit verlangt \(desc), \(miss) Sprung passt nicht", "2.11.3.4", Double(miss) * SPRUNG_WRONG) }
            if a.id != b.id { ok("Zwei verschiedene Sprünge", "3.1.2") } else { bad("Beide Sprünge gleich", "2.11.3.4", SPRUNG_SAME) }
        }
        ask(cat == "K6" || cat == "K7" ? "Gewertet wird der Durchschnitt beider Sprünge" : "Gewertet wird der bessere Sprung", "2.11.3.4")
        return done("2 verschiedene Sprünge (\(desc))")
    }

    /* ---- Kür K5-K7, D/H ---- */
    let rule = KUER[cat]!
    let basis = own.filter { $0.levels.contains("B") || $0.difficulty == nil }
    let basisIds = Set(basis.map(\.id))
    let counted = own.filter { !basisIds.contains($0.id) }
    if !basis.isEmpty { bad("\(basis.count) Basiselement(e) ohne SW zählen nicht als Anforderung", "3.1.1", Double(basis.count) * BASIS_COUNTED, basis.map(\.title).joined(separator: ", ")) }

    var pool = counted
    if !DISMOUNT_IS_ONE_OF_THE_SIX && !pool.isEmpty { pool.removeLast() }
    let need = KUER_MIN_ELEMENTS
    if pool.count >= need { ok("Mindestens \(need) verschiedene Elemente mit SW (\(pool.count))", "3.1.1") } else { bad("Elemente mit SW: \(pool.count) von \(need)", "2.11.2.7", Double(need - pool.count) * MISSING_ELEMENT) }

    // Fill the fixed slots with the closest SW, then the range slots with the highest remaining; every SW step away costs SW_STEP.
    var rest = pool
    var fmtParts: [String] = []
    if let f = rule.fixed {
        rest = stableSorted(rest) { abs(swOf($0) - f.sw) }
        let fx = Array(rest.prefix(f.n))
        rest = Array(rest.dropFirst(f.n))
        let dev = fx.reduce(0) { $0 + abs(swOf($1) - f.sw) }
        let lbl = "\(f.n)× SW\(f.sw)"
        fmtParts.append(lbl)
        if dev == 0 && fx.count == f.n { ok(lbl, "3.1.1") }
        else { bad("\(lbl): \(fx.map { $0.difficulty ?? "" }.joined(separator: ", "))", "2.11.2.7", Double(dev) * SW_STEP, "Je SW daneben 0.30 Pt; fehlende Elemente siehe oben.") }
    }
    rest = stableSorted(rest, by: swOf, descending: true)
    let r = rule.range
    let rg = Array(rest.prefix(r.n))
    let devR = rg.reduce(0) { $0 + max(0, r.min - swOf($1)) + max(0, swOf($1) - r.max) }
    let lblR = "\(r.n)× SW\(r.min)–\(r.max)"
    fmtParts.append(lblR)
    if devR == 0 && rg.count == r.n { ok(lblR, "3.1.1") }
    else { bad(lblR + (devR > 0 ? ": zu leichte Elemente werden aufgestuft" : ": zu wenige Elemente"), "2.11.2.7", Double(devR) * SW_STEP) }

    // The Abgang (dismount) is the last element of the list.
    let last = list.last
    fmtParts.append("Abgang mind. SW\(rule.dismountMin)")
    if DISMOUNT_FREE.contains(app) { ok("Boden: letztes Element und Schlusspose frei", "3.1.1") }
    else if let last, !basisIds.contains(last.id), appCode(last) == app {
        if swOf(last) < rule.dismountMin { bad("Abgang \(last.difficulty ?? ""), verlangt mind. SW\(rule.dismountMin)", "2.11.2.8", Double(rule.dismountMin - swOf(last)) * DISMOUNT_SW_STEP) }
        else { ok("Abgang \(last.difficulty ?? "") (mind. SW\(rule.dismountMin))", "3.1.1") }
    } else { bad("Kein gültiger Abgang (letztes Element)", "2.11.2.8", NO_DISMOUNT) }

    // Movement variety only counts the element groups (Elementgruppe) of the counted elements: two or more groups pass, anything less is left to a person to check.
    let groups = Set(counted.flatMap(\.groups))
    if groups.count >= 2 { ok("Elemente aus \(groups.count) verschiedenen Elementgruppen", "3.1.1") } else { ask("Elemente aus verschiedenen Strukturgruppen wählen (Bewegungsvielfalt)", "3.1.1") }

    // Apparatus-specific requirements (STV Weisungen 3.1.1); each element counts for one requirement only.
    var used = Set<Int>()
    func rotOf(_ e: CatElement) -> String? { ROTATION.first { e.title.range(of: $0.1, options: [.regularExpression, .caseInsensitive]) != nil }?.0 }
    for req in APPARATUS_REQ[app] ?? [] {
        if req.manual { ask(req.label, "3.1.1"); continue }
        if let need = req.rotations {
            var rot: [(String, CatElement)] = [] // Keep the order in which the rotations are found.
            for e in counted {
                let k = used.contains(e.id) ? nil : rotOf(e)
                if let k, !rot.contains(where: { $0.0 == k }) { rot.append((k, e)) }
            }
            rot.forEach { used.insert($0.1.id) }
            let keys = rot.map(\.0)
            if keys.count >= need { ok(req.label + ": " + keys.joined(separator: ", "), "3.1.1", req.label + ": " + keys.joined(separator: ", ") + ". Geschätzt aus den Titeln.") }
            else { bad(req.label, "2.11.2.7", MISSING_REQ, "Gefunden: " + (keys.isEmpty ? "keine" : keys.joined(separator: ", ")) + ". Geschätzt aus den Titeln.") }
            continue
        }
        // prefer an element without a rotation, so it stays free for the rotation requirement
        let cand = stableSorted(counted.filter { !used.contains($0.id) && req.test!($0) }) { rotOf($0) != nil ? 1 : 0 }
        if let c = cand.first { used.insert(c.id); ok(req.label, "3.1.1") } else { bad(req.label, "2.11.2.7", MISSING_REQ) }
    }

    if let s = swingRule(cat, app) { ask(s, "2.11.1.5, 2.11.1.6") }
    return done("Kür: " + fmtParts.joined(separator: ", "))
}
