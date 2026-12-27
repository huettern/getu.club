import { keyState } from './crypto/store'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, ElementAbbreviation, ElementsImportSummary, ElementsPreview } from './api'
import { errText, Live, useAct } from './act'
import { abbrErrors, changeText, firstProblem, massWithdrawal } from './importRules'
import { WithHelp } from './Help'

const stamp = (iso: string) => new Date(iso).toLocaleString('de-CH', { dateStyle: 'short', timeStyle: 'short' })
const MAX_BYTES = 64 * 1024 * 1024
const sumText = (s: ElementsImportSummary) => `${s.created} neu, ${s.changed} geändert, ${s.withdrawn} zurückgezogen, ${s.restored} wieder da`
const SHOW = 100 // shortcut: long lists are cut to SHOW rows, the counts stay exact, upgrade to paging when admins need to review all rows.
const GROUPS = [['create', 'Neu'], ['update', 'Geändert'], ['withdraw', 'Zurückgezogen'], ['restore', 'Wieder da']] as const

function StatusCard() {
  const els = useQuery({ queryKey: ['elements', 'all'], queryFn: api.elementsAll })
  const imports = useQuery({ queryKey: ['element-imports'], queryFn: api.elementImports })
  const all = els.data ?? []
  const active = all.filter((e) => !e.withdrawn)
  const last = imports.data?.[0]
  const levels = new Map<string, number>()
  for (const e of active) for (const l of e.levels) levels.set(l, (levels.get(l) ?? 0) + 1)
  const codes = [...levels].sort(([a], [b]) => a.localeCompare(b, 'de', { numeric: true }))
  return (
    <>
      <section className="card">
        <WithHelp id="katalog"><h2>Katalog</h2></WithHelp>
        {(els.isError || imports.isError) && <p role="alert" className="error">Der Katalog konnte nicht geladen werden.</p>}
        <p className="seg">
          <span className="chip">{active.length} Elemente aktiv</span>
          <span className="chip none">{all.length - active.length} zurückgezogen</span>
          <span className="chip">{active.filter((e) => e.pictogram).length} Piktogramme</span>
        </p>
        <p className="muted">{last ? `Letzter Import ${stamp(last.createdAt)} · ${last.person?.name ?? 'System'} · ${sumText(last.summary)}` : 'Noch kein Import.'}</p>
      </section>
      <section className="card">
        <WithHelp id="datenqualitaet"><h2>Datenqualität</h2></WithHelp>
        <p className="muted">Was im STV-Katalog fehlt oder auffällt.</p>
        <dl className="kv">
          <dt>Elemente ohne Gerät</dt><dd>{active.filter((e) => !e.apparatus).length}</dd>
          <dt>Elemente ohne Piktogramm</dt><dd>{active.filter((e) => !e.pictogram).length}</dd>
          <dt>Stufen-Codes ohne Namen</dt><dd>{codes.length ? `${codes.length}: ${codes.map(([c, n]) => `${c} (${n})`).join(', ')}` : '0'}</dd>
        </dl>
      </section>
    </>
  )
}

function ImportCard() {
  const qc = useQueryClient()
  const act = useAct()
  const [text, setText] = useState('') // The file stays in memory, because it is sent twice: for the preview and for the apply.
  const [file, setFile] = useState<{ name: string; size: number } | null>(null)
  const [pv, setPv] = useState<ElementsPreview | null>(null)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)
  const [allow, setAllow] = useState(false)
  const [forced, setForced] = useState(false) // The server stopped a mass withdrawal that our own count did not catch.
  const els = useQuery({ queryKey: ['elements', 'all'], queryFn: api.elementsAll })
  const active = (els.data ?? []).filter((e) => !e.withdrawn).length

  const reset = () => { setPv(null); setErr(''); setDone(''); setAllow(false); setForced(false) }
  const pick = async (f: File | undefined) => {
    reset()
    if (!f) return
    setFile({ name: f.name, size: f.size })
    if (f.size > MAX_BYTES) return setErr('Die Datei ist zu gross.')
    setBusy(true)
    const t = await f.text()
    setText(t)
    try {
      setPv(await api.previewImport(t))
    } catch (e) {
      const p = e instanceof ApiError && e.code === 'validation' ? firstProblem(t) : ''
      setErr(e instanceof ApiError && e.code === 'validation' ? `Die Datei ist ungültig.${p ? ' ' + p : ''}` : errText(e))
    } finally {
      setBusy(false)
    }
  }
  const apply = async () => {
    if (!pv) return
    setBusy(true)
    try {
      const r = await api.applyImport(text, pv.token, allow)
      setDone(`Import abgeschlossen: ${sumText(r)}.`)
      setPv(null)
      setText('')
      for (const k of ['elements', 'element', 'element-imports']) qc.invalidateQueries({ queryKey: [k] })
    } catch (e) {
      const c = e instanceof ApiError ? e.code : ''
      if (c === 'mass_withdrawal') { setForced(true); setErr('Es würden sehr viele Elemente zurückgezogen. Bestätige das unten extra.') }
      else setErr(c === 'preview_stale' ? 'Der Katalog hat sich inzwischen geändert. Bitte lade die Vorschau neu.' : errText(e))
    } finally {
      setBusy(false)
    }
  }
  const s = pv?.summary
  const same = !!s && s.created + s.changed + s.withdrawn + s.restored === 0
  const mass = !!s && (forced || massWithdrawal(s.withdrawn, active))
  return (
    <section className="card">
      <h2>Katalog aktualisieren</h2>
      <p className="muted">Nur Admins, selten, wenn der STV den Katalog ändert. Wähle die Datei elements.json: Die Vorschau zeigt, was sich ändern würde. Noch nichts ist gespeichert.</p>
      <label data-write>Datei<input type="file" accept="application/json,.json" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} /></label>
      {file && <p className="muted">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
      {busy && <p role="status" className="muted">Einen Moment …</p>}
      {err && <p role="alert" className="error">{err}</p>}
      {done && <p role="status">{done}</p>}
      {pv && s && (
        <>
          <p className="seg">
            <span className="chip">{s.created} neu</span><span className="chip">{s.changed} geändert</span><span className="chip">{s.withdrawn} zurückgezogen</span>
            <span className="chip">{s.restored} wieder da</span><span className="chip none">{s.unchanged} unverändert</span>
          </p>
          {same && <p role="status">Der Katalog ist schon auf dem Stand dieser Datei.</p>}
          {GROUPS.map(([a, label]) => {
            const items = pv.items.filter((i) => i.action === a)
            return items.length > 0 && (
              <details key={a} open={a === 'update' || undefined}>
                <summary>{label} ({items.length})</summary>
                <ul>
                  {items.slice(0, SHOW).map((i) => (
                    <li key={i.id}>Nr. {i.id}{i.apparatus && ` · ${i.apparatus.toUpperCase()}`} · {i.title}
                      {i.changes?.map((c) => <small key={c.field} className="muted block">{changeText(c)}</small>)}
                    </li>
                  ))}
                  {items.length > SHOW && <li className="muted">… und {items.length - SHOW} weitere</li>}
                </ul>
              </details>
            )
          })}
          {mass && (
            <div role="alert" className="error">
              <p>Mehr als 10 % der Elemente würden zurückgezogen (zum Beispiel nach einem abgebrochenen Scrape). Prüfe die Datei, bevor du weitermachst.</p>
              <label className="check"><input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} /> Ja, so viele Elemente zurückziehen</label>
            </div>
          )}
          <div className="seg">
            <button type="button" className="btn primary" disabled={busy || same || (mass && !allow)} onClick={apply}>Importieren</button>
            <button type="button" className="btn" disabled={busy} onClick={() => { reset(); setFile(null); setText('') }}>Abbrechen</button>
          </div>
        </>
      )}
      {act.msg && <Live msg={act.msg} />}
    </section>
  )
}

