import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from './api'
import { errText } from './act'
import { appliedText, importSummary, ImportEntry, matchImport, parseTeilnehmende } from './ndsExport'

const COLUMNS = 'Die Datei braucht die Spalten PERSONENNUMMER, NAME und VORNAME (CSV-Export «Teilnehmende» aus der NDS).'

/** Reads the NDS (Nationale Datenbank Sport) «Teilnehmende» (participants) file in two steps, a preview and then the apply. The matching is done here on the opened people; only the numbers are stored, one by one, each sealed. */
export function NdsImport() {
  const qc = useQueryClient()
  const [imp, setImp] = useState<ImportEntry[] | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const read = async (f?: File) => {
    if (!f) return
    setMsg('')
    try {
      setImp(matchImport(parseTeilnehmende(new Uint8Array(await f.arrayBuffer())), await api.people()))
      setErr('')
    } catch (e) {
      setImp(null)
      setErr(e instanceof Error && e.message === 'validation' ? COLUMNS : errText(e))
    }
  }
  const apply = async () => {
    try {
      const done = await api.setJsNumbers(imp!.filter((x) => x.result === 'set').map((x) => ({ personId: x.personId!, jsNumber: x.jsNumber })))
      setMsg(appliedText(done))
      setImp(null)
      setErr('')
      qc.invalidateQueries()
    } catch (e) {
      setErr(errText(e))
    }
  }
  const conflicts = imp?.filter((e) => e.result === 'conflict') ?? []
  return (
    <>
      <label className="sel">
        <span className="sel-l">J+S-Nummern aus NDS einlesen</span>
        <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => (read(e.target.files?.[0]), (e.target.value = ''))} />
      </label>
      <p className="muted">Die Datei «Teilnehmende» aus der NDS. Gelesen werden nur Personennummer und Name; die Zuordnung geschieht über Vor- und Nachname.</p>
      {imp && (
        <div role="status" className="stack">
          <p>{importSummary(imp)}</p>
          {conflicts.length > 0 && <ul>{conflicts.map((c) => <li key={c.jsNumber}>{c.name}: Datei {c.jsNumber}, bei uns {c.current}</li>)}</ul>}
          <div className="seg">
            <button type="button" className="btn primary" disabled={!imp.some((e) => e.result === 'set')} onClick={apply}>Übernehmen</button>
            <button type="button" className="btn" onClick={() => setImp(null)}>Verwerfen</button>
          </div>
        </div>
      )}
      {msg && <p role="status">Übernommen: {msg}</p>}
      {err && <p role="alert" className="error">{err}</p>}
    </>
  )
}
