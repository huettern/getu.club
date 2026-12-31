import { ChangeEvent, FormEvent, Fragment, ReactNode, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, AuditArea, AuditEntry, Backup, Me, Settings } from './api'
import { auditCsv, AuditNames, auditPerson, auditSentence } from './audit'
import { bumpLogo, logoProblem, logoUrl } from './club'
import { errText, Frozen, Live, useAct } from './act'
import { opts, Select } from './Select'
import { MAIL_CHIP, MAIL_CHIP_CLASS, mailRows } from './mail'
import { TopicId, WithHelp } from './Help'
import { stamp } from './dates'

export const ENV = { prod: 'Produktion', test: 'Test', dev: 'Entwicklung' }
const AREAS: [AuditArea, string][] = [['plan', 'Trainingsplan'], ['calendar', 'Kalender'], ['people', 'Personen und Logins'], ['system', 'System'], ['auth', 'Anmeldungen'], ['mail', 'E-Mail'], ['elements', 'Elemente'], ['settings', 'Einstellungen'], ['pay', 'Entschädigung']]
export const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)
export const trigger = (b: Backup) => (b.trigger === 'auto' ? 'Automatisch' : b.trigger === 'before_generate' ? 'Vor «Plan generieren»' : `Von Hand${b.person ? `: ${b.person}` : ''}`)

/** A card that saves explicitly: reads its fields from the form, sends only the keys it owns. `patch` is the club or the platform endpoint. */
export function SettingsCard<S extends object>({ s, patch, title, hint, children, extra, parse, hidden, help }: { help?: TopicId; hidden?: boolean; s: S; patch: (b: Partial<S>) => Promise<unknown>; title: string; hint: string; children: (s: S) => ReactNode; extra?: ReactNode; parse: (f: FormData) => Partial<S> }) {
  const { msg, run } = useAct()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    run(() => patch(parse(new FormData(e.currentTarget))), 'Gespeichert.')
  }
  return (
    <form className="card" onSubmit={submit} hidden={hidden}>
      <WithHelp id={help}><h2>{title}</h2></WithHelp>
      <p className="muted">{hint}</p>
      <Frozen>{children(s)}</Frozen>
      <div className="seg" style={{ justifyContent: 'space-between', alignItems: 'center' }}>{extra ?? <span />}<button data-write className="btn primary">Speichern</button></div>
      <Live msg={msg} />
    </form>
  )
}

export const Num = ({ name, label, value, min, max }: { name: string; label: string; value: number; min: number; max: number }) => (
  <label>{label}<input name={name} type="number" inputMode="numeric" defaultValue={value} min={min} max={max} required /></label>
)
export const num = (f: FormData, k: string) => Number(f.get(k))
export const txt = (f: FormData, k: string) => String(f.get(k) ?? '').trim()

export function StatusCard() {
  const q = useQuery({ queryKey: ['status'], queryFn: api.status })
  const s = q.data
  return (
    <section className="card">
      <img src="/brand/getu-club-lockup.svg" alt="GeTu.club" height={40} style={{ height: 40, width: 'auto' }} />
      <div className="row"><h2>Status</h2>{s && <span className="chip">Umgebung: {ENV[s.env]}</span>}</div>
      <p className="muted">In der Testumgebung steht hier «Test», und ein Balken oben auf jeder Seite zeigt es an. Test und Produktion haben getrennte Datenbanken.</p>
      {s && (
        <dl className="kv">
          <dt>Version</dt><dd>GeTu.club {s.version}{s.buildDate && ` · ${s.buildDate}`}</dd>
          <dt>Öffentliche Adresse</dt><dd>{s.publicUrl}</dd>
          <dt>Datenbank</dt><dd>{s.database.reachable ? `Erreichbar · Schema ${s.database.migration ?? '–'}` : 'Nicht erreichbar'}</dd>
          <dt>Letzte Sicherung</dt><dd>{s.lastBackup ? `${stamp(s.lastBackup.at)} · ${s.lastBackup.ok ? 'erfolgreich' : 'fehlgeschlagen'}` : 'Noch keine Sicherung'}</dd>
          <dt>Angemeldet gerade</dt><dd>{s.sessions} {s.sessions === 1 ? 'Person' : 'Personen'}</dd>
        </dl>
      )}
    </section>
  )
}

