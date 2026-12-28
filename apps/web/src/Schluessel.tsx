import { FormEvent, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, Me, RosterTodo } from './api'
import { errText } from './act'
import { approve, crkIncomplete, recoverClubKeys, escrowOff, escrowOn, newSheet, renewKeys, wrapCrk, replaceRecoveryKey, rotate, setupClub } from './crypto/flow'
import { ESCROW_PK, fingerprint, unb64 } from './crypto/keys'
import { reseal, type ResealResult } from './crypto/reseal'
import { RosterError } from './crypto/roster'
import { useKeyState } from './crypto/store'
import { roleLabels } from './club'
import { UnlockForm, useClub } from './KeyBar'
import { Help, WithHelp } from './Help'

const ACTION: Record<RosterTodo['action'], string> = {
  add: 'Neuer Schlüssel, noch nicht in der Mitgliederliste',
  key: 'Anderer Schlüssel als in der Mitgliederliste (zum Beispiel nach einem Zurücksetzen)',
  role: 'Rollen haben sich geändert',
  remove: 'Ist kein Mitglied mehr',
}

const members = (m: Map<string, { removed?: boolean }>) => {
  const n = [...m.values()].filter((x) => !x.removed).length
  return n === 1 ? '1 Mitglied' : `${n} Mitglieder`
}

