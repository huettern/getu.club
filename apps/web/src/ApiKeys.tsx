import { FormEvent, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, Me } from './api'
import { Access, ACCESS, AREAS, ownKeys, scopesOf, scopeText } from './apiScopes'
import { errText } from './act'
import { CopyLink } from './platformUi'
import { Segmented } from './Segmented'
import { stamp } from './dates'

const DAYS = ['30', '90', '365'].map((d) => ({ value: d, label: `${d} Tage` }))

/** «Optionen › API-Schlüssel»: the person's own keys for scripts (docs/adr/0031-api-keys.md). */
export function ApiKeys() {
  return ownKeys(useOutletContext<Me>()) ? <OwnKeys /> : <p className="muted">API-Schlüssel kannst du nur in deiner eigenen Ansicht verwalten.</p>
}

function OwnKeys() {
  const qc = useQueryClient()
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: api.apiKeys })
  const [name, setName] = useState('')
  const [days, setDays] = useState('90')
  const [choice, setChoice] = useState<Record<string, Access>>({})
  const [token, setToken] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      setErr('')
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
    void qc.invalidateQueries({ queryKey: ['api-keys'] })
  }
  const create = (e: FormEvent) => {
    e.preventDefault()
    const scopes = scopesOf(choice)
    if (!name.trim()) return setErr('Gib dem Schlüssel einen Namen.')
    if (!scopes.length) return setErr('Wähle mindestens bei einem Bereich «Lesen» oder «Lesen und Schreiben».')
    setToken('')
    void run(async () => {
      setToken((await api.createApiKey({ name: name.trim(), scopes, validDays: Number(days) })).token)
      setName('')
      setChoice({})
    })
  }
  return (
    <>
      <h2>API-Schlüssel</h2>
      <p className="muted">Damit greifen eigene Skripte auf GeTu.club zu, mit dem Header «Authorization: Bearer …». Ein Schlüssel gilt nur für diesen Verein und darf nie mehr als du.</p>
      <p className="muted">Ein Schlüssel kann verschlüsselte Daten nicht lesen. Was ein Skript ändert, ist unverschlüsselt gespeichert, bis ein Admin es unter ‹Schlüssel› verschlüsselt.</p>
      <p className="muted">Ein Passwortwechsel, das Zurücksetzen des Passworts und «Alle Sitzungen abmelden» beenden deine Schlüssel.</p>
      {keys.isError && <p role="alert" className="error">Die Schlüssel konnten nicht geladen werden.</p>}
      {keys.isLoading && <p role="status" className="muted">Lädt …</p>}
      {keys.data?.length === 0 && <p className="muted">Du hast noch keinen Schlüssel.</p>}
      {!!keys.data?.length && (
        <div className="scroll" tabIndex={0}>
          <table className="plan edit-table mid stack">
            <thead><tr>{['Name', 'Zugriff', 'Gültig bis', 'Zuletzt benutzt', 'Aktion'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {keys.data.map((k) => (
                <tr key={k.id}>
                  <th scope="row">{k.name}</th>
                  <td>{scopeText(k.scopes)}</td>
                  <td>{stamp(k.expiresAt)}{new Date(k.expiresAt) < new Date() && <small className="js-warn block">Abgelaufen</small>}</td>
                  <td>{k.lastUsedAt ? stamp(k.lastUsedAt) : 'Noch nie'}</td>
                  <td><button type="button" className="link" disabled={busy} aria-label={`${k.name} löschen`} onClick={() => confirm(`Schlüssel «${k.name}» löschen? Skripte, die ihn benutzen, haben sofort keinen Zugriff mehr.`) && void run(() => api.deleteApiKey(k.id))}>Löschen</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <form className="editor" onSubmit={create} noValidate>
        <h3>Neuer Schlüssel</h3>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
        <Segmented label="Gültig für" value={days} options={DAYS} onChange={setDays} />
        {AREAS.map(([area, label]) => <Segmented key={area} label={label} value={choice[area] ?? 'none'} options={ACCESS} onChange={(v) => setChoice({ ...choice, [area]: v as Access })} />)}
        {err && <p role="alert" className="error">{err}</p>}
        <div className="seg"><button className="btn primary" disabled={busy}>Schlüssel erstellen</button></div>
      </form>
      {token && (
        <div role="status">
          <p>Kopiere den Schlüssel jetzt. Er wird nur einmal angezeigt.</p>
          <CopyLink key={token} url={token} label="API-Schlüssel" button="Schlüssel kopieren" />
        </div>
      )}
    </>
  )
}
