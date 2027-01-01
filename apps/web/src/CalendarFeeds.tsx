// Subscribed ICS calendars on «Kalender» (docs/adr/0032-calendar-feeds.md).
import { FormEvent, useState } from 'react'
import { api, ApiError, CalendarFeed, CalendarFeedBody, CalendarKind } from './api'
import { errText, Frozen, Run } from './act'
import { feedErrorText, KINDS } from './calendar'
import { stamp } from './dates'
import { WithHelp } from './Help'
import { Segmented } from './Segmented'
import { opts, Select } from './Select'
import { Sheet } from './Sheet'

const entryCount = (n: number) => (n === 1 ? '1 Eintrag' : `${n} Einträge`)
const counts = (f: CalendarFeed) => [entryCount(f.entryCount), f.hiddenCount && `${f.hiddenCount} ausgeblendet`, f.changedCount && `${f.changedCount} angepasst`].filter(Boolean).join(', ')

/** A failed fetch stays in the form with the input kept; `onDone` gets the message once the server has stored the feed. */
function FeedForm({ feed, onDone, onClose }: { feed?: CalendarFeed; onDone: (msg: string) => void; onClose: () => void }) {
  const [d, setD] = useState<CalendarFeedBody>(() => (feed ? { name: feed.name, url: feed.url, kind: feed.kind, noTraining: feed.noTraining, reviewNew: feed.reviewNew } : { name: '', url: '', kind: 'event', noTraining: false, reviewNew: false }))
  const set = (x: Partial<CalendarFeedBody>) => setD((old) => ({ ...old, ...x }))
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const body = { ...d, name: d.name.trim(), url: d.url.trim() }
    if (!body.name || !body.url) return setErr('Gib einen Namen und den Link ein.')
    setErr('')
    setBusy(true)
    try {
      if (feed) {
        await api.patchCalendarFeed(feed.id, body)
        onDone('Gespeichert.')
      } else {
        const made = await api.createCalendarFeed(body)
        onDone(`Kalender abonniert: ${entryCount(made.entryCount)}.${made.hiddenCount ? ' Neue Einträge sind ausgeblendet. Mit «Ausgeblendete zeigen» blendest du die passenden ein.' : ''}`)
      }
    } catch (x) {
      setErr(errText(x))
      setBusy(false)
    }
  }
  const title = feed ? `${feed.name} bearbeiten` : 'Kalender abonnieren'
  return (
    <Sheet modal label={title} head={<h2>{title}</h2>} onClose={onClose}>
      <form className="cal-form" onSubmit={submit} noValidate>
        <Frozen>
          <div className="cal-fields">
            <label>Name<input data-autofocus value={d.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} /></label>
            <label>Link (ICS)<input type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://example.org/kalender.ics" aria-describedby="feed-url-hint" value={d.url} onChange={(e) => set({ url: e.target.value })} /></label>
            <p id="feed-url-hint" className="muted">Der Link beginnt mit https:// oder webcal://. Du findest ihn beim Kalender, oft unter «Abonnieren» oder «Teilen».</p>
            <Select label="Art neuer Einträge" value={d.kind} options={opts(KINDS)} onChange={(v) => set({ kind: v as CalendarKind })} />
            <Segmented label="Wirkung neuer Einträge" value={d.noTraining ? 'no' : 'note'} options={[{ value: 'no', label: 'Kein Training' }, { value: 'note', label: 'Nur Hinweis' }]} onChange={(v) => set({ noTraining: v === 'no' })} />
            <label className="check"><input type="checkbox" checked={d.reviewNew} aria-describedby="feed-review-hint" onChange={(e) => set({ reviewNew: e.target.checked })} />Neue Einträge zuerst ausblenden</label>
            <p id="feed-review-hint" className="muted">Du blendest dann nur die ein, die für die Trainings wichtig sind.</p>
          </div>
        </Frozen>
        {err && <p role="alert" className="error">{err}</p>}
        <p role="status" className="muted">{busy ? 'Kalender wird gelesen …' : ''}</p>
        <div className="row start">
          <button data-write type="submit" className="btn primary" disabled={busy}>{feed ? 'Speichern' : 'Abonnieren'}</button>
          <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
        </div>
      </form>
    </Sheet>
  )
}

