import { ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useOutletContext } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, Me, Preferences } from './api'
import { errText } from './act'
import { opts, Select } from './Select'

const HOURS = Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`] as const)
const EVERY = [['1', 'Täglich'], ['2', 'Alle 2 Tage'], ['7', 'Wöchentlich']] as const

/** The part of «Mein Konto» that sets the notifications of the phone app; `app` offers the page to install its test. */
export function Notifications({ app }: { app?: boolean }) {
  const me = useOutletContext<Me>()
  const { hash } = useLocation()
  const box = useRef<HTMLElement>(null)
  const q = useQuery({ queryKey: ['preferences'], queryFn: api.preferences, staleTime: Infinity, gcTime: 0, enabled: !me.actingBy })
  // The router does not scroll to a fragment, and the rows above may grow once the settings arrive.
  useEffect(() => { if (hash === '#benachrichtigungen') box.current?.scrollIntoView() }, [hash, !!q.data])
  const first = me.name.split(' ')[0]
  return (
    <section id="benachrichtigungen" ref={box}>
      <h2>Benachrichtigungen</h2>
      <div className="card orows">
        {me.actingBy && <div><h3>Nur {first || 'die Person selbst'} kann das ändern</h3><p>Benachrichtigungen, Passwort, E-Mail und Schlüssel gehören zum Konto von {first || 'dieser Person'}.</p></div>}
        {q.isLoading && <p className="muted" role="status">Lädt …</p>}
        {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
        {q.data && <Form first={q.data} manager={me.roles.includes('head_coach') || me.roles.includes('club_admin')} />}
        <p className="muted">Sie kommen in der App auf dem Handy an.{app && <> Noch keine App? <Link to="/optionen/app">App im Test installieren</Link></>}</p>
      </div>
    </section>
  )
}

/** A named on/off switch with the settings that only count while it is on. */
const Switch = ({ id, title, sub, on, onChange, children }: { id: string; title: string; sub: string; on: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <div className="orow">
    <div><label htmlFor={id}>{title}</label><span className="muted">{sub}</span></div>
    {on && children}
    <input id={id} className="onoff" type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} />
  </div>
)

function Form({ first, manager }: { first: Preferences; manager: boolean }) {
  const [p, setP] = useState(first)
  const [saved, setSaved] = useState(false)
  const save = useMutation({ mutationFn: api.setPreferences, onSuccess: () => setSaved(true) })
  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(false), 2500)
    return () => clearTimeout(t)
  }, [saved])
  // Every change saves at once, as on the admin pages.
  const set = (n: Partial<Preferences>) => { const next = { ...p, ...n }; setSaved(false); setP(next); save.mutate(next) }
  const openSlots = p.notifyOpenSlots ?? true // The server's defaults apply when a value is missing.
  return (
    <>
      <Switch id="notify-open" title="Eine Gruppe hat keine Leitung" sub="Am Tag des Trainings" on={openSlots} onChange={(v) => set({ notifyOpenSlots: v })}>
        <Select hideLabel label="Uhrzeit, Gruppe ohne Leitung" value={String(p.notifyOpenHour ?? 7)} options={opts(HOURS)} onChange={(v) => set({ notifyOpenHour: Number(v) })} />
      </Switch>
      {manager && (
        <Switch id="notify-att" title="Anwesenheiten sind noch offen" sub="Nur wenn etwas fehlt" on={p.notifyAttendance} onChange={(v) => set({ notifyAttendance: v })}>
          <Select hideLabel label="Häufigkeit" value={String(p.notifyEvery)} options={opts(EVERY)} onChange={(v) => set({ notifyEvery: Number(v) as Preferences['notifyEvery'] })} />
          <Select hideLabel label="Uhrzeit, offene Anwesenheiten" value={String(p.notifyHour)} options={opts(HOURS)} onChange={(v) => set({ notifyHour: Number(v) })} />
        </Switch>
      )}
      {save.isError && <p role="alert" className="error">{errText(save.error)}</p>}
      {saved && !save.isError && <small role="status" className="saved">Gespeichert {'\u2713'}</small>}
    </>
  )
}
