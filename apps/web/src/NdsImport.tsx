import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from './api'
import { errText } from './act'
import { importSummary, JsImport, toBase64 } from './ndsExport'

const COLUMNS = 'Die Datei braucht die Spalten PERSONENNUMMER, NAME und VORNAME (CSV-Export «Teilnehmende» aus der NDS).'

/** Reads the NDS (Nationale Datenbank Sport) «Teilnehmende» (participants) file in two steps, a preview and then the apply. Only the numbers are stored. */
export function NdsImport() {
  const qc = useQueryClient()
  const [imp, setImp] = useState<{ file: string; r: JsImport } | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const read = async (f?: File) => {
    if (!f) return
    setMsg('')
    try {
      const file = toBase64(new Uint8Array(await f.arrayBuffer()))
      setImp({ file, r: await api.importJsNumbers(file, true) })
      setErr('')
    } catch (e) {
      setImp(null)
      setErr(e instanceof ApiError && e.code === 'validation' ? COLUMNS : errText(e))
    }
  }
  const apply = async () => {
    try {
      const r = await api.importJsNumbers(imp!.file, false)
      setMsg(importSummary(r.entries))
      setImp(null)
      setErr('')
      qc.invalidateQueries()
    } catch (e) {
      setErr(errText(e))
    }
  }
  const conflicts = imp?.r.entries.filter((e) => e.result === 'conflict') ?? []
  return (
    <>
      <label className="sel">
        <span className="sel-l">J+S-Nummern aus NDS einlesen</span>
        <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => (read(e.target.files?.[0]), (e.target.value = ''))} />
      </label>
      <p className="muted">Die Datei «Teilnehmende» aus der NDS. Gelesen werden nur Personennummer und Name; die Zuordnung geschieht über Vor- und Nachname.</p>
      {imp && (
        <div role="status" className="stack">
          <p>{importSummary(imp.r.entries)}</p>
          {conflicts.length > 0 && <ul>{conflicts.map((c) => <li key={c.jsNumber}>{c.name}: Datei {c.jsNumber}, bei uns {c.current}</li>)}</ul>}
          <div className="seg">
            <button type="button" className="btn primary" disabled={!imp.r.entries.some((e) => e.result === 'set')} onClick={apply}>Übernehmen</button>
            <button type="button" className="btn" onClick={() => setImp(null)}>Verwerfen</button>
          </div>
        </div>
      )}
      {msg && <p role="status">Übernommen: {msg}</p>}
      {err && <p role="alert" className="error">{err}</p>}
    </>
  )
}
