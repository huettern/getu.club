import { FormEvent, useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Me, SupportSession } from './api'
import { loadClub, rotatePending } from './crypto/flow'
import { loadSodium, SUPPORT_PK, wipe } from './crypto/keys'
import { RosterError, rowsOf, verifyRoster } from './crypto/roster'
import { keyState, resetKeys, useKeyState } from './crypto/store'
import { accessText, buildGrant, DURATIONS, enterSupport, fetchLog, grantStatus, LogError, readGrants, SCOPE_LABEL, supportSecret, untilAt, verifyLog } from './crypto/support'
import { errText, Live, useAct } from './act'
import { stamp } from './SystemAdmin'
import { Select } from './Select'
import { Sheet } from './Sheet'
import { WithHelp } from './Help'

// Admin › Supportzugriff and support mode (ADR 0024 «Web screens»).

const scopeText = (scopes: number[]) => scopes.map((s) => SCOPE_LABEL[s]).join(', ')

/** The club's two logs, shown only after chain and signature checks. An admin's device remembers the heads it verified; a support session stores nothing. */
async function loadLogs(clubId: string, support: boolean) {
  await loadSodium()
  const key = (log: string) => `getu.logHead.${clubId}.${log}`
  const stored = (log: string) => (support ? null : localStorage.getItem(key(log)))
  const roster = verifyRoster(clubId, rowsOf((await api.roster()).entries), support ? null : JSON.parse(localStorage.getItem(`getu.roster.${clubId}`) ?? 'null'))
  const g = await fetchLog(api.grantLog)
  const a = await fetchLog(api.supportLog)
  const grantLog = verifyLog(g.rows, g.anchor, stored('grant'))
  const accessLog = verifyLog(a.rows, a.anchor, stored('access'))
  const grants = readGrants(clubId, grantLog.entries, roster, !!g.anchor).reverse()
  if (!support) for (const [log, head] of [['grant', grantLog.head], ['access', accessLog.head]]) if (head) localStorage.setItem(key(log!), head)
  const personOf = new Map(grantLog.entries.map((e, i) => [e.account_id as string, g.persons[i]]))
  return { grants, reads: accessLog.entries, personOf, pruned: grantLog.pruned || accessLog.pruned }
}

export function AdminSupport() {
  const me = useOutletContext<Me>()
  const { support, acct } = useKeyState()
  const clubId = me.club!.id
  const logs = useQuery({ queryKey: ['support-logs', clubId], queryFn: () => loadLogs(clubId, !!support), retry: false })
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const [dialog, setDialog] = useState(false)
  const [open, setOpen] = useState<string[]>([])
  const { msg, run } = useAct()
  const now = Date.now()
  const d = logs.error ? undefined : logs.data
  const name = (accountId: string) => people.data?.find((p) => p.id === d?.personOf.get(accountId))?.name ?? 'Ein Admin'
  const active = d?.grants.filter((g) => grantStatus(g, now) === 'active') ?? []
  const end = (id: string, scopes: number[]) => confirm(`Zugriff auf ${scopeText(scopes)} jetzt beenden?`) && run(async () => {
    await api.endGrant(id)
    // Without the key open, the shell's banner «Schlüssel verwalten» keeps pointing at the rotation.
    if (acct) await loadClub(me).then(() => rotatePending(me)).catch(() => {})
  }, 'Zugriff beendet.')
  return (
    <section className="card stack">
      <div className="row">
        <WithHelp id="supportzugriff"><h2>Supportzugriffe</h2></WithHelp>
        {SUPPORT_PK && <button type="button" data-write className="btn primary" onClick={() => setDialog(true)}>Supportzugriff erlauben</button>}
      </div>
      <p className="muted">Alle Admins sehen dieses Protokoll, auch jeden Lesezugriff des Support-Teams.</p>
      {logs.error && (logs.error instanceof LogError || logs.error instanceof RosterError
        ? <p role="alert" className="error"><strong>Sicherheitswarnung.</strong> Das Supportprotokoll ist nicht mehr dasselbe wie bei deinem letzten Besuch oder ungültig: Es wurde verändert oder gekürzt. Sprich mit den anderen Admins und melde dich beim Support-Team.</p>
        : <p role="alert" className="error">Das Protokoll konnte nicht geladen werden.</p>)}
      {logs.isLoading && <p role="status">Einen Moment …</p>}
      {d && (
        <>
          {d.pruned && <p role="status">Ältere Einträge gelöscht.</p>}
          <p role="status"><strong>{active.length ? `Aktuell hat das Support-Team Zugriff auf ${scopeText([...new Set(active.flatMap((g) => g.scopes))].sort())}, bis ${stamp(active.map((g) => g.until).sort().at(-1)!)}.` : 'Aktuell hat niemand Zugriff.'}</strong></p>
          {!d.grants.length && !d.reads.length && <p className="muted">Noch kein Supportzugriff erlaubt.</p>}
          {d.grants.map((g) => {
            const state = grantStatus(g, now)
            const reads = d.reads.filter((r) => r.grant_id === g.grant_id).reverse()
            const shown = state === 'active' || open.includes(g.grant_id)
            return (
              <article key={g.grant_id} className="card">
                <span className="chip">{state === 'active' ? 'Aktiv' : state === 'expired' ? 'Abgelaufen' : `Beendet ${stamp(g.ended!.at)}`}</span>
                <p><strong>{name(g.accountId)}</strong> erlaubte am {stamp(g.at)}</p>
                <p>Was: {scopeText(g.scopes)}<br />Bis: {stamp(g.until)}<br />Grund: {g.reason}</p>
                {state === 'active' && <button type="button" data-write className="btn danger" onClick={() => end(g.grant_id, g.scopes)}>Zugriff beenden</button>}
                <p>{reads.length} {reads.length === 1 ? 'Lesezugriff' : 'Lesezugriffe'}</p>
                {state !== 'active' && reads.length > 0 && <button type="button" className="btn" aria-expanded={shown} onClick={() => setOpen(shown ? open.filter((x) => x !== g.grant_id) : [...open, g.grant_id])}>{shown ? 'Lesezugriffe ausblenden' : 'Lesezugriffe anzeigen'}</button>}
                {shown && <ul>{reads.map((r) => <li key={r.seq}>{stamp(r.at)}: {accessText(r)}</li>)}</ul>}
              </article>
            )
          })}
          {/* reads of a grant whose own entry was pruned */}
          {d.reads.some((r) => !d.grants.some((g) => g.grant_id === r.grant_id)) && <ul>{d.reads.filter((r) => !d.grants.some((g) => g.grant_id === r.grant_id)).reverse().map((r) => <li key={r.seq}>{stamp(r.at)}: {accessText(r)}</li>)}</ul>}
        </>
      )}
      {msg && <Live msg={msg} />}
      {dialog && <GrantDialog me={me} onClose={() => setDialog(false)} />}
    </section>
  )
}

function GrantDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const qc = useQueryClient()
  const [scopes, setScopes] = useState([1])
  const [hours, setHours] = useState('24')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!scopes.length) return setErr('Wähle mindestens eine Art von Daten.')
    if (!reason.trim()) return setErr('Schreibe einen Grund.')
    if (!keyState().acct) return setErr('Entsperre zuerst deinen Schlüssel.')
    setBusy(true)
    setErr('')
    try {
      await loadClub(me) // the keys and epochs as they are now
      const f = keyState().fields!
      if (scopes.some((s) => f.readOnly.includes(s) || !f.current.has(s))) return setErr('Für diese Daten fehlt dir der aktuelle Schlüssel. Sieh unter «Schlüssel» nach.')
      await api.createGrant(buildGrant(me.club!.id, { grant_id: crypto.randomUUID(), reason: reason.trim(), scopes, support_pk: SUPPORT_PK, until: untilAt(Date.now(), Number(hours)) }, f.current, keyState().acct!))
      await qc.invalidateQueries()
      onClose()
    } catch (x) {
      setErr(errText(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet label="Supportzugriff erlauben" modal head={<h2>Supportzugriff erlauben</h2>} onClose={onClose}>
      <form className="stack" onSubmit={submit} noValidate>
        <p>Das Support-Team von GeTu.club kann die gewählten Daten lesen, aber nur für die Zeit, die du hier einstellst.</p>
        <fieldset>
          <legend>Welche Daten?</legend>
          {[1, 2, 3].map((s) => <label key={s} className="check"><input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s].sort() : scopes.filter((x) => x !== s))} />{SCOPE_LABEL[s]}</label>)}
        </fieldset>
        <Select label="Wie lange?" value={hours} options={DURATIONS} onChange={setHours} />
        <label>Grund<textarea rows={3} maxLength={500} required value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="grant-hint grant-err" />
          <small id="grant-hint" className="muted">Das Support-Team liest den Grund. Nenne keine Namen.</small></label>
        <p className="muted sm">Nach Ablauf, oder wenn du den Zugriff beendest, erneuern wir die Schlüssel der gewählten Daten. Was das Team bis dahin gesehen hat, bleibt gesehen.</p>
        <p id="grant-err" role="alert" className="error">{err}</p>
        <div className="row"><button type="button" className="btn" onClick={onClose}>Abbrechen</button><button className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : 'Zugriff erlauben'}</button></div>
      </form>
    </Sheet>
  )
}

