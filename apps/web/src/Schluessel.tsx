import { FormEvent, ReactNode, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Me, RosterTodo } from './api'
import { errText } from './act'
import { approve, recoverClubKeys, escrowOff, escrowOn, renewKeys, wrapCrk, replaceRecoveryKey, rotate, setupClub } from './crypto/flow'
import * as k from './crypto/keys'
import { ESCROW_PK, fingerprint, unb64 } from './crypto/keys'
import { reseal, type ResealResult } from './crypto/reseal'
import { RosterError } from './crypto/roster'
import { useKeyState } from './crypto/store'
import { roleLabels } from './club'
import { UnlockForm, useClub, useKeyTasks } from './KeyBar'
import { HelpLink, type TopicId, WithHelp } from './Help'
import { keyHolders, type HolderState, type KeyTask } from './keyTasks'
import { usePhone } from './phone'

const TODO_TEXT: Record<RosterTodo['action'], string> = {
  add: 'Sieht noch keine Namen. Neu im Verein',
  key: 'Sieht noch keine Namen. Anderer Schlüssel als in der Mitgliederliste (zum Beispiel nach einem Zurücksetzen)',
  role: 'Rollen haben sich geändert',
  remove: 'Ist kein Mitglied mehr',
}

const RESEAL_ERROR: Record<string, string> = {
  read_only: 'Dieses Gerät kennt einen neueren Schlüssel. Erneuere zuerst die Schlüssel (siehe «Schlüssel erneuern»).',
  key_setup_required: 'Für persönliche Daten braucht der Verein mindestens zwei Admins mit Schlüssel.',
  no_key: 'Dir fehlt der aktuelle Schlüssel für einen Teil der Daten. Ein Admin mit Schlüssel muss ihn dir freigeben.',
}

const STATE_CLASS: Record<HolderState, string> = { 'Freigegeben': 'kok', 'Wartet': 'kwait', 'Noch kein Schlüssel': 'muted', 'Noch nie angemeldet': 'muted' }

