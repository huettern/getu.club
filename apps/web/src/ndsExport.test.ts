import { describe, expect, it } from 'vitest'
import { errText } from './act'
import { ApiError } from './api'
import { importSummary, toBase64, ImportEntry } from './ndsExport'

const e = (result: ImportEntry['result']): ImportEntry => ({ name: 'A B', jsNumber: '1234', personId: null, personName: null, current: null, result })

describe('NDS export sheet logic', () => {
  it('summarises an import', () => {
    expect(importSummary([e('set'), e('set'), e('same'), e('conflict'), e('taken'), e('unmatched'), e('ambiguous')])).toBe('2 Nummern werden gesetzt · 1 schon eingetragen · 1 mit anderer Nummer (bleiben unverändert) · 1 Nummer schon bei anderen Personen (bleiben unverändert) · 1 nicht gefunden · 1 nicht eindeutig')
    expect(importSummary([e('set')])).toBe('1 Nummer wird gesetzt')
    expect(importSummary([])).toBe('Die Datei enthält keine Personen mit Nummer.')
  })
  it('words a taken J+S number', () => expect(errText(new ApiError(409, 'js_number_taken'))).toBe('Diese J+S-Nummer gehört schon jemand anderem.'))
  it('encodes bytes as base64', () => expect(toBase64(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe('77u/QQ=='))
})