// ---- support mode ----
/** The grant this login session is bound to, or null; only platform admins can be bound. */
export const useBinding = (me: Me | undefined) => useQuery({
  queryKey: ['support-session'],
  enabled: !!me?.platformAdmin,
  retry: false,
  staleTime: Infinity,
  queryFn: () => api.supportSession().catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e }),
})

/** Leaves support mode: the binding, the keys and, with the full page load, everything decrypted. */
export async function leaveSupport() {
  await api.closeSupportSession().catch(() => {})
  resetKeys()
  location.assign('/plattform/support')
}

/** Asks for the support sheet; the secret key goes straight to `onKey` and is never stored. */
function SheetForm({ onKey }: { onKey: (sk: Uint8Array) => Promise<void> }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const typed = String(new FormData(form).get('sheet'))
    form.reset()
    setBusy(true)
    setErr('')
    await loadSodium()
    const sk = supportSecret(typed)
    if (!sk) setErr('Das Blatt ist falsch abgetippt oder gehört nicht zum Support-Schlüssel.')
    else await onKey(sk).catch((x) => setErr(x instanceof ApiError ? errText(x) : 'Die Freigabe liess sich nicht prüfen oder öffnen.')).finally(() => wipe(sk))
    setBusy(false)
  }
  return (
    <form className="stack" onSubmit={submit}>
      <label>Support-Blatt (alle Zeichen)<input name="sheet" autoComplete="off" autoCapitalize="none" spellCheck={false} required aria-describedby="sheet-err" /></label>
      <p id="sheet-err" role="alert" className="error">{err}</p>
      <button className="btn primary" disabled={busy}>{busy ? 'Einen Moment …' : 'Sitzung öffnen'}</button>
    </form>
  )
}

const Notice = ({ children }: { children: React.ReactNode }) => <main className="auth-col">{children}<button type="button" className="btn" onClick={leaveSupport}>Sitzung beenden</button></main>

export const SupportEnded = () => <Notice><h1>Supportsitzung beendet</h1><p role="status">Der Supportzugriff ist beendet oder abgelaufen.</p></Notice>

/** After a reload the tab has no keys any more and asks for the sheet again. */
export function SupportGate({ s }: { s: SupportSession }) {
  if (!s.active) return <SupportEnded />
  return <Notice><h1>Supportsitzung {s.clubName}</h1><SheetForm onKey={(sk) => enterSupport(s, sk, Date.now())} /></Notice>
}

export function SupportBar() {
  const { support } = useKeyState()
  if (!support) return null
  return <p className="supportbar" role="status"><span><strong>Supportsitzung {support.clubName}</strong> · nur lesen · bis {stamp(support.until)}</span><button type="button" className="btn" onClick={leaveSupport}>Sitzung beenden</button></p>
}

/** Route `/plattform/support`: every active grant. */
export function PlatformSupport() {
  const q = useQuery({ queryKey: ['platform', 'support'], queryFn: api.supportGrants })
  const [pick, setPick] = useState('')
  const qc = useQueryClient()
  const nav = useNavigate()
  const open = async (grantId: string, sk: Uint8Array) => {
    const s = await api.openSupportSession(grantId)
    try {
      await enterSupport(s, sk, Date.now())
    } catch (e) {
      await api.closeSupportSession().catch(() => {})
      throw e
    }
    qc.clear()
    nav('/')
  }
  return (
    <>
      <h1>Support</h1>
      <p className="muted">Vereine, die dem Support-Team Zugriff erlaubt haben. Jeder Lesezugriff wird protokolliert, der Verein sieht ihn.</p>
      {!SUPPORT_PK && <p role="status">Diese Installation hat keinen Support-Schlüssel.</p>}
      {q.isError && <p role="alert" className="error">Die Liste konnte nicht geladen werden.</p>}
      {q.data && !q.data.length && <p>Zurzeit gibt es keine aktive Freigabe.</p>}
      {q.data?.map((g) => (
        <article key={g.grantId} className="card">
          <h2>{g.clubName}</h2>
          <p>Was: {scopeText(g.scopes)}<br />Bis: {stamp(g.until)}<br />Grund: {g.reason}</p>
          {SUPPORT_PK && <button type="button" className="btn primary" onClick={() => setPick(g.grantId)}>Sitzung öffnen</button>}
        </article>
      ))}
      {pick && <Sheet label="Sitzung öffnen" modal head={<h2>Sitzung öffnen</h2>} onClose={() => setPick('')}><SheetForm onKey={(sk) => open(pick, sk)} /></Sheet>}
    </>
  )
}
