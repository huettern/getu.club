import { useId, useState } from 'react'
import { api, FeedbackKind, Me } from './api'
import { buildBody, Draft, KINDS, Page, sendError, textError, TEXT_MAX } from './feedback'
import { feedbackWire } from './crypto/support'
import { prepareScreenshot } from './screenshot'
import { Segmented } from './Segmented'
import { Icon } from './icons'

// The build version does not change within a page load, so fetch it once and fall back to "unbekannt" (unknown).
let versionP: Promise<string> | undefined
const getVersion = () => (versionP ??= api.health().then((h) => h.version, () => 'unbekannt'))

/** The feedback form, which is the same in the desktop dialog and the phone sheet. `page` was captured when it opened. */
export function FeedbackForm({ me, page, draft, setDraft, onSent, onCancel }: { me: Me; page: Page | null; draft: Draft; setDraft: (d: Draft) => void; onSent: () => void; onCancel: () => void }) {
  const id = useId()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState<{ data: string; url: string } | null>(null)
  const [shotError, setShotError] = useState('')
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const r = await prepareScreenshot(f)
    setShotError(r ? '' : 'Bild ist zu gross.')
    if (r) setShot(r)
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const bad = textError(draft.text)
    if (bad) return setError(bad)
    setBusy(true)
    setError('')
    try {
      // The version is not worth blocking the button for.
      const version = await Promise.race([getVersion(), new Promise<string>((r) => setTimeout(r, 5000, 'unbekannt'))])
      const body = buildBody(draft, page, { version, userAgent: navigator.userAgent, viewportWidth: window.innerWidth })
      await api.sendFeedback(await feedbackWire(body, shot?.data ?? null))
      onSent()
    } catch (err) {
      setError(sendError(err))
      setBusy(false)
    }
  }
  return (
    <form className="fb stack" onSubmit={submit} noValidate>
      <p className="muted">Etwas funktioniert nicht oder könnte besser sein? Deine Nachricht liest das GeTu.club-Team.</p>
      <Segmented label="Worum geht es?" value={draft.kind} options={KINDS} onChange={(v) => setDraft({ ...draft, kind: v as FeedbackKind })} />
      <label>
        Was ist passiert, oder was wünschst du dir?
        <textarea data-autofocus rows={5} value={draft.text} maxLength={TEXT_MAX} required aria-invalid={!!error} aria-describedby={error ? id : undefined} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
      </label>
      {error && <p id={id} role="alert" className="error">{error}</p>}
      <div className="stack">
        {shot ? (
          <div className="row">
            <img src={shot.url} alt="Vorschau des angehängten Bildes" style={{ maxWidth: 120, maxHeight: 120, borderRadius: 'var(--radius-md)' }} />
            <button type="button" className="btn" onClick={() => { URL.revokeObjectURL(shot.url); setShot(null) }}>Entfernen</button>
          </div>
        ) : (
          <label className="btn">
            <Icon name="bild" size={18} /> Bild anhängen
            <input type="file" accept="image/*" onChange={pick} style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }} />
          </label>
        )}
        <p className="muted small">Ein Bild kann Daten anderer Personen zeigen. Häng es nur an, wenn das GeTu.club-Team sie sehen darf.</p>
        {shotError && <p role="alert" className="error">{shotError}</p>}
      </div>
      <div className="fb-page stack">
        <label className="check">
          <input type="checkbox" checked={draft.withPage} onChange={(e) => setDraft({ ...draft, withPage: e.target.checked })} /> Aktuelle Seite mitsenden
        </label>
        <p>{page ? <>{page.title && `${page.title} `}<span className="muted">({page.path})</span></> : <span className="muted">Diese Seite lässt sich nicht mitsenden.</span>}</p>
        <p className="muted small">Dazu Version, Browser und Bildschirmbreite. Keine Daten von Turner:innen.</p>
      </div>
      {me.emailVerified && me.email && <p className="muted">Antworten kommen an {me.email}.</p>}
      <div className="row2">
        <button type="button" className="btn" onClick={onCancel}>Abbrechen</button>
        <button className="btn primary" disabled={busy}>{busy ? 'Wird gesendet …' : 'Feedback senden'}</button>
      </div>
    </form>
  )
}
