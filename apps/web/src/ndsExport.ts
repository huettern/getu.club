// Texts for the NDS (Nationale Datenbank Sport) import.
import { UNREADABLE } from './names'

export type ImportResult = 'set' | 'same' | 'conflict' | 'taken' | 'unmatched' | 'ambiguous'
export type ImportEntry = { name: string; jsNumber: string; personId: string | null; personName: string | null; current: string | null; result: ImportResult }
export type JsImport = { applied: boolean; entries: ImportEntry[] }

/** One line describing what importing the NDS file would do. */
export function importSummary(entries: ImportEntry[]) {
  const n = (r: ImportResult) => entries.filter((e) => e.result === r).length
  const parts = [
    n('set') && (n('set') === 1 ? '1 Nummer wird gesetzt' : `${n('set')} Nummern werden gesetzt`),
    n('same') && `${n('same')} schon eingetragen`,
    n('conflict') && `${n('conflict')} mit anderer Nummer (bleiben unverändert)`,
    n('taken') && `${n('taken')} Nummer${n('taken') === 1 ? '' : 'n'} schon bei anderen Personen (bleiben unverändert)`,
    n('unmatched') && `${n('unmatched')} nicht gefunden`,
    n('ambiguous') && `${n('ambiguous')} nicht eindeutig`,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Die Datei enthält keine Personen mit Nummer.'
}

// The J+S number import computed in the web (ADR 0020 decision 6); the rules and cases of apps/api/src/nds.ts (`parseTeilnehmende`, the import route).
const JS = /^\d{4,10}$/
const norm = (s: string) => s.replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Reads CSV with quotes: `"` quotes a field, `""` is a quote inside it, and line breaks inside quotes are kept. */
function parseCsv(text: string, sep: string) {
  const rows: string[][] = []
  let row: string[] = [], f = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch !== '"') f += ch; else if (text[i + 1] === '"') { f += '"'; i++ } else q = false }
    else if (ch === '"') q = true
    else if (ch === sep) { row.push(f); f = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = '' }
    else f += ch
  }
  if (f || row.length) rows.push([...row, f])
  return rows
}

/** Only PERSONENNUMMER, NAME and VORNAME are read; everything else in the file is dropped. Throws `validation` when a column is missing. */
export function parseTeilnehmende(bytes: Uint8Array) {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } // Also strips a byte order mark.
  catch { text = new TextDecoder('windows-1252').decode(bytes) } // Excel re-saves the file as Windows-1252.
  const rows = [';', '\t', ','].map((s) => parseCsv(text, s)).reduce((best, t) => ((t[0]?.length ?? 0) > (best[0]?.length ?? 0) ? t : best))
  const head = (rows[0] ?? []).map((h) => h.trim().toUpperCase())
  const [iNr, iName, iFirst] = ['PERSONENNUMMER', 'NAME', 'VORNAME'].map((c) => head.indexOf(c))
  if (iNr < 0 || iName < 0 || iFirst < 0) throw new Error('validation')
  const seen = new Set<string>()
  const out: { first: string; last: string; jsNumber: string }[] = []
  for (const r of rows.slice(1)) {
    const [nr, last, first] = [r[iNr], r[iName], r[iFirst]].map((v) => (v ?? '').trim())
    if ((!last && !first) || !JS.test(nr) || seen.has(nr)) continue
    seen.add(nr)
    out.push({ first, last, jsNumber: nr })
  }
  return out
}

/** What the import would do per line. A person whose name or number does not open (shown as unreadable) is never matched, and a number that does not open counts as another number, so it is never overwritten. */
export function matchImport(file: ReturnType<typeof parseTeilnehmende>, club: { id: string; name: string; firstName?: string; lastName?: string; jsNumber: string | null }[]): ImportEntry[] {
  const byName = new Map<string, typeof club>()
  for (const p of club) if (p.firstName !== undefined && p.lastName !== undefined && p.name !== UNREADABLE) { const k = norm(`${p.firstName} ${p.lastName}`); byName.set(k, [...(byName.get(k) ?? []), p]) }
  // The server refuses a clash of the blind index; the same digits are compared here to say it beforehand. A number that does not open has no digits and is left to the server.
  const digits = (n: string | null) => (n ?? '').normalize('NFKC').replace(/\D/g, '')
  const holder = new Set(club.map((p) => digits(p.jsNumber)).filter(Boolean))
  const taken = new Set<string>()
  return file.map((e) => {
    const hits = new Map([...(byName.get(norm(`${e.first} ${e.last}`)) ?? []), ...(byName.get(norm(`${e.last} ${e.first}`)) ?? [])].map((p) => [p.id, p]))
    const p = hits.size === 1 ? [...hits.values()][0] : undefined
    const result: ImportResult = !hits.size ? 'unmatched' : !p ? 'ambiguous' : p.jsNumber === e.jsNumber ? 'same' : p.jsNumber || taken.has(p.id) ? 'conflict' : holder.has(digits(e.jsNumber)) ? 'taken' : 'set'
    if (result === 'set') taken.add(p!.id)
    return { name: `${e.first} ${e.last}`.trim(), jsNumber: e.jsNumber, personId: p?.id ?? null, personName: p?.name ?? null, current: p?.jsNumber ?? null, result }
  })
}
