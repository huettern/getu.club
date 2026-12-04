import type { DisciplineCode, Element } from './api'

/* =========================================================================
   RULES: STV «Weisungen Einzelgeräteturnen 2026» (weisungen.pdf, repo root,
   not tracked). Section numbers in [brackets]. The Weisungen are re-issued
   every year: compare against the new PDF and edit the tables below.
   Everything below the tables is generic and should not need changes.
   ========================================================================= */

// The 8 categories a routine can be performed in [2.2]. "DH" = Kategorie Damen/Herren
// (minimum age: Turnerinnen 22, Turner 25 [2.4]).
export const CATS = ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'DH'] as const
export type Cat = (typeof CATS)[number]
const CAT_LABEL: Record<Cat, string> = { K1: 'K1', K2: 'K2', K3: 'K3', K4: 'K4', K5: 'K5', K6: 'K6', K7: 'K7', DH: 'K D/H' }
const NAME: Record<DisciplineCode, string> = { Bo: 'Boden', Re: 'Reck', Ba: 'Barren', SSB: 'Schulstufenbarren', SR: 'Schaukelringe', Sp: 'Sprung' }

type Format = { p: number; w: number } | 'pflicht' | 'kuer' | 'sprung'

// [2.3] Disziplinen: what is performed per category and apparatus.
//   {p:2, w:4}  K1–4 «2P/4W»: 2 Pflicht- and 4 Wahlelemente from the Wettkampfprogramm
//               of that category. We match them by the catalogue level codes
//               "<cat>-P" / "<cat>-W" (e.g. "K4-W").
//   "pflicht"   the whole routine is a fixed Pflichtübung: nothing to choose, nothing to check.
//   "kuer"      free routine (Kür, «6 Kür») -> rules in KUER below.
//   "sprung"    two free jumps («2 Kür») -> rules in SPRUNG below.
//   Missing key: the apparatus is not part of the Weisungen for that category.
//   Barren is turned by Turner only (Turnerinnen: 4-Kampf) [2.1, 2.3].
//   Schulstufenbarren (SSB) does not appear in the EGT Weisungen at all.
export const FORMAT: Record<Cat, Partial<Record<DisciplineCode, Format>>> = {
  K1: { Re: { p: 2, w: 2 }, Bo: { p: 2, w: 4 }, SR: 'pflicht', Sp: 'pflicht', Ba: 'pflicht' },
  K2: { Re: { p: 2, w: 3 }, Bo: { p: 2, w: 4 }, SR: 'pflicht', Sp: 'pflicht', Ba: 'pflicht' },
  K3: { Re: { p: 2, w: 3 }, Bo: { p: 2, w: 4 }, SR: 'pflicht', Sp: 'pflicht', Ba: { p: 2, w: 3 } },
  K4: { Re: { p: 2, w: 3 }, Bo: { p: 2, w: 4 }, SR: { p: 2, w: 3 }, Sp: 'pflicht', Ba: { p: 2, w: 3 } },
  K5: { Re: 'kuer', Bo: 'kuer', SR: 'kuer', Sp: 'sprung', Ba: 'kuer' },
  K6: { Re: 'kuer', Bo: 'kuer', SR: 'kuer', Sp: 'sprung', Ba: 'kuer' },
  K7: { Re: 'kuer', Bo: 'kuer', SR: 'kuer', Sp: 'sprung', Ba: 'kuer' },
  DH: { Re: 'kuer', Bo: 'kuer', SR: 'kuer', Sp: 'sprung', Ba: 'kuer' },
}

// [3.1.1] Zusammenstellung Kür: at least 6 different elements.
//   fixed: n elements with EXACTLY this SW («2x SW 5»). Too high or too low costs 0.30 per SW step [2.11.2.7].
//   range: n elements with SW in [min..max] («4x SW 4-7»). Too low = «aufgestuft», 0.30 per SW step.
//   dismountMin: the Abgang needs at least this SW («Abgang mind. SW 5»).
export const KUER: Partial<Record<Cat, { fixed: { n: number; sw: number } | null; range: { n: number; min: number; max: number }; dismountMin: number }>> = {
  K5: { fixed: { n: 2, sw: 5 }, range: { n: 4, min: 4, max: 7 }, dismountMin: 5 },
  K6: { fixed: { n: 2, sw: 6 }, range: { n: 4, min: 5, max: 7 }, dismountMin: 6 },
  K7: { fixed: { n: 2, sw: 7 }, range: { n: 4, min: 6, max: 7 }, dismountMin: 7 },
  DH: { fixed: null, range: { n: 6, min: 5, max: 7 }, dismountMin: 5 },
}
export const KUER_MIN_ELEMENTS = 6
// [3.1.1 *] «Ausnahme Boden: letztes Element und Schlusspose frei» -> no dismount check.
export const DISMOUNT_FREE: Partial<Record<DisciplineCode, boolean>> = { Bo: true }
// ASSUMPTION (not explicit in the Weisungen): the Abgang is the last element in the
// list and is one of the 6 counted elements. If the Abgang must come on top of the 6,
// set this to false: the check then asks for 6 elements before the last one.
export const DISMOUNT_IS_ONE_OF_THE_SIX = true