/** State of the mail server: chip and details. */
export function MailBlock() {
  const q = useQuery({ queryKey: ['mailStatus'], queryFn: api.mailStatus })
  const m = q.data
  return (
    <>
      {m && (
        <>
          <div><span className={'chip ' + MAIL_CHIP_CLASS[m.state]}>{MAIL_CHIP[m.state]}</span></div>
          <dl className="kv">{mailRows(m, stamp).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>
        </>
      )}
      {q.isError && <p role="alert" className="error">Der Versandstatus konnte nicht geladen werden.</p>}
    </>
  )
}

export function TestMail() {
  const qc = useQueryClient()
  const [test, setTest] = useState('')
  const sendTest = async () => {
    setTest('')
    try {
      await api.sendTestMail()
      setTest('Test-E-Mail ist unterwegs. Schau in dein Postfach.')
    } catch (e) {
      setTest(e instanceof ApiError && e.code === 'validation' ? 'Es geht keine Test-E-Mail raus: Du brauchst eine bestätigte E-Mail-Adresse, und der Versand muss eingeschaltet sein.' : errText(e))
    }
    qc.invalidateQueries({ queryKey: ['mailStatus'] })
  }
  return <span data-write><button type="button" className="btn" onClick={sendTest}>Test-E-Mail an mich senden</button>{test && <small role="status" className="muted block">{test}</small>}</span>
}

export const MAIL_HINT = 'Zugangsdaten des Mail-Anbieters stehen in der Server-Konfiguration, nicht hier. In der Testumgebung landen alle E-Mails im Test-Postfach und gehen nie nach aussen.'

function LogoCard() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me })
  const { msg, run } = useAct()
  const [err, setErr] = useState('')
  const club = me.data?.club
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr(logoProblem(f))
    if (!logoProblem(f)) run(async () => (await api.putLogo(f), bumpLogo()), 'Logo gespeichert.')
  }
  return (
    <section className="card">
      <h2>Vereinslogo</h2>
      <p className="muted">PNG oder SVG, höchstens 1 MB. Das Logo erscheint oben in der App, so wie du es hochlädst.</p>
      {club?.hasLogo ? <img className="logo-preview" src={logoUrl()} alt={`Logo ${club.name}`} /> : <p className="muted">Noch kein Logo: oben steht der Vereinsname.</p>}
      <div className="seg">
        <label data-write className="btn">{club?.hasLogo ? 'Logo ersetzen' : 'Logo hochladen'}<input className="sr" type="file" accept="image/png,image/svg+xml" onChange={pick} /></label>
        {club?.hasLogo && <button data-write type="button" className="btn danger" onClick={() => run(async () => (await api.deleteLogo(), bumpLogo()), 'Logo entfernt.')}>Logo entfernen</button>}
      </div>
      {err && <p role="alert" className="error">{err}</p>}
      <Live msg={msg} />
    </section>
  )
}

