import type { ResourceCode, Element } from './api'

/* =========================================================================
   RULES: STV «Weisungen Einzelgeräteturnen 2026» (weisungen.pdf, repo root,
   not tracked). Section numbers after «STV Weisungen» refer to that document.
   It is re-issued every year, so compare the tables below with the new PDF.
   The code below the tables is generic.
   ========================================================================= */

// The 8 categories a routine can be performed in (STV Weisungen 2.2). "DH" = Kategorie Damen/Herren,
// the adult category (minimum age: Turnerinnen 22, Turner 25, STV Weisungen 2.4).
export const CATS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'DH'] as const
export type Cat = (typeof CATS)[number]
const CAT_LABEL: Record<Cat, string> = { K1: 'K1', K2: 'K2', K3: 'K3', K4: 'K4', K5: 'K5', K6: 'K6', K7: 'K7', DH: 'K D/H' }
const NAME: Record<ResourceCode, string> = { BO: 'Boden', RE: 'Reck', BA: 'Barren', SSB: 'Schulstufenbarren', SR: 'Schaukelringe', SP: 'Sprung' }

type Format = { p: number; w: number } | 'pflicht' | 'kuer' | 'sprung'

// What is performed per category and apparatus (STV Weisungen 2.3).
//   {p:2, w:4}  K1–4 «2P/4W»: 2 Pflicht (compulsory) and 4 Wahl (optional) elements from
//               the Wettkampfprogramm of that category. Matched by the catalogue level
//               codes "<cat>-P" / "<cat>-W" (e.g. "K4-W").
//   "pflicht"   the whole routine is a fixed Pflichtübung: nothing to choose or check.
//   "kuer"      free routine (Kür, «6 Kür»), rules in KUER below.
//   "sprung"    two free vaults («2 Kür»), rules in SPRUNG below.
//   A missing key means the apparatus is not part of the Weisungen for that category.
//   Only Turner perform the Barren (Turnerinnen do the 4-Kampf without it) (STV Weisungen 2.1, 2.3).
//   The Schulstufenbarren (SSB) is not in the Einzelgeräteturnen Weisungen at all.
export const FORMAT: Record<Cat, Partial<Record<ResourceCode, Format>>> = {
  K1: { RE: { p: 2, w: 2 }, BO: { p: 2, w: 4 }, SR: 'pflicht', SP: 'pflicht', BA: 'pflicht' },
  K2: { RE: { p: 2, w: 3 }, BO: { p: 2, w: 4 }, SR: 'pflicht', SP: 'pflicht', BA: 'pflicht' },
  K3: { RE: { p: 2, w: 3 }, BO: { p: 2, w: 4 }, SR: 'pflicht', SP: 'pflicht', BA: { p: 2, w: 3 } },
  K4: { RE: { p: 2, w: 3 }, BO: { p: 2, w: 4 }, SR: { p: 2, w: 3 }, SP: 'pflicht', BA: { p: 2, w: 3 } },
  K5: { RE: 'kuer', BO: 'kuer', SR: 'kuer', SP: 'sprung', BA: 'kuer' },
  K6: { RE: 'kuer', BO: 'kuer', SR: 'kuer', SP: 'sprung', BA: 'kuer' },
  K7: { RE: 'kuer', BO: 'kuer', SR: 'kuer', SP: 'sprung', BA: 'kuer' },
  DH: { RE: 'kuer', BO: 'kuer', SR: 'kuer', SP: 'sprung', BA: 'kuer' },
}