// [3.1.2] Sprung K5–K7, D/H: two DIFFERENT jumps, one per slot (order of the slots is free).
// K1–4 Sprung is a Pflichtübung (see FORMAT).
export const SPRUNG: Partial<Record<Cat, { min: number; max: number }[]>> = {
  K5: [{ min: 5, max: 5 }, { min: 5, max: 7 }],
  K6: [{ min: 6, max: 6 }, { min: 6, max: 7 }],
  K7: [{ min: 7, max: 7 }, { min: 7, max: 7 }],
  DH: [{ min: 5, max: 7 }, { min: 5, max: 7 }],
}

// [3.1.1] Gerätespezifische Anforderungen (Kür). One element can fulfil only ONE requirement.
// The catalogue has no Strukturgruppen numbers (StrG 1.06, 1.09–1.12 …), so these are
// HEURISTICS on the title. Improve them here (or replace by a manual tick per element).
//   test(e)   element fulfils the requirement
//   rotations the requirement needs n elements with different rotation (see ROTATION)
//   manual    cannot be decided from catalogue data -> shown as "?"
type Req = { label: string; test?: (e: Element) => boolean; rotations?: number; manual?: boolean }
export const APPARATUS_REQ: Partial<Record<DisciplineCode, Req[]>> = {
  Bo: [
    { label: '1 Element zum oder durch den Handstand (I-Pose)', test: (e) => /handstand/i.test(e.title) },
    { label: '2 Elemente mit unterschiedlicher Rotation (mind. 2 von 3)', rotations: 2 },
  ],
  Ba: [{ label: '1 Halteelement (2 Sekunden, im Titel «--»)', test: (e) => e.title.includes('--') }],
  Re: [{ label: 'Nur Hochreck: mind. 1 Schwungelement durch den Hang', manual: true }],
  SR: [], Sp: [],
}
// Rotation of an element, guessed from the title (used by the Boden requirement above).
// vw / rw / sw = the 3 rotations of [3.1.1]. Order matters: first match wins.
export const ROTATION = [
  { key: 'sw', re: /seitwärts|\bRad\b/i },
  { key: 'rw', re: /rückwärts|Flick/i },
  { key: 'vw', re: /vorwärts/i },
]

// [2.11.1.5, 2.11.1.6] Leer- und Zwischenschwünge, only Reck, Barren, Schaukelringe.
// Not visible in an element list, so only shown as a reminder.
export function swingRule(cat: Cat, app: DisciplineCode): string | null {
  if (!['Re', 'Ba', 'SR'].includes(app)) return null
  if (['K1', 'K2', 'K3'].includes(cat)) return 'Leer- und Zwischenschwünge erlaubt.'
  if (cat === 'K4') return app === 'SR' ? 'Höchstens 1 Leerschwung (auch im Sturzhang), keine Zwischenschwünge.' : 'Leer- und Zwischenschwünge frei.'
  const leer = { Re: 'Höchstens 1 Leerschwung', SR: 'Höchstens 1 Leerschwung (auch im Sturzhang)', Ba: 'Höchstens 2 Leerschwünge, nicht nacheinander' }[app as 'Re' | 'SR' | 'Ba']
  return leer + ', keine Zwischenschwünge.'
}

// [2.11.2.7, 2.11.2.8, 2.11.3.4] Deductions shown next to a failed check (points).
export const DEDUCT = {
  missingElementK14: 1.20, // fehlendes Pflicht- oder Wahlelement (K1–4)
  missingElement: 1.20, // fehlendes Element (K5+)
  swStep: 0.30, // Schwierigkeitswert zu tief oder zu hoch, pro SW
  basisCounted: 1.20, // zählendes Basiselement
  missingReq: 0.30, // fehlende (gerätespezifische) Anforderung
  noDismount: 1.20, // kein Ausgang oder Basiselement als Ausgang
  dismountSwStep: 0.30, // Ausgang unter dem SW der Kategorie, pro SW
  sprungWrong: 3.00, // Sprung entspricht nicht der verlangten SW
  sprungSame: 3.00, // beide Sprünge gleich: Abzug beim zweiten
}

/* ======================= generic check engine ========================== */
// ok = met, miss = missing (deduction in points), check = check by hand, info = nothing to check.
export type Check = { section: string; label: string; status: 'ok' | 'miss' | 'check' | 'info'; deduction?: number; text: string }
export type RoutineCheck = { format: string; checks: Check[]; totalDeduction: number }

const sw = (e: Element) => (e.difficulty ? Number(e.difficulty.slice(2)) : 0)

