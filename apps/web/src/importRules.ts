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

/** What to say about a file the server refused: `path` is a JSON pointer to the wrong place, `reason` its short code (api/v2/core.yaml, `Problem`). */
export function fileProblem(path?: string, reason?: string): string {
  if (reason === 'json') return 'Die Datei ist keine lesbare JSON-Datei.'
  const what = reason === 'required' || reason === 'missing' ? 'In der Datei fehlt etwas.'
    : reason === 'additionalProperties' || reason === 'propertyNames' || reason === 'unused' ? 'In der Datei steht etwas, das nicht hineingehört.'
      : reason === 'duplicate' ? 'In der Datei ist etwas doppelt.'
        : reason && ['encoding', 'not_png', 'not_webp', 'hash_mismatch', 'too_large'].includes(reason) ? 'Ein Bild in der Datei ist beschädigt oder zu gross.'
          : 'Ein Wert in der Datei ist ungültig.'
  return `Die Datei ist ungültig. ${what}${path ? ` Stelle: ${path}` : ''}`
}