/** Admin page «Schlüssel»: what waits for this admin, who holds a key, and the ways back from a loss. One's own recovery sheet is on «Mein Konto». */
export function AdminKeys() {
  const me = useOutletContext<Me>()
  const { acct, support } = useKeyState()
  const phone = usePhone()
  const qc = useQueryClient()
  const club = useClub(me)
  const { tasks, clubOpen, reseal: left } = useKeyTasks(me)
  const people = useQuery({ queryKey: ['people'], queryFn: api.people, enabled: !!acct })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sealing, setSealing] = useState(false)
  const [sealed, setSealed] = useState<ResealResult | null>(null)
  const reload = () => Promise.all([qc.invalidateQueries({ queryKey: ['club-keys'] }), qc.invalidateQueries({ queryKey: ['reseal'] })])
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setErr('')
    try {
      await f()
      await reload()
    } catch (e) {
      const own: Record<string, string> = {
        bad_sheet: 'Das Blatt stimmt nicht oder gehört nicht zum Verein.',
        not_listed: 'Dein Konto steht nicht als Admin in der Mitgliederliste. Das Vereinsblatt hilft nur Admins, die dort stehen.',
        old_sheet: 'Dieses Vereinsblatt ist von der alten Art und kann deinen neuen Schlüssel nicht freigeben. Lass dich von einem anderen Admin freigeben.',
        read_only: 'Dieses Gerät kennt einen neueren Schlüssel. Klicke zuerst auf «Schlüssel erneuern» und gib dann das Vereinsblatt nochmals ein.',
        bad_member_key: 'Der Schlüssel dieser Person ist nicht gültig. Gib ihn nicht frei.',
        sheet_void: 'Ein anderer Admin hat den Wiederherstellungsschlüssel des Vereins schon ersetzt. Dein Blatt von eben ist ungültig. Nimm das neue Blatt des anderen Admins.',
      }
      setErr(e instanceof ApiError ? errText(e) : own[e instanceof Error ? e.message : ''] ?? errText(e))
    }
    setBusy(false)
  }
  /** The one-time encryption of the club's data and the re-seal of older keys (spec §6.4); runs in this tab, batch by batch. */
  const seal = async () => {
    setSealing(true)
    setErr('')
    try {
      setSealed(await reseal(me, setSealed))
    } catch (e) {
      setErr(RESEAL_ERROR[(e as Error).message] ?? errText(e))
    }
    setSealing(false)
    reload()
  }
  if (support) return <><h1>Schlüssel</h1><p>In einer Supportsitzung lassen sich keine Schlüssel entsperren oder verwalten.</p></>
  if (!acct) return <><h1>Schlüssel</h1><p>Zum Verwalten entsperrst du zuerst deinen Schlüssel.</p><UnlockForm me={me} /></>
  const broken = club.error instanceof RosterError
  const c = broken ? undefined : club.data
  const setUp = !!c?.roster.head
  const escrowOnNow = !!c?.keys.escrowAt
  const off = busy || sealing
  const name = (id: string | null) => people.data?.find((p) => p.id === id)?.name ?? 'Unbekannt'
  const escrowSubmit = (e: FormEvent<HTMLFormElement>) => (e.preventDefault(), run(() => escrowOn(me, String(new FormData(e.currentTarget).get('sheet')))))

  const view = (t: KeyTask, cls: string): { title: string; help: TopicId; text: ReactNode; action?: ReactNode } => {
    const button = (label: string, f: () => void, more: object = {}) => <button type="button" className={cls} disabled={off} onClick={f} {...more}>{label}</button>
    switch (t.kind) {
      case 'setup': return { title: 'Vereinsschlüssel einrichten', help: 'vereinsschluessel', text: 'Dein Verein hat noch keine Schlüssel. Du richtest sie ein und bekommst das Wiederherstellungsblatt des Vereins.', action: button('Vereinsschlüssel einrichten', () => run(() => setupClub(me))) }
      case 'renew': return { title: 'Schlüssel erneuern', help: 'aelterer-schluessel', text: 'Der Server bietet einen älteren Schlüssel an, als dieses Gerät schon kannte. Damit erstellst du neue Vereinsschlüssel, bis dieses Gerät wieder speichern darf. Das hilft auch nach einer Wiederherstellung aus einer Sicherung, die Schlüssel verloren hat.', action: button('Schlüssel erneuern', () => run(() => renewKeys(me))) }
      case 'sheet': return {
        title: 'Neues Vereinsblatt drucken', help: 'vereinsblatt',
        text: escrowOnNow ? 'Euer Blatt ist veraltet. Es könnte im Notfall keinen neuen Admin freigeben. Schalte unten die Treuhand aus, dabei entsteht ein neues Blatt. Danach kannst du sie wieder einschalten.'
          : phone ? 'Euer Blatt ist veraltet. Am Computer geht das Drucken einfacher.' : 'Euer Blatt ist veraltet. Es könnte im Notfall keinen neuen Admin freigeben.',
        action: !escrowOnNow && button('Vereinsblatt drucken', () => confirm('Haben alle die neuste App? Ältere Versionen öffnen danach keine Schlüssel.\n\nDas alte Vereinsblatt funktioniert danach nicht mehr.') && run(() => replaceRecoveryKey(me)), { 'data-write': true }),
      }
      case 'todo': {
        const { todo } = t
        const who = name(todo.personId)
        const remove = todo.action === 'remove'
        // Nobody releases their own new key: that takes the club sheet or another admin.
        const own = todo.action === 'key' && todo.accountId === me.accountId
        return {
          title: `${who} ${remove ? 'entfernen' : 'freigeben'}`, help: 'freigabe',
          text: own ? 'Das bist du. Gib das Vereinsblatt unten unter «Schlüssel verloren?» ein oder lass dich von einem anderen Admin freigeben.'
            : <>{TODO_TEXT[todo.action]}{!remove && `, Rolle ${roleLabels(todo.roles) || 'keine'}`}. {todo.sPk && todo.action !== 'role' && <>Prüfsumme des Schlüssels: <code>{fingerprint(unb64(todo.sPk))}</code></>}</>,
          action: !own && button(remove ? 'Entfernen' : 'Freigeben', () => run(() => approve(me, todo)), { 'aria-label': `${who} ${remove ? 'entfernen' : 'freigeben'}` }),
        }
      }
      case 'rotate': return { title: 'Neue Schlüssel erstellen', help: 'neue-schluessel', text: 'Es braucht neue Schlüssel, weil jemand einen Zugang verloren hat.', action: button('Neue Schlüssel erstellen', () => run(() => rotate(me, t.scopes))) }
      case 'wrap': return { title: 'Fehlende Schlüssel eintragen', help: 'fehlende-schluessel', text: 'Der Wiederherstellungsschlüssel des Vereins ist noch nicht überall eingetragen.', action: button('Fertigstellen', () => run(() => wrapCrk(me))) }
      case 'admins': return { title: 'Zweiten Admin einrichten', help: 'zwei-admins', text: RESEAL_ERROR.key_setup_required, action: <Link className={cls} to="/admin/personen">Zu den Personen</Link> }
      case 'reseal': {
        const n = sealing && sealed ? sealed.remaining : t.remaining
        return {
          title: `${n} ${n === 1 ? 'Eintrag' : 'Einträge'} verschlüsseln`, help: 'daten-verschluesseln',
          text: t.blocked ? RESEAL_ERROR.key_setup_required : phone ? 'Lass die Seite offen, bis es fertig ist.' : 'Einträge von früher. Der Tab muss dabei offen bleiben.',
          action: <button type="button" className={cls} disabled={off || t.blocked} onClick={seal}>{sealing ? 'Verschlüsselt …' : 'Jetzt verschlüsseln'}</button>,
        }
      }
    }
  }

  const holders = c && people.data?.some((p) => p.accountId !== undefined) ? keyHolders(people.data, c.roster.members, c.todo) : undefined
  const admins = c?.keys.keyedAdmins ?? 0
  const summary = c && setUp && (
    <>
      <div className="ksum">
        <span className={admins >= 2 ? 'kok' : 'kwait'}>{admins} {admins === 1 ? 'Admin' : 'Admins'} mit Schlüssel, {admins >= 2 ? 'das reicht' : 'es braucht zwei'}</span>
        <span className="muted">Mitgliederliste geprüft, Prüfsumme <code>{c.roster.head!.hash.slice(0, 16).match(/.{4}/g)!.join(' ')}</code></span>
      </div>
      <p className="muted sm">Vergleiche vor der Freigabe eines Admins oder J+S-Coaches die Prüfsumme der Mitgliederliste (oben) persönlich mit den anderen Admins. So merkt ihr, wenn jemand etwas vertauscht hat.</p>
    </>
  )
  const table = holders && (
    <>
      <p className="muted">Bei Admins und J+S-Coaches vergleicht ihr die Prüfsumme persönlich, bevor ihr freigebt.</p>
      <div className="sscroll">
        <table className="ktable">
          <thead><tr><th scope="col">Name</th><th scope="col">Rolle</th><th scope="col">Prüfsumme</th><th scope="col">Stand</th></tr></thead>
          <tbody>
            {holders.map((h) => (
              <tr key={h.key}><th scope="row">{h.name}{h.accountId === me.accountId && ' (Du)'}</th><td>{roleLabels(h.roles)}</td><td>{h.sPk ? <code>{fingerprint(k.unhex(h.sPk))}</code> : '–'}</td><td><span className={STATE_CLASS[h.state]}>{h.state}</span></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
  return (
    <div className="keys">
      <header>
        <h1>Schlüssel</h1>
        <p className="muted">Sie sorgen dafür, dass nur dein Verein seine Daten lesen kann. <HelpLink id="vereinsschluessel">Hilfe zu den Schlüsseln</HelpLink></p>
      </header>
      {broken && <p role="alert" className="card error">Die Mitgliederliste ist ungültig oder wurde verändert. Gib keine Schlüssel frei und melde das der Plattform.</p>}
      {err && <p role="alert" className="error">{err}</p>}
      {club.isLoading && <p role="status">Lädt …</p>}

      {c && (
        <section className="card orows" aria-labelledby="ktodo">
          <h2 id="ktodo">{tasks.length ? `${tasks.length} ${tasks.length === 1 ? 'Ding' : 'Dinge'} zu tun` : left.isLoading ? 'Lädt …' : left.isError ? 'Offene Einträge konnten nicht geprüft werden' : 'Alles in Ordnung'}</h2>
          {tasks.map((t, i) => {
            const v = view(t, i ? 'btn' : 'btn primary')
            return (
              <div className="orow" key={t.kind === 'todo' ? t.todo.accountId + t.todo.action : t.kind}>
                <div><WithHelp id={v.help}><strong>{v.title}</strong></WithHelp><span className="muted">{v.text}</span></div>
                {v.action}
              </div>
            )
          })}
          {sealed && !sealing && <p role="status">{sealed.written} verschlüsselt{sealed.failed > 0 && `, ${sealed.failed} nicht lesbar und übersprungen`}.</p>}
        </section>
      )}

      {c && setUp && (!holders ? <section className="card kholders">{summary}</section> : phone ? (
        <details className="card kholders">
          <summary>Wer hat einen Schlüssel?<small className="muted block">{holders.filter((h) => h.state === 'Freigegeben').length} von {holders.length}, davon {admins} {admins === 1 ? 'Admin' : 'Admins'}</small></summary>
          {table}
          {summary}
        </details>
      ) : (
        <section className="card kholders" aria-labelledby="kwer">
          <h2 id="kwer">Wer hat einen Schlüssel?</h2>
          {table}
          {summary}
        </section>
      ))}

      {c && setUp && (
        <section aria-labelledby="knot">
          <h2 id="knot">Notfall</h2>
          <div className="card orows">
            <details>
              <summary>Schlüssel verloren? Mit dem Vereinsblatt zurückholen</summary>
              <form className="auth-form" onSubmit={(e) => {
                e.preventDefault()
                const form = e.currentTarget
                run(async () => {
                  await recoverClubKeys(me, String(new FormData(form).get('club-sheet')))
                  form.reset()
                })
              }}>
                <p>Hast du deine Schlüssel verloren, zum Beispiel nach einem Zurücksetzen ohne dein eigenes Blatt? Mit dem Wiederherstellungsblatt des Vereins bekommst du sie zurück. Du musst Admin sein, ein anderer Admin ist dafür nicht nötig. <HelpLink id="vereinsblatt" /></p>
                <label>Wiederherstellungsblatt des Vereins<input name="club-sheet" autoComplete="off" autoCapitalize="none" spellCheck={false} required /></label>
                <button className="btn" disabled={off}>Öffnen</button>
              </form>
            </details>
            {clubOpen && !escrowOnNow && !tasks.some((t) => t.kind === 'sheet') && (
              <details>
                <summary>Vereinsblatt verloren?</summary>
                <p>Mit einem neuen Vereinsblatt funktioniert das alte nicht mehr. Bricht es ab, klicke nochmals: Es gilt nur das zuletzt angezeigte Blatt.</p>
                <button data-write type="button" className="btn" disabled={off} onClick={() => confirm('Neues Vereinsblatt erstellen? Das alte Blatt funktioniert danach nicht mehr.') && run(() => replaceRecoveryKey(me))}>Neues Vereinsblatt drucken</button>
              </details>
            )}
            {ESCROW_PK && (
              <details>
                <summary>Treuhand bei der Plattform: {escrowOnNow ? 'an' : 'aus'}</summary>
                {escrowOnNow ? (
                  <>
                    <p>Die Treuhand ist eingeschaltet. Die Plattform kann den Wiederherstellungsschlüssel des Vereins öffnen und damit alle Vereinsdaten. Sie kann damit auch den neuen Schlüssel eines Admins freigeben. <HelpLink id="treuhand" /></p>
                    <p>Beim Ausschalten erstellen wir einen neuen Wiederherstellungsschlüssel, neue Vereinsschlüssel und ein neues Blatt. Das alte Blatt ist danach wertlos. Daten, die vorher gespeichert wurden, kann die Plattform mit ihrem Treuhand-Schlüssel weiterhin lesen.</p>
                    <button type="button" className="btn" disabled={off} onClick={() => confirm('Treuhand ausschalten und neue Schlüssel erstellen?') && run(() => escrowOff(me))}>Treuhand ausschalten</button>
                  </>
                ) : (
                  <form className="auth-form" onSubmit={escrowSubmit}>
                    <p>Mit der Treuhand wird der Wiederherstellungsschlüssel des Vereins verschlüsselt bei der Plattform abgelegt. Dann kann die Plattform ihn öffnen und damit alle Vereinsdaten lesen. Sie kann damit auch den neuen Schlüssel eines Admins freigeben. Nur einschalten, wenn der Verein bei Verlust aller Schlüssel und Blätter Hilfe der Plattform will. Entscheidet das im Vorstand. <HelpLink id="treuhand" /></p>
                    <label>Wiederherstellungsblatt des Vereins<input name="sheet" autoComplete="off" autoCapitalize="none" spellCheck={false} required /></label>
                    <button className="btn" disabled={off}>Treuhand einschalten</button>
                  </form>
                )}
              </details>
            )}
          </div>
          <p className="muted">Dein eigenes Wiederherstellungsblatt findest du unter <Link to="/optionen/konto">Mein Konto</Link>.</p>
        </section>
      )}
    </div>
  )
}