export function BackupTable() {
  const list = useQuery({ queryKey: ['backups'], queryFn: api.backups })
  return (
    <div className="scroll">
      <table className="plan edit-table stack">
        <thead><tr><th scope="col">Zeitpunkt</th><th scope="col">Auslöser</th><th scope="col">Grösse</th><th scope="col"><span className="sr">Aktion</span></th></tr></thead>
        <tbody>
          {(list.data ?? []).map((b) => (
            <tr key={b.name}>
              <td>{stamp(b.at)}</td><td>{trigger(b)}{b.encrypted ? ' · verschlüsselt' : ' · unverschlüsselt'}</td><td>{size(b.size)}</td>
              <td><a className="btn" href={`/api/v2/backups/${encodeURIComponent(b.name)}`} download={b.name}>Herunterladen</a></td>
            </tr>
          ))}
          {list.data?.length === 0 && <tr><td colSpan={4} className="muted">Noch keine Sicherung.</td></tr>}
          {!list.data && <tr><td colSpan={4} className="muted" role="status">{list.isError ? 'Die Sicherungen konnten nicht geladen werden.' : 'Lädt …'}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function AuditLog() {
  const [f, setF] = useState<{ area?: AuditArea; personId?: string; from?: string; to?: string }>({})
  const people = useQuery({ queryKey: ['people'], queryFn: api.people })
  const trainings = useQuery({ queryKey: ['trainings'], queryFn: api.trainings })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups })
  const halls = useQuery({ queryKey: ['facilities'], queryFn: api.facilities })
  const lists = [people, trainings, groups, halls]
  // A sentence built before its list is there would call a living name deleted.
  const ready = lists.every((q) => q.isSuccess)
  const byId = (l: { id: string; name: string }[] = []) => new Map(l.map((x) => [x.id, x.name]))
  const names: AuditNames = { people: byId(people.data), trainings: byId(trainings.data), groups: byId(groups.data), halls: byId(halls.data) }
  const [csvError, setCsvError] = useState('')
  const [busy, setBusy] = useState(false)
  const download = async () => {
    setBusy(true)
    setCsvError('')
    try {
      const all: AuditEntry[] = []
      let cursor: string | undefined
      do {
        const page = await api.audit(f, cursor)
        all.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      const url = URL.createObjectURL(new Blob([auditCsv(all, names)], { type: 'text/csv;charset=utf-8' }))
      Object.assign(document.createElement('a'), { href: url, download: 'protokoll.csv' }).click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setCsvError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const log = useInfiniteQuery({ queryKey: ['audit', f], queryFn: ({ pageParam }) => api.audit(f, pageParam), initialPageParam: undefined as string | undefined, getNextPageParam: (p) => p.nextCursor ?? undefined })
  const set = (k: string, v: string) => setF({ ...f, [k]: v || undefined })
  const rows = log.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <section className="card">
      <WithHelp id="protokoll"><h2>Protokoll</h2></WithHelp>
      <p className="muted">Wer hat was geändert. Einträge lassen sich nicht bearbeiten oder löschen.</p>
      <div className="fields">
        <Select label="Bereich" value={f.area ?? ''} onChange={(v) => set('area', v)} options={[{ value: '', label: 'Alle Bereiche' }, ...opts(AREAS)]} />
        <Select label="Person" value={f.personId ?? ''} onChange={(v) => set('personId', v)} recent="audit" options={[{ value: '', label: 'Alle Personen' }, ...(people.data ?? []).filter((p) => p.hasLogin).map((p) => ({ value: p.id, label: p.name }))]} />
        <label>Von<input type="date" value={f.from ?? ''} onChange={(e) => set('from', e.target.value)} /></label>
        <label>Bis<input type="date" value={f.to ?? ''} onChange={(e) => set('to', e.target.value)} /></label>
      </div>
      <div className="scroll">
        <table className="plan edit-table wide stack">
          <thead><tr><th scope="col">Zeit</th><th scope="col">Person</th><th scope="col">Bereich</th><th scope="col">Was</th></tr></thead>
          <tbody>
            {ready && rows.map((r) => <tr key={r.id}><td style={{ whiteSpace: 'nowrap' }}>{stamp(r.at)}</td><td>{auditPerson(r, names)}</td><td>{AREAS.find(([k]) => k === r.area)?.[1]}</td><td>{auditSentence(r, names)}</td></tr>)}
            {log.isSuccess && rows.length === 0 && <tr><td colSpan={4} className="muted">Keine Einträge.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="seg" style={{ justifyContent: 'space-between' }}>
        {log.hasNextPage ? <button className="link" onClick={() => log.fetchNextPage()} disabled={log.isFetchingNextPage}>Ältere Einträge laden</button> : <span />}
        <button type="button" className="link" onClick={download} disabled={!ready || busy}>Als CSV herunterladen</button>
      </div>
      {(csvError || log.isError || lists.some((q) => q.isError)) && <p role="alert" className="error">{csvError || 'Das Protokoll konnte nicht geladen werden.'}</p>}
    </section>
  )
}

export function AdminSystem() {
  const platform = useOutletContext<Me>().platformAdmin
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const { msg, run } = useAct()
  const s = settings.data
  return (
    <>
      {platform && <p className="muted">Sicherungen und Anmelderegeln: <Link to="/plattform/system/sicherung">GeTu.club Plattform › System</Link></p>}
      <div className="cards">
        <section className="card">
          <WithHelp id="sitzungen"><h2>Sitzungen</h2></WithHelp>
          <p className="muted">Meldet alle anderen Personen dieses Vereins ab. Deine eigene Sitzung bleibt bestehen.</p>
          <div data-write className="seg"><button type="button" className="btn danger" onClick={() => confirm('Alle anderen Personen abmelden? Deine eigene Sitzung bleibt bestehen. Alle API-Schlüssel des Vereins werden ungültig, auch deine.') && run(api.logoutAll, (r) => `${r.removed} Sitzungen abgemeldet.`)}>Alle Sitzungen abmelden</button></div>
        </section>
        {s && (
          <SettingsCard s={s} patch={(b) => api.patchSettings({ usernameLoginUntil: s.usernameLoginUntil, ...b })} title="Verein" hint="Der Name erscheint oben in der App und auf Ausdrucken."
            parse={(f) => ({ clubName: txt(f, 'clubName') })}>
            {(s) => <label>Vereinsname<input name="clubName" defaultValue={s.clubName} maxLength={100} required /></label>}
          </SettingsCard>
        )}
        <LogoCard />
      </div>
      <AuditLog />
      <Live msg={msg} />
    </>
  )
}