export function checkRoutine(
  app: DisciplineCode,
  cat: Cat,
  items: { elementId: number }[],
  elements: ReadonlyMap<number, Element>,
): RoutineCheck {
  // shortcut: ids missing from the lookup are skipped silently, upgrade if the editor can hold unloaded elements.
  const list = items.flatMap((i) => elements.get(i.elementId) ?? [])
  const checks: Check[] = []
  const ok = (text: string, section: string, label = text): void => void checks.push({ section, label, status: 'ok', text })
  const bad = (label: string, section: string, deduction = 0, text = label): void => void checks.push({ section, label, status: 'miss', deduction, text })
  const ask = (label: string, section: string, text = label): void => void checks.push({ section, label, status: 'check', text })
  const done = (format: string): RoutineCheck => ({
    format, checks, totalDeduction: Math.round(checks.reduce((s, c) => s + (c.deduction ?? 0), 0) * 100) / 100,
  })
  const fmt = FORMAT[cat][app]

  // Elements of another apparatus and repeated elements never count [2.11.1.3].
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
  if (app === 'Ba') ask('Barren turnen nur Turner (Turnerinnen: 4-Kampf ohne Barren)', '2.1')

  if (fmt === 'pflicht') {
    checks.push({ section: '2.3', label: 'Pflichtübung: Ablauf ist im Wettkampfprogramm ' + CAT_LABEL[cat] + ' vorgegeben', status: 'info',
      text: 'Keine Elementwahl. Liste dient nur als Gedankenstütze.' })
    return done('Pflichtübung')
  }

  if (typeof fmt === 'object') { // K1–4: «xP/yW»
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

  if (fmt === 'sprung') { // K5+: two different jumps
    const slots = SPRUNG[cat]!
    const jumps = list.filter((e) => e.apparatus === 'Sp')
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

  /* ---- Kür K5–K7, D/H ---- */
  const rule = KUER[cat]!
  const basis = own.filter((e) => e.levels.includes('B') || !e.difficulty)
  const counted = own.filter((e) => !basis.includes(e))
  if (basis.length) bad(basis.length + ' Basiselement(e) ohne SW zählen nicht als Anforderung', '3.1.1', basis.length * DEDUCT.basisCounted, basis.map((e) => e.title).join(', '))

  let pool = counted.slice()
  if (!DISMOUNT_IS_ONE_OF_THE_SIX && pool.length) pool = pool.slice(0, -1)
  const need = KUER_MIN_ELEMENTS
  pool.length >= need ? ok('Mindestens ' + need + ' verschiedene Elemente mit SW (' + pool.length + ')', '3.1.1')
    : bad('Elemente mit SW: ' + pool.length + ' von ' + need, '2.11.2.7', (need - pool.length) * DEDUCT.missingElement)

  // Fill the fixed slots with the closest SW, then the range slots with the highest remaining.
  // Every SW step away from the slot costs DEDUCT.swStep («aufgestuft» or «zu hoch»).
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

  // Abgang = last element of the list.
  const last = list.length ? list[list.length - 1] : null
  fmtParts.push('Abgang mind. SW' + rule.dismountMin)
  if (DISMOUNT_FREE[app]) ok('Boden: letztes Element und Schlusspose frei', '3.1.1')
  else if (!last || basis.includes(last) || last.apparatus !== app) bad('Kein gültiger Abgang (letztes Element)', '2.11.2.8', DEDUCT.noDismount)
  else if (sw(last) < rule.dismountMin) bad('Abgang ' + last.difficulty + ', verlangt mind. SW' + rule.dismountMin, '2.11.2.8', (rule.dismountMin - sw(last)) * DEDUCT.dismountSwStep)
  else ok('Abgang ' + last.difficulty + ' (mind. SW' + rule.dismountMin + ')', '3.1.1')

  // Bewegungsvielfalt: elements from different structure groups (we only have the Elementgruppe).
  const groups = new Set(counted.flatMap((e) => e.groups))
  groups.size >= 2 ? ok('Elemente aus ' + groups.size + ' verschiedenen Elementgruppen', '3.1.1')
    : ask('Elemente aus verschiedenen Strukturgruppen wählen (Bewegungsvielfalt)', '3.1.1')

  // Gerätespezifische Anforderungen, each element used at most once.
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
    // prefer an element without a rotation, so it stays free for the rotation requirement
    const cand = counted.filter((e) => !used.has(e.id) && req.test!(e))
    cand.sort((x, y) => Number(!!rotOf(x)) - Number(!!rotOf(y)))
    if (cand.length) { used.add(cand[0].id); ok(req.label, '3.1.1') } else bad(req.label, '2.11.2.7', DEDUCT.missingReq)
  }

  const srk = swingRule(cat, app)
  if (srk) ask(srk, '2.11.1.5, 2.11.1.6')
  return done('Kür: ' + fmtParts.join(', '))
}