/** Admin page «Schlüssel»: the account's recovery sheet, the club's keys and roster, what waits for release, rotation and the escrow switch. */
export function AdminKeys() {
  const me = useOutletContext<Me>()
  const { acct, support, fields } = useKeyState()
  const qc = useQueryClient()
  const club = useClub(me)
  const people = useQuery({ queryKey: ['people'], queryFn: api.people, enabled: !!acct })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setErr('')
    try {
      await f()
      await qc.invalidateQueries({ queryKey: ['club-keys'] })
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
  if (support) return <><h1>Schlüssel</h1><p>In einer Supportsitzung lassen sich keine Schlüssel entsperren oder verwalten.</p></>
  if (!acct) return <><h1>Schlüssel</h1><p>Zum Verwalten entsperrst du zuerst deinen Schlüssel.</p><UnlockForm me={me} /></>
  const c = club.data
  const name = (id: string | null) => people.data?.find((p) => p.id === id)?.name ?? 'Unbekannt'
  const rotating = c?.keys.scopes.filter((s) => s.rotate).map((s) => s.scope) ?? []
  const setUp = !!c?.roster.head
  const escrowOnNow = !!c?.keys.escrowAt
  // Nobody releases their own new key: that takes the club sheet or another admin.
  const ownKey = (t: RosterTodo) => t.action === 'key' && t.accountId === me.accountId
  // A new club sheet opens only what this admin holds, so every current key has to be open here.
  const clubOpen = !!c && !c.readOnly.length && !!fields?.bk && [1, 2, 3].every((s) => fields.current.has(s))
  const escrowSubmit = (e: FormEvent<HTMLFormElement>) => (e.preventDefault(), run(() => escrowOn(me, String(new FormData(e.currentTarget).get('sheet')))))
  return (
    <>
      <h1>Schlüssel</h1>
      {club.error instanceof RosterError && <p role="alert" className="error">Die Mitgliederliste ist ungültig oder wurde verändert. Gib keine Schlüssel frei und melde das der Plattform.</p>}
      {err && <p role="alert" className="error">{err}</p>}

      <section>
        <WithHelp id="wiederherstellungsblatt"><h2>Dein Wiederherstellungsblatt</h2></WithHelp>
        <p>Es öffnet deine Schlüssel, wenn du dein Passwort vergisst. Ein neues Blatt macht das alte wertlos.</p>
        <button data-write type="button" className="btn" disabled={busy} onClick={() => run(() => newSheet(me))}>Neues Blatt erstellen</button>
      </section>

      <section>
        <WithHelp id="vereinsschluessel"><h2>Vereinsschlüssel</h2></WithHelp>
        {club.isLoading && <p role="status">Lädt …</p>}
        {c && !setUp && (
          <>
            <p>Dein Verein hat noch keine Schlüssel. Du richtest sie ein und bekommst das Wiederherstellungsblatt des Vereins.</p>
            <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => setupClub(me))}>Vereinsschlüssel einrichten</button>
          </>
        )}
        {c && setUp && (
          <>
            <p>Die Mitgliederliste ist geprüft: {members(c.roster.members)}, Stand Eintrag {c.roster.head!.seq}, Prüfsumme <code>{c.roster.head!.hash.slice(0, 16).match(/.{4}/g)!.join(' ')}</code>.</p>
            <p>{c.keys.keyedAdmins >= 2 ? `Admins mit Schlüssel: ${c.keys.keyedAdmins}.` : <>Admins mit Schlüssel: {c.keys.keyedAdmins}. Für persönliche Daten braucht der Verein mindestens zwei, bitte richte den zweiten Admin ein.<Help id="zwei-admins" /></>}</p>
            {rotating.length > 0 && (
              <>
                <p>Es braucht neue Schlüssel, weil jemand einen Zugang verloren hat.<Help id="neue-schluessel" /></p>
                <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => rotate(me, rotating))}>Neue Schlüssel erstellen</button>
              </>
            )}
            {c.roster.crk && !c.roster.crkS && clubOpen && (
              <p role="status">Euer Vereinsblatt ist von der alten Art: Es kann keinen neuen Admin-Schlüssel freigeben. {escrowOnNow
                ? 'Drucke ein neues: Schalte unten die Treuhand aus, dabei entsteht ein neues Blatt. Danach kannst du sie wieder einschalten.'
                : 'Drucke unten mit «Neues Vereinsblatt drucken» ein neues.'}</p>
            )}
          </>
        )}
      </section>

      {c && setUp && (
        <section>
          <WithHelp id="freigabe"><h2>Wartet auf Freigabe</h2></WithHelp>
          {!c.todo.length && <p>Nichts offen.</p>}
          <ul>
            {c.todo.map((t) => (
              <li key={t.accountId + t.action}>
                <strong>{name(t.personId)}</strong>: {ACTION[t.action]}. {t.action !== 'remove' && !ownKey(t) && <>Du gibst frei als: {roleLabels(t.roles) || 'keine Rolle'}. </>}{t.sPk && t.action !== 'role' && <>Prüfsumme des Schlüssels: <code>{fingerprint(unb64(t.sPk))}</code>. </>}
                {ownKey(t)
                  ? <>Das bist du. Gib das Vereinsblatt unten unter «Mit dem Vereinsblatt öffnen» ein oder lass dich von einem anderen Admin freigeben.</>
                  : <button type="button" className="btn" disabled={busy} aria-label={`${name(t.personId)} ${t.action === 'remove' ? 'entfernen' : 'freigeben'}`} onClick={() => run(() => approve(me, t))}>{t.action === 'remove' ? 'Entfernen' : 'Freigeben'}</button>}
              </li>
            ))}
          </ul>
          <p className="muted sm">Vergleiche vor der Freigabe eines Admins oder J+S-Coaches die Prüfsumme der Mitgliederliste (oben) persönlich mit den anderen Admins. So merkt ihr, wenn jemand etwas vertauscht hat.</p>
        </section>
      )}

      {c && setUp && c.readOnly.length > 0 && (
        <section>
          <WithHelp id="aelterer-schluessel"><h2>Älterer Schlüssel</h2></WithHelp>
          <p>Der Server bietet einen älteren Schlüssel an, als dieses Gerät schon kannte. Mit «Schlüssel erneuern» erstellst du neue Vereinsschlüssel, bis dieses Gerät wieder speichern darf. Das hilft auch nach einer Wiederherstellung aus einer Sicherung, die Schlüssel verloren hat.</p>
          <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => renewKeys(me))}>Schlüssel erneuern</button>
        </section>
      )}

      {c && setUp && <Reseal me={me} oneAdmin={c.keys.keyedAdmins < 2} />}

      {c && setUp && crkIncomplete(c) && (
        <section>
          <WithHelp id="fehlende-schluessel"><h2>Fehlende Schlüssel</h2></WithHelp>
          <p>Der Wiederherstellungsschlüssel des Vereins ist noch nicht überall eingetragen.</p>
          <button type="button" className="btn" disabled={busy} onClick={() => run(() => wrapCrk(me))}>Fertigstellen</button>
        </section>
      )}

      {c && setUp && (
        <section>
          <WithHelp id="vereinsblatt"><h2>Mit dem Vereinsblatt öffnen</h2></WithHelp>
          <form className="auth-form" onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            run(async () => {
              await recoverClubKeys(me, String(new FormData(form).get('club-sheet')))
              form.reset()
            })
          }}>
            <p>Hast du deine Schlüssel verloren, zum Beispiel nach einem Zurücksetzen ohne dein eigenes Blatt? Mit dem Wiederherstellungsblatt des Vereins bekommst du sie zurück. Du musst Admin sein, ein anderer Admin ist dafür nicht nötig.</p>
            <label>Wiederherstellungsblatt des Vereins<input name="club-sheet" autoComplete="off" autoCapitalize="none" spellCheck={false} required /></label>
            <button className="btn" disabled={busy}>Öffnen</button>
          </form>
        </section>
      )}

      {c && setUp && clubOpen && !escrowOnNow && (
        <section>
          <h2>Vereinsblatt verloren?</h2>
          <p>Mit einem neuen Vereinsblatt funktioniert das alte nicht mehr. Bricht es ab, klicke nochmals: Es gilt nur das zuletzt angezeigte Blatt.</p>
          <button data-write type="button" className="btn" disabled={busy} onClick={() => confirm('Neues Vereinsblatt erstellen? Das alte Blatt funktioniert danach nicht mehr.') && run(() => replaceRecoveryKey(me))}>Neues Vereinsblatt drucken</button>
        </section>
      )}

      {c && setUp && ESCROW_PK && (
        <section>
          <WithHelp id="treuhand"><h2>Treuhand</h2></WithHelp>
          {escrowOnNow ? (
            <>
              <p>Die Treuhand ist eingeschaltet. Die Plattform kann den Wiederherstellungsschlüssel des Vereins öffnen und damit alle Vereinsdaten. Sie kann damit auch den neuen Schlüssel eines Admins freigeben.</p>
              <p>Beim Ausschalten erstellen wir einen neuen Wiederherstellungsschlüssel, neue Vereinsschlüssel und ein neues Blatt. Das alte Blatt ist danach wertlos. Daten, die vorher gespeichert wurden, kann die Plattform mit ihrem Treuhand-Schlüssel weiterhin lesen.</p>
              <button type="button" className="btn" disabled={busy} onClick={() => confirm('Treuhand ausschalten und neue Schlüssel erstellen?') && run(() => escrowOff(me))}>Treuhand ausschalten</button>
            </>
          ) : (
            <form className="auth-form" onSubmit={escrowSubmit}>
              <p>Mit der Treuhand wird der Wiederherstellungsschlüssel des Vereins verschlüsselt bei der Plattform abgelegt. Dann kann die Plattform ihn öffnen und damit alle Vereinsdaten lesen. Sie kann damit auch den neuen Schlüssel eines Admins freigeben. Nur einschalten, wenn der Verein bei Verlust aller Schlüssel und Blätter Hilfe der Plattform will.</p>
              <label>Wiederherstellungsblatt des Vereins<input name="sheet" autoComplete="off" autoCapitalize="none" spellCheck={false} required /></label>
              <button className="btn" disabled={busy}>Treuhand einschalten</button>
            </form>
          )}
        </section>
      )}
    </>
  )
}