// Kür composition (STV Weisungen 3.1.1): at least 6 different elements.
//   fixed: n elements with exactly this SW («2x SW 5»). SW is the difficulty value (Schwierigkeitswert).
//          Too high or too low costs 0.30 points per SW step (STV Weisungen 2.11.2.7).
//   range: n elements with SW in [min..max] («4x SW 4-7»). Too low means «aufgestuft» (moved up), 0.30 points per SW step.
//   dismountMin: the Abgang (dismount, the final element) needs at least this SW («Abgang mind. SW 5»).
export const KUER: Partial<Record<Cat, { fixed: { n: number; sw: number } | null; range: { n: number; min: number; max: number }; dismountMin: number }>> = {
  K5: { fixed: { n: 2, sw: 5 }, range: { n: 4, min: 4, max: 7 }, dismountMin: 5 },
  K6: { fixed: { n: 2, sw: 6 }, range: { n: 4, min: 5, max: 7 }, dismountMin: 6 },
  K7: { fixed: { n: 2, sw: 7 }, range: { n: 4, min: 6, max: 7 }, dismountMin: 7 },
  DH: { fixed: null, range: { n: 6, min: 5, max: 7 }, dismountMin: 5 },
}
export const KUER_MIN_ELEMENTS = 6
// Boden exception (STV Weisungen 3.1.1): the last element and the final pose are free, so there is no dismount check.
export const DISMOUNT_FREE: Partial<Record<ResourceCode, boolean>> = { BO: true }
// Assumption, not stated in the Weisungen: the Abgang is the last element and counts as one of the 6.
// If it must come on top of the 6, set this to false: the check then asks for 6 elements before the last one.
export const DISMOUNT_IS_ONE_OF_THE_SIX = true

// Vault K5–K7 and D/H (STV Weisungen 3.1.2): two different jumps, one per slot, in any order.
// The vault for K1–4 is a Pflichtübung, see FORMAT.
export const SPRUNG: Partial<Record<Cat, { min: number; max: number }[]>> = {
  K5: [{ min: 5, max: 5 }, { min: 5, max: 7 }],
  K6: [{ min: 6, max: 6 }, { min: 6, max: 7 }],
  K7: [{ min: 7, max: 7 }, { min: 7, max: 7 }],
  DH: [{ min: 5, max: 7 }, { min: 5, max: 7 }],
}

// Apparatus requirements (Gerätespezifische Anforderungen, STV Weisungen 3.1.1).
// One element fulfils only one requirement.
// The catalogue has no structure group numbers (Strukturgruppen, StrG 1.06, 1.09–1.12 …),
// so these tests are heuristics on the title. Improve them here, or replace them by a manual tick per element.
//   test(e)   the element fulfils the requirement
//   rotations the requirement needs n elements with different rotations (see ROTATION)
//   manual    cannot be decided from catalogue data, shown as "?"
type Req = { label: string; test?: (e: Element) => boolean; rotations?: number; manual?: boolean }
export const APPARATUS_REQ: Partial<Record<ResourceCode, Req[]>> = {
  BO: [
    { label: '1 Element zum oder durch den Handstand (I-Pose)', test: (e) => /handstand/i.test(e.title) },
    { label: '2 Elemente mit unterschiedlicher Rotation (mind. 2 von 3)', rotations: 2 },
  ],
  BA: [{ label: '1 Halteelement (2 Sekunden, im Titel «--»)', test: (e) => e.title.includes('--') }],
  RE: [{ label: 'Nur Hochreck: mind. 1 Schwungelement durch den Hang', manual: true }],
  SR: [], SP: [],
}
// Rotation of an element, guessed from its title (used by the Boden requirement above).
// Rotation directions, not the SW difficulty value: vw vorwärts, rw rückwärts, sw seitwärts (STV Weisungen 3.1.1).
// The first match wins, so the order matters.
export const ROTATION = [
  { key: 'sw', re: /seitwärts|\bRad\b/i },
  { key: 'rw', re: /rückwärts|Flick/i },
  { key: 'vw', re: /vorwärts/i },
]

// Empty swings (Leerschwünge) and intermediate swings (Zwischenschwünge) are allowed only on Reck, Barren and Schaukelringe (STV Weisungen 2.11.1.5, 2.11.1.6).
// The element list does not show swings, so this is only a reminder.
export function swingRule(cat: Cat, app: ResourceCode): string | null {
  if (!['RE', 'BA', 'SR'].includes(app)) return null
  if (['K1', 'K2', 'K3'].includes(cat)) return 'Leer- und Zwischenschwünge erlaubt.'
  if (cat === 'K4') return app === 'SR' ? 'Höchstens 1 Leerschwung (auch im Sturzhang), keine Zwischenschwünge.' : 'Leer- und Zwischenschwünge frei.'
  const leer = { RE: 'Höchstens 1 Leerschwung', SR: 'Höchstens 1 Leerschwung (auch im Sturzhang)', BA: 'Höchstens 2 Leerschwünge, nicht nacheinander' }[app as 'RE' | 'SR' | 'BA']
  return leer + ', keine Zwischenschwünge.'
}

