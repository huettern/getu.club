// Texts for the NDS import. Mirrored in Android `logic/NdsExport.kt` with the same test cases.

export type ImportResult = 'set' | 'same' | 'conflict' | 'taken' | 'unmatched' | 'ambiguous'
export type ImportEntry = { name: string; jsNumber: string; personId: string | null; personName: string | null; current: string | null; result: ImportResult }
export type JsImport = { applied: boolean; entries: ImportEntry[] }

/** One line about what a read NDS file would do. */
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

export const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