const RESEAL_ERROR: Record<string, string> = {
  read_only: 'Dieses Gerät kennt einen neueren Schlüssel. Erneuere zuerst die Schlüssel (siehe «Älterer Schlüssel»).',
  key_setup_required: 'Für persönliche Daten braucht der Verein mindestens zwei Admins mit Schlüssel.',
  no_key: 'Dir fehlt der aktuelle Schlüssel für einen Teil der Daten. Ein Admin mit Schlüssel muss ihn dir freigeben.',
}

/** The one-time encryption of the club's data and the re-seal of older keys (spec §6.4); runs in this tab, batch by batch. */
function Reseal({ me, oneAdmin }: { me: Me; oneAdmin: boolean }) {
  const left = useQuery({ queryKey: ['reseal', me.club?.id], queryFn: () => api.reseal(1), retry: false })
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState<ResealResult | null>(null)
  const [err, setErr] = useState('')
  const run = async () => {
    setBusy(true)
    setErr('')
    try {
      setR(await reseal(me, setR))
    } catch (e) {
      setErr(RESEAL_ERROR[(e as Error).message] ?? errText(e))
    }
    setBusy(false)
    left.refetch()
  }
  const n = r ? r.remaining : left.data && left.data.remaining + left.data.items.length
  return (
    <section>
      <WithHelp id="daten-verschluesseln"><h2>Daten verschlüsseln</h2></WithHelp>
      {n === 0 && !r?.failed && <p>Alle Daten sind mit dem aktuellen Schlüssel verschlüsselt.</p>}
      {(n === undefined || n > 0 || !!r?.failed) && (
        <>
          <p>{n === undefined ? 'Prüft, was noch offen ist …' : `Noch offen: ${n}. Das Verschlüsseln läuft in diesem Tab. Lass ihn offen, bis es fertig ist.`}</p>
          <button type="button" className="btn primary" disabled={busy || left.isLoading || oneAdmin} onClick={run}>{busy ? 'Verschlüsselt …' : 'Jetzt verschlüsseln'}</button>
          {oneAdmin && <p>{RESEAL_ERROR.key_setup_required}</p>}
        </>
      )}
      {r && <p role="status">{r.written} verschlüsselt{r.failed > 0 && `, ${r.failed} nicht lesbar und übersprungen`}.</p>}
      {err && <p role="alert" className="error">{err}</p>}
    </section>
  )
}