// Deductions in points for a failed check (STV Weisungen 2.11.2.7, 2.11.2.8, 2.11.3.4).
export const DEDUCT = {
  missingElementK14: 1.20, // A missing Pflicht or Wahl element in K1–4 (points).
  missingElement: 1.20, // A missing element in K5 and up (points).
  swStep: 0.30, // SW (difficulty value) too low or too high, per SW step.
  basisCounted: 1.20, // A Basiselement (basic element) that counts.
  missingReq: 0.30, // A missing apparatus requirement (points).
  noDismount: 1.20, // No dismount, or a Basiselement used as the dismount.
  dismountSwStep: 0.30, // A dismount below the SW of the category, per SW step.
  sprungWrong: 3.00, // A vault that does not match the SW required.
  sprungSame: 3.00, // Both vaults are the same, so the deduction falls on the second one.
}

/* ======================= generic check engine ========================== */
// Check status: ok = met, miss = missing (with a deduction in points), check = a judge looks at it by hand, info = nothing to check.
export type Check = { section: string; label: string; status: 'ok' | 'miss' | 'check' | 'info'; deduction?: number; text: string }
export type RoutineCheck = { format: string; checks: Check[]; totalDeduction: number }

const sw = (e: Element) => (e.difficulty ? Number(e.difficulty.slice(2)) : 0)

