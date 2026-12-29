import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, Me, Preferences } from './api'
import { errText } from './act'
import { Frozen } from './act'
import { Segmented } from './Segmented'
import { opts, Select } from './Select'

const HOURS = Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`] as const)
const EVERY = [['1', 'Täglich'], ['2', 'Alle 2 Tage'], ['7', 'Wöchentlich']] as const

export function Notifications() {
  const me = useOutletContext<Me>()
  const q = useQuery({ queryKey: ['preferences'], queryFn: api.preferences, staleTime: Infinity, gcTime: 0, enabled: !me.actingBy })
  return (
    <div className="att">
      <h2>Benachrichtigungen</h2>
      {me.actingBy && <div className="card"><h3>Nur {me.name.split(' ')[0] || 'die Person selbst'} kann das ändern</h3><p>Benachrichtigungen, Passwort, E-Mail und Schlüssel gehören zum Konto von {me.name.split(' ')[0] || 'dieser Person'}.</p></div>}
      {q.isLoading && <p className="muted" role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{errText(q.error)}</p>}
      {q.data && <Frozen><Form first={q.data} manager={me.roles.includes('head_coach') || me.roles.includes('club_admin')} /></Frozen>}
    </div>
  )
}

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
    <div className="card">
      <div className="nseg"><Segmented label="Wenn eine Gruppe keine Leitung hat" value={openSlots ? '1' : '0'} options={opts([['1', 'Ein'], ['0', 'Aus']])} onChange={(v) => set({ notifyOpenSlots: v === '1' })} /></div>
      {openSlots && <Select label="Uhrzeit am Tag des Trainings" value={String(p.notifyOpenHour ?? 7)} options={opts(HOURS)} onChange={(v) => set({ notifyOpenHour: Number(v) })} />}
      {manager && (
        <>
        <div className="nseg"><Segmented label="Erinnerung an offene Anwesenheiten" value={p.notifyAttendance ? '1' : '0'} options={opts([['1', 'Ein'], ['0', 'Aus']])} onChange={(v) => set({ notifyAttendance: v === '1' })} /></div>
        {p.notifyAttendance && (
          <>
            <Select label="Uhrzeit" value={String(p.notifyHour)} options={opts(HOURS)} onChange={(v) => set({ notifyHour: Number(v) })} />
            <Segmented label="Häufigkeit" value={String(p.notifyEvery)} options={opts(EVERY)} onChange={(v) => set({ notifyEvery: Number(v) as Preferences['notifyEvery'] })} />
          </>
        )}
        </>
      )}
      <p className="muted">Die Benachrichtigungen kommen in der Android-App. Hier im Browser stellst du sie nur ein; die Einstellung gilt für beide.</p>
      {save.isError && <p role="alert" className="error">{errText(save.error)}</p>}
      {saved && !save.isError && <small role="status" className="saved">Gespeichert {'\u2713'}</small>}
    </div>
  )
}