function AbbrEditor({ initial }: { initial: ElementAbbreviation[] }) {
  const qc = useQueryClient()
  const { msg, run } = useAct()
  const [rows, setRows] = useState(initial)
  const errs = abbrErrors(rows)
  const bad = errs.some(Boolean)
  const set = (i: number, patch: Partial<ElementAbbreviation>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const save = () => run(async () => {
    const saved = await api.saveElementAbbreviations(rows.map((r) => ({ abbr: r.abbr.trim(), expansion: r.expansion.trim() })))
    qc.setQueryData(['element-abbreviations'], saved)
    qc.invalidateQueries({ queryKey: ['elements'] })
  }, 'Gespeichert.')
  return (
    <>
      <div className="scroll">
        <table className="plan edit-table mid">
          <thead><tr><th scope="col">Kürzel</th><th scope="col">Bedeutung</th><th scope="col"><span className="sr">Aktion</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><input disabled={!!keyState().support} aria-label="Kürzel" value={r.abbr} maxLength={10} autoCapitalize="none" aria-invalid={!!errs[i]} onChange={(e) => set(i, { abbr: e.target.value.toLowerCase() })} /></td>
                <td>
                  <input disabled={!!keyState().support} aria-label="Bedeutung" value={r.expansion} maxLength={60} aria-invalid={!!errs[i]} onChange={(e) => set(i, { expansion: e.target.value })} />
                  {errs[i] && <small role="alert" className="error block">{errs[i]}</small>}
                </td>
                <td><button data-write type="button" className="link" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Entfernen</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="seg">
        <button data-write type="button" className="btn" disabled={rows.length >= 200} onClick={() => setRows([...rows, { abbr: '', expansion: '' }])}>Zeile hinzufügen</button>
        <button data-write type="button" className="btn primary" disabled={bad} onClick={save}>Speichern</button>
      </div>
      {msg && <Live msg={msg} />}
    </>
  )
}

function AbbrCard() {
  const q = useQuery({ queryKey: ['element-abbreviations'], queryFn: api.elementAbbreviations })
  return (
    <section className="card">
      <WithHelp id="abkuerzungen"><h2>Abkürzungen</h2></WithHelp>
      <p className="muted">Die Suche ersetzt ein Kürzel durch seine Bedeutung. «sw» allein = seitwärts; «sw» mit Ziffer ist die Schwierigkeit.</p>
      {q.isError && <p role="alert" className="error">Die Abkürzungen konnten nicht geladen werden.</p>}
      {q.data && <AbbrEditor initial={q.data} />}
    </section>
  )
}

function History() {
  const q = useQuery({ queryKey: ['element-imports'], queryFn: api.elementImports })
  return (
    <section className="card">
      <h2>Frühere Importe</h2>
      <div className="scroll">
        <table className="plan edit-table">
          <thead><tr>{['Zeitpunkt', 'Person', 'Neu', 'Geändert', 'Zurückgezogen', 'Wieder da'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {(q.data ?? []).map((i) => (
              <tr key={i.id}><td>{stamp(i.createdAt)}</td><td>{i.person?.name ?? '–'}</td><td>{i.summary.created}</td><td>{i.summary.changed}</td><td>{i.summary.withdrawn}</td><td>{i.summary.restored}</td></tr>
            ))}
            {q.data?.length === 0 && <tr><td colSpan={6} className="muted">Noch kein Import.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function AdminElements() {
  return (
    <>
      <StatusCard />
      <ImportCard />
      <AbbrCard />
      <History />
    </>
  )
}