/** Neither choice is preselected or focused: removing asks what happens to the entries. */
function RemoveFeed({ feed, run, onClose }: { feed: CalendarFeed; run: Run; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const remove = (entries: 'keep' | 'delete') => {
    setBusy(true)
    void run(async () => (await api.deleteCalendarFeed(feed.id, entries), onClose()), entries === 'keep' ? 'Abo entfernt, Einträge behalten.' : 'Abo und Einträge gelöscht.', 'feed remove ' + feed.id).then(() => setBusy(false))
  }
  return (
    <Sheet modal label={`${feed.name} entfernen`} head={<><h2>«{feed.name}» entfernen</h2><p className="muted">{counts(feed)}. Was soll mit den Einträgen geschehen?</p></>} onClose={onClose}>
      <p><strong>Einträge behalten:</strong> Sie werden zu manuellen Einträgen. Ausgeblendete werden entfernt.</p>
      <p><strong>Einträge löschen:</strong> Alle Einträge dieses Kalenders werden gelöscht, auch angepasste und vergangene.</p>
      <div className="row start">
        <button data-write type="button" className="btn" disabled={busy} onClick={() => remove('keep')}>Einträge behalten</button>
        <button data-write type="button" className="btn danger" disabled={busy} onClick={() => remove('delete')}>Einträge löschen</button>
        <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
      </div>
    </Sheet>
  )
}

export function CalendarFeeds({ feeds, failed, run }: { feeds?: CalendarFeed[]; failed: boolean; run: Run }) {
  const [form, setForm] = useState<CalendarFeed | 'new' | null>(null)
  const [removing, setRemoving] = useState<CalendarFeed | null>(null)
  const [syncing, setSyncing] = useState<string[]>([])
  const sync = (id: string) => {
    setSyncing((l) => [...l, id])
    // A failed fetch is no HTTP error here; it is thrown so that it shows as one.
    void run(async () => {
      const f = await api.syncCalendarFeed(id)
      if (f.lastError) throw new ApiError(400, 'feed_' + f.lastError)
    }, 'Aktualisiert.', 'feed sync ' + id).then(() => setSyncing((l) => l.filter((x) => x !== id)))
  }
  return (
    <div className="card cal-feeds">
      <div className="row">
        <WithHelp id="abonnieren"><h3>Abonnierte Kalender</h3></WithHelp>
        <button data-write type="button" className="btn" onClick={() => setForm('new')}>Kalender abonnieren</button>
      </div>
      {failed && <p role="alert" className="error">Die abonnierten Kalender konnten nicht geladen werden.</p>}
      {feeds?.length === 0 && <p className="muted">Keiner. Mit einem ICS-Link übernimmt die App die Termine eines anderen Kalenders und hält sie aktuell.</p>}
      {!!feeds?.length && (
        <ul>
          {feeds.map((f) => (
            <li key={f.id}>
              <p><strong>{f.name}</strong></p>
              <p className="muted">{f.lastSyncedAt ? `Zuletzt aktualisiert ${stamp(f.lastSyncedAt)}` : 'Noch nie aktualisiert'} · {counts(f)}</p>
              {f.lastError && <p className="error">Die letzte Aktualisierung hat nicht geklappt. {feedErrorText(f.lastError)}{f.lastSyncedAt && ` Die Einträge sind auf dem Stand vom ${stamp(f.lastSyncedAt)}.`}</p>}
              <div className="row-act">
                <button data-write type="button" className="link" disabled={syncing.includes(f.id)} aria-label={`${f.name}: Jetzt aktualisieren`} onClick={() => sync(f.id)}>{syncing.includes(f.id) ? 'Wird aktualisiert …' : 'Jetzt aktualisieren'}</button>
                <button data-write type="button" className="link" aria-label={`${f.name}: Bearbeiten`} onClick={() => setForm(f)}>Bearbeiten</button>
                <button data-write type="button" className="link" aria-label={`${f.name}: Entfernen`} onClick={() => setRemoving(f)}>Entfernen</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {form && <FeedForm feed={form === 'new' ? undefined : form} onClose={() => setForm(null)} onDone={(msg) => (setForm(null), void run(async () => {}, msg))} />}
      {removing && <RemoveFeed feed={removing} run={run} onClose={() => setRemoving(null)} />}
    </div>
  )
}