export function checkRoutine(
  app: ResourceCode,
  cat: Cat,
  items: { elementId: number }[],
  elements: ReadonlyMap<number, Element>,
): RoutineCheck {
  // shortcut: element ids missing from the lookup are skipped silently, upgrade when the editor can hold elements not yet loaded.
  const list = items.flatMap((i) => elements.get(i.elementId) ?? [])
  const checks: Check[] = []
  const ok = (text: string, section: string, label = text): void => void checks.push({ section, label, status: 'ok', text })
  const bad = (label: string, section: string, deduction = 0, text = label): void => void checks.push({ section, label, status: 'miss', deduction, text })
  const ask = (label: string, section: string, text = label): void => void checks.push({ section, label, status: 'check', text })
  const done = (format: string): RoutineCheck => ({
    format, checks, totalDeduction: Math.round(checks.reduce((s, c) => s + (c.deduction ?? 0), 0) * 100) / 100,
  })
  const fmt = FORMAT[cat][app]

  // Elements of another apparatus and repeated elements never count (STV Weisungen 2.11.1.3).
  const seen = new Set<number>()
  const own = list.filter((e) => e.apparatus === app && !seen.has(e.id) && seen.add(e.id))
  const foreign = list.filter((e) => e.apparatus !== app).length
  const dup = list.filter((e) => e.apparatus === app).length - own.length
  if (foreign) bad(foreign + ' Element(e) von einem anderen Gerät zählen nicht', '2.3')
  if (dup) bad(dup + ' Element(e) doppelt: Wiederholungen zählen nicht für die Anforderung', '2.11.1.3')

  if (!fmt) {
    checks.push({ section: '2.3', label: NAME[app] + ' ist in den EGT-Weisungen für ' + CAT_LABEL[cat] + ' nicht geregelt', status: 'info',
      text: app === 'SSB' ? 'Schulstufenbarren kommt im Einzelgeräteturnen nicht vor.' : '' })
    return done('Nicht geregelt')
  }
  if (app === 'BA') ask('Barren turnen nur Turner (Turnerinnen: 4-Kampf ohne Barren)', '2.1')

  if (fmt === 'pflicht') {
    checks.push({ section: '2.3', label: 'Pflichtübung: Ablauf ist im Wettkampfprogramm ' + CAT_LABEL[cat] + ' vorgegeben', status: 'info',
      text: 'Keine Elementwahl. Liste dient nur als Gedankenstütze.' })
    return done('Pflichtübung')
  }

  if (typeof fmt === 'object') { // K1–4: «xP/yW», x Pflicht and y Wahl elements.
    const pCode = cat + '-P', wCode = cat + '-W'
    let nP = 0, nW = 0, off = 0
    for (const e of own) {
      if (e.levels.includes(pCode)) nP++
      else if (e.levels.includes(wCode)) nW++
      else off++
    }
    nP >= fmt.p ? ok(fmt.p + ' Pflichtelemente (' + pCode + ')', '2.3')
      : bad('Pflichtelemente: ' + nP + ' von ' + fmt.p, '2.11.2.7', (fmt.p - nP) * DEDUCT.missingElementK14)
    nW >= fmt.w ? ok(fmt.w + ' Wahlelemente (' + wCode + ')', '2.3')
      : bad('Wahlelemente: ' + nW + ' von ' + fmt.w, '2.11.2.7', (fmt.w - nW) * DEDUCT.missingElementK14)
    if (off) bad(off + ' Element(e) stehen nicht im Programm ' + cat + ' und zählen nicht', '2.3')
    ask('Ausgang entspricht der Kategorie und steht im Wettkampfprogramm', '2.11.2.8', 'Sonst 0.30 Pt, ohne Ausgang 1.20 Pt.')
    const sr = swingRule(cat, app)
    if (sr) ask(sr, '2.11.1.5, 2.11.1.6')
    return done(fmt.p + ' Pflicht- und ' + fmt.w + ' Wahlelemente aus dem Wettkampfprogramm ' + cat)
  }

  if (fmt === 'sprung') { // K5 and up: two different jumps.
    const slots = SPRUNG[cat]!
    const jumps = list.filter((e) => e.apparatus === 'SP')
    const fits = (e: Element, s: { min: number; max: number }) => sw(e) >= s.min && sw(e) <= s.max
    const desc = slots.map((s) => (s.min === s.max ? 'SW' + s.min : 'SW' + s.min + '–' + s.max)).join(' + ')
    if (jumps.length !== 2) bad('Genau 2 Sprünge nötig, in der Liste: ' + jumps.length, '3.1.2')
    else {
      const [a, b] = jumps
      const miss = Math.min((fits(a, slots[0]) ? 0 : 1) + (fits(b, slots[1]) ? 0 : 1), (fits(a, slots[1]) ? 0 : 1) + (fits(b, slots[0]) ? 0 : 1))
      miss === 0 ? ok('Schwierigkeit: ' + desc, '3.1.2')
        : bad('Schwierigkeit verlangt ' + desc + ', ' + miss + ' Sprung passt nicht', '2.11.3.4', miss * DEDUCT.sprungWrong)
      a.id !== b.id ? ok('Zwei verschiedene Sprünge', '3.1.2') : bad('Beide Sprünge gleich', '2.11.3.4', DEDUCT.sprungSame)
    }
    ask(cat === 'K6' || cat === 'K7' ? 'Gewertet wird der Durchschnitt beider Sprünge' : 'Gewertet wird der bessere Sprung', '2.11.3.4')
    return done('2 verschiedene Sprünge (' + desc + ')')
  }

  const rule = KUER[cat]!
  const basis = own.filter((e) => e.levels.includes('B') || !e.difficulty)
  const counted = own.filter((e) => !basis.includes(e))
  if (basis.length) bad(basis.length + ' Basiselement(e) ohne SW zählen nicht als Anforderung', '3.1.1', basis.length * DEDUCT.basisCounted, basis.map((e) => e.title).join(', '))

  let pool = counted.slice()
  if (!DISMOUNT_IS_ONE_OF_THE_SIX && pool.length) pool = pool.slice(0, -1)
  const need = KUER_MIN_ELEMENTS
  pool.length >= need ? ok('Mindestens ' + need + ' verschiedene Elemente mit SW (' + pool.length + ')', '3.1.1')
    : bad('Elemente mit SW: ' + pool.length + ' von ' + need, '2.11.2.7', (need - pool.length) * DEDUCT.missingElement)

  // Fixed slots are filled first, because they are the strictest: the elements closest to their SW take them.
  // Each SW step off a slot costs DEDUCT.swStep («aufgestuft» or «zu hoch»).
  const rest = pool.slice(), fmtParts: string[] = []
  if (rule.fixed) {
    const f = rule.fixed
    rest.sort((x, y) => Math.abs(sw(x) - f.sw) - Math.abs(sw(y) - f.sw))
    const fx = rest.splice(0, f.n)
    const dev = fx.reduce((s, e) => s + Math.abs(sw(e) - f.sw), 0)
    const lbl = f.n + '× SW' + f.sw
    fmtParts.push(lbl)
    dev === 0 && fx.length === f.n ? ok(lbl, '3.1.1')
      : bad(lbl + ': ' + fx.map((e) => e.difficulty).join(', ') || lbl, '2.11.2.7', dev * DEDUCT.swStep, 'Je SW daneben 0.30 Pt; fehlende Elemente siehe oben.')
  }
  rest.sort((x, y) => sw(y) - sw(x))
  const r = rule.range, rg = rest.slice(0, r.n)
  const devR = rg.reduce((s, e) => s + Math.max(0, r.min - sw(e)) + Math.max(0, sw(e) - r.max), 0)
  const lblR = r.n + '× SW' + r.min + '–' + r.max
  fmtParts.push(lblR)
  devR === 0 && rg.length === r.n ? ok(lblR, '3.1.1')
    : bad(lblR + (devR ? ': zu leichte Elemente werden aufgestuft' : ': zu wenige Elemente'), '2.11.2.7', devR * DEDUCT.swStep)

  // The Abgang (dismount, the final element) is the last element of the list.
  const last = list.length ? list[list.length - 1] : null
  fmtParts.push('Abgang mind. SW' + rule.dismountMin)
  if (DISMOUNT_FREE[app]) ok('Boden: letztes Element und Schlusspose frei', '3.1.1')
  else if (!last || basis.includes(last) || last.apparatus !== app) bad('Kein gültiger Abgang (letztes Element)', '2.11.2.8', DEDUCT.noDismount)
  else if (sw(last) < rule.dismountMin) bad('Abgang ' + last.difficulty + ', verlangt mind. SW' + rule.dismountMin, '2.11.2.8', (rule.dismountMin - sw(last)) * DEDUCT.dismountSwStep)
  else ok('Abgang ' + last.difficulty + ' (mind. SW' + rule.dismountMin + ')', '3.1.1')

  // Variety of movement (Bewegungsvielfalt) needs different structure groups, but the catalogue only has element groups, so this counts those.
  const groups = new Set(counted.flatMap((e) => e.groups))
  groups.size >= 2 ? ok('Elemente aus ' + groups.size + ' verschiedenen Elementgruppen', '3.1.1')
    : ask('Elemente aus verschiedenen Strukturgruppen wählen (Bewegungsvielfalt)', '3.1.1')

  // Each element counts for at most one apparatus requirement.
  const used = new Set<number>()
  const rotOf = (e: Element) => ROTATION.find((x) => x.re.test(e.title))
  for (const req of APPARATUS_REQ[app] ?? []) {
    if (req.manual) { ask(req.label, '3.1.1'); continue }
    if (req.rotations) {
      const rot = new Map<string, Element>()
      for (const e of counted) {
        const k = used.has(e.id) ? undefined : rotOf(e)?.key
        if (k && !rot.has(k)) rot.set(k, e)
      }
      rot.forEach((e) => used.add(e.id))
      const keys = [...rot.keys()]
      keys.length >= req.rotations ? ok(req.label + ': ' + keys.join(', '), '3.1.1', req.label + ': ' + keys.join(', ') + '. Geschätzt aus den Titeln.')
        : bad(req.label, '2.11.2.7', DEDUCT.missingReq, 'Gefunden: ' + (keys.join(', ') || 'keine') + '. Geschätzt aus den Titeln.')
      continue
    }
    // Prefer an element without a rotation, so the rotation requirement still has one to use.
    const cand = counted.filter((e) => !used.has(e.id) && req.test!(e))
    cand.sort((x, y) => Number(!!rotOf(x)) - Number(!!rotOf(y)))
    if (cand.length) { used.add(cand[0].id); ok(req.label, '3.1.1') } else bad(req.label, '2.11.2.7', DEDUCT.missingReq)
  }

  const srk = swingRule(cat, app)
  if (srk) ask(srk, '2.11.1.5, 2.11.1.6')
  return done('Kür: ' + fmtParts.join(', '))
}
