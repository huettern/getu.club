import type { ElementAbbreviation, ElementsPreview } from './api'

/** Mirrors the API contract: an abbreviation of 1 to 10 characters from [a-z0-9], not `sw` followed by a digit, and not numeric. The expansion has 1 to 60 characters, and the abbreviation is unique. One message per row, '' when fine. */
export function abbrErrors(rows: ElementAbbreviation[]): string[] {
  const seen = new Set<string>()
  return rows.map((r) => {
    const a = r.abbr.trim()
    const x = r.expansion.trim()
    let e = ''
    if (!/^[a-z0-9]{1,10}$/.test(a)) e = 'Kürzel: 1 bis 10 Zeichen, nur a–z und 0–9.'
    else if (/^sw\d$/.test(a) || /^\d+$/.test(a)) e = 'Dieses Kürzel ist für Schwierigkeit oder Nummer reserviert.'
    else if (seen.has(a)) e = 'Dieses Kürzel gibt es schon.'
    else if (x.length < 1 || x.length > 60) e = 'Bedeutung: 1 bis 60 Zeichen.'
    seen.add(a)
    return e
  })
}

/** More than max(10, 10 % of the active elements) withdrawn. The server then wants an extra confirmation. */
export const massWithdrawal = (withdrawn: number, active: number) => withdrawn > Math.max(10, active * 0.1)

export const FIELD: Record<string, string> = { title: 'Titel', apparatus: 'Gerät', difficulty: 'Schwierigkeit', levels: 'Stufen', groups: 'Gruppen', criteria: 'Kriterien', pictogram: 'Piktogramm' }

type Change = NonNullable<ElementsPreview['items'][number]['changes']>[number]
const val = (v: unknown) => (Array.isArray(v) ? v.join(', ') : v == null || v === '' ? '–' : String(v))

export function changeText(c: Change): string {
  if (c.field === 'pictogram') return `${FIELD.pictogram}: ${c.from == null ? 'neu' : 'neues Bild'}`
  if (c.field === 'criteria' && Array.isArray(c.from) && Array.isArray(c.to)) return `${FIELD.criteria}: ${c.from.length} → ${c.to.length} Zeilen`
  return `${FIELD[c.field]}: ${val(c.from)} → ${val(c.to)}`
}

/** The first problem in a file the server refused. The server gives no detail, so this shows what can be seen in the file itself. */
export function firstProblem(text: string): string {
  let j: unknown
  try { j = JSON.parse(text) } catch (e) { return `Kein gültiges JSON (${(e as Error).message}).` }
  const o = j as { schemaVersion?: unknown; elements?: unknown }
  if (!o || typeof o !== 'object') return 'Die Datei enthält kein Objekt.'
  if (o.schemaVersion !== 3) return `schemaVersion ist ${JSON.stringify(o.schemaVersion) ?? 'nicht gesetzt'}, erwartet wird 3.`
  if (!Array.isArray(o.elements) || o.elements.length === 0) return 'Die Liste «elements» fehlt oder ist leer.'
  return ''
}
