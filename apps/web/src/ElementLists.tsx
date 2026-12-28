import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, ResourceCode, ElementList, ElementListSummary, ListCategory, PersonRef } from './api'
import { errText, Frozen } from './act'
import { APPARATUS, buildIndex, cleanTitle, code, searchElements } from './elementSearch'
import { CAT_LABEL, duplicates, Item, MAX_ITEMS, move, validate, when } from './listEdit'
import { CATS, checkRoutine } from './routineCheck'
import { groupLabel } from './gymnasts'
import { norm } from './search'
import { usePhone } from './phone'
import { Segmented } from './Segmented'
import { Select } from './Select'
import { Sheet } from './Sheet'
import { Chips, pict } from './Element'
import { Head } from './Elemente'
import { useLeaveGuard } from './useLeaveGuard'

const app = (a: string | null) => code(a) || 'gemischt'
const kindName = (k: string) => (k === 'routine' ? 'Übung' : 'Liste')
const assignees = (l: { people: PersonRef[]; groups: PersonRef[] }) => {
  const n = [...l.people, ...l.groups].map((x) => x.name)
  return n.length > 2 ? `${n.length} Zuweisungen` : n.join(', ')
}
const elements = (n: number) => `${n} ${n === 1 ? 'Element' : 'Elemente'}`
const meta = (l: ElementListSummary) => [app(l.apparatus), l.category && CAT_LABEL[l.category], elements(l.itemCount), assignees(l)].filter(Boolean).join(' · ')

const DESC: Record<string, string> = {
  routine: 'Eine Übung ist ein Ablauf an einem Gerät, die Reihenfolge ist die Wettkampfübung.',
  list: 'Eine Liste sammelt Elemente in beliebiger Reihenfolge, auch von mehreren Geräten.',
}

function Rows({ lists, current }: { lists: ElementListSummary[]; current?: string }) {
  const [f, setF] = useState('')
  const shown = lists.filter((l) => norm(l.name).includes(norm(f)))
  const group = (kind: string, title: string) => {
    const g = shown.filter((l) => l.kind === kind)
    return g.length > 0 && (
      <section aria-label={title}>
        <h2 className="ue-lab">{title}</h2>
        <p className="ue-desc">{DESC[kind]}</p>
        <ul className="ue-rows">
          {g.map((l) => (
            <li key={l.id}>
              <Link to={`/elemente/uebungen/${l.id}`} aria-current={l.id === current ? 'page' : undefined} className={l.id === current ? 'on' : ''}>
                <strong>{l.name}</strong>
                <span className="muted">{meta(l)}</span>
                <span className="muted">Geändert von {l.updatedBy.name}, {when(l.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  return (
    <>
      <input type="search" aria-label="Übungen und Listen filtern" placeholder="Filtern …" value={f} onChange={(e) => setF(e.target.value)} />
      {group('routine', 'Übungen')}
      {group('list', 'Listen')}
    </>
  )
}

function useLists() {
  return useQuery({ queryKey: ['element-lists'], queryFn: api.elementLists })
}

function NewButton() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  const phone = usePhone()
  const [step, setStep] = useState<'' | 'kind' | 'app'>('')
  const [app, setApp] = useState('')
  const [busy, setBusy] = useState(false) // A double tap creates one.
  const go = async (kind: 'routine' | 'list') => {
    setBusy(true)
    try {
      const l = await api.createElementList(kind === 'routine' ? 'Neue Übung' : 'Neue Liste', kind, kind === 'routine' ? (app as ResourceCode) : null)
      qc.invalidateQueries({ queryKey: ['element-lists'] })
      nav(`/elemente/uebungen/${l.id}`)
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button data-write type="button" className="btn primary" onClick={() => (setErr(''), setStep('kind'))}>Neue Übung oder Liste</button>
      {err && <p className="error" role="alert">{err}</p>}
      {step && (
        <Sheet label="Neu anlegen" modal={!phone} onClose={() => setStep('')} head={<h2>{step === 'kind' ? 'Was möchtest du anlegen?' : 'Neue Übung: Gerät'}</h2>}>
          {step === 'kind' ? (
            <ul className="eopts">
              <li><button type="button" className="eopt" onClick={() => setStep('app')}><span><strong>Übung</strong><br /><small>{DESC.routine}</small></span></button></li>
              <li><button type="button" className="eopt" disabled={busy} onClick={() => go('list')}><span><strong>Liste</strong><br /><small>{DESC.list}</small></span></button></li>
            </ul>
          ) : (
            <>
              <Select label="Gerät" value={app} options={APPARATUS.map(([value, label]) => ({ value, label }))} onChange={setApp} />
              <button type="button" className="btn primary" disabled={!app || busy} onClick={() => go('routine')}>Anlegen</button>
            </>
          )}
        </Sheet>
      )}
    </>
  )
}

export function ElementeLists() {
  const lists = useLists()
  return (
    <>
      <Head />
      <div className="ue-page">
        <NewButton />
        {lists.isLoading && <p className="muted" role="status">Lädt …</p>}
        {lists.isError && <p className="error" role="alert">{errText(lists.error)}</p>}
        {lists.data && (lists.data.length === 0
          ? <p className="muted">Noch keine Übungen oder Listen. Leg die erste an: im Katalog Elemente auswählen und «Hinzufügen».</p>
          : <Rows lists={lists.data} />)}
      </div>
    </>
  )
}

// The list editor.

type Draft = { kind: 'routine' | 'list'; name: string; apparatus: ResourceCode | null; category: ListCategory | null; items: Item[]; people: PersonRef[]; groups: PersonRef[] }
const toDraft = (l: ElementList): Draft => ({ ...l, items: l.items.map((i) => ({ id: i.id, element: i.element, note: i.note ?? '' })) })

/** Catalogue search for adding elements. It uses the same engine as the catalogue, pre-filtered to the list's Gerät (apparatus). */
function AddPanel({ apparatus, onAdd, full }: { apparatus: ResourceCode | null; onAdd: (e: Item['element']) => void; full?: boolean }) {
  const els = useQuery({ queryKey: ['elements'], queryFn: api.elements, staleTime: Infinity })
  const abbr = useQuery({ queryKey: ['element-abbreviations'], queryFn: api.elementAbbreviations, staleTime: Infinity })
  const [q, setQ] = useState('')
  const [added, setAdded] = useState('')
  const index = useMemo(() => buildIndex(els.data ?? []), [els.data])
  const r = useMemo(() => searchElements(index, q, abbr.data ?? [], { app: apparatus ?? '', sw: [], group: '', level: '' }), [index, abbr.data, q, apparatus])
  return (
    <>
      <label className="sr" htmlFor={'ue-q' + (full ? 'f' : '')}>Im Katalog suchen</label>
      <input id={'ue-q' + (full ? 'f' : '')} data-autofocus type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" placeholder="Suchen, z. B. «salto vw»" />
      <p className="muted">Gleiche Suche wie im Katalog{apparatus ? `, vorgefiltert auf ${code(apparatus)}` : ''}.</p>
      {els.isLoading && <p className="muted" role="status">Lädt …</p>}
      {els.isError && <p className="error" role="alert">{errText(els.error)}</p>}
      <ul className="ue-cands">
        {r.results.slice(0, 30).map((e) => (
          <li key={e.id}>
            {e.pictogram ? <img loading="lazy" width={84} height={32} alt="" src={pict(e.pictogram, true)} /> : <span aria-hidden="true" />}
            <span className="ue-t"><span>{cleanTitle(e.title)}</span><span className="emeta"><Chips e={e} /></span></span>
            <button type="button" className="btn icon" aria-label={`${cleanTitle(e.title)} hinzufügen`} onClick={() => (onAdd(e), setAdded(`${cleanTitle(e.title)} hinzugefügt.`))}>+</button>
          </li>
        ))}
      </ul>
      {r.results.length > 30 && <p className="muted">Weitere Treffer: Suche eingrenzen.</p>}
      <p className="sr" role="status">{added}</p>
    </>
  )
}

function Check({ d }: { d: Draft }) {
  const cat = d.category
  const res = useMemo(() => (d.kind === 'routine' && d.apparatus && cat ? checkRoutine(d.apparatus, cat, d.items.map((i) => ({ elementId: i.element.id })), new Map(d.items.map((i) => [i.element.id, i.element]))) : null), [d.kind, d.apparatus, cat, d.items])
  if (d.kind !== 'routine' || !d.apparatus) return null
  const name = APPARATUS.find(([c]) => c === d.apparatus)?.[1]
  const icon = { ok: '✓', miss: '✗', check: '?', info: 'i' } as const
  const word = { ok: 'erfüllt', miss: 'fehlt', check: 'von Hand prüfen', info: 'Hinweis' } as const
  return (
    <section className="ue-check" aria-labelledby="ue-pruef">
      <h3 id="ue-pruef">Prüfung für {cat ? CAT_LABEL[cat] : 'Kategorie'} · {name}</h3>
      {!res ? <p className="muted">Wähle eine Kategorie, um die Übung zu prüfen.</p> : (
        <>
          <p className="muted">{res.format}{res.totalDeduction > 0 && <> · <strong>Abzug total {res.totalDeduction.toFixed(2)}</strong></>}</p>
          <ul>
            {res.checks.map((c, i) => (
              <li key={i} className={c.status}>
                <span aria-hidden="true" className="ue-ic">{icon[c.status]}</span>
                <span><span className="sr">{word[c.status]}: </span>{c.label}{c.status === 'miss' && c.deduction ? ` (−${c.deduction.toFixed(2)})` : ''}{c.text !== c.label && <><br /><span className="muted">{c.text}</span></>}</span>
                <span className="muted">{c.section}</span>
              </li>
            ))}
          </ul>
          <p className="muted">Nach STV «Weisungen Einzelgeräteturnen 2026». ✓ erfüllt · ✗ fehlt (mit Abzug) · ? von Hand prüfen. Hinweis, kein Ersatz für das Kampfgericht.</p>
        </>
      )}
    </section>
  )
}

function Editor({ list, all }: { list: ElementList; all: ElementListSummary[] }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const phone = usePhone()
  const [d, setD] = useState<Draft>(() => toDraft(list))
  const [base, setBase] = useState(list)
  const [err, setErr] = useState('')
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [adding, setAdding] = useState(false)
  const gym = useQuery({ queryKey: ['gymnasts'], queryFn: api.participants })
  const groups = (useQuery({ queryKey: ['groups'], queryFn: api.groups }).data ?? []).filter((g) => !g.archived)
  const set = (p: Partial<Draft>) => (setD((x) => ({ ...x, ...p })), setSaved(''))
  const dup = useMemo(() => duplicates(d.items), [d.items])
  const dirty = JSON.stringify(d) !== JSON.stringify(toDraft(base))
  const setItems = (items: Item[]) => set({ items })
  const adopt = (l: ElementList) => (setBase(l), setD(toDraft(l)), setStale(false), setErr(''))

  const input = () => ({
    kind: d.kind, name: d.name.trim(), apparatus: d.apparatus, category: d.kind === 'routine' ? d.category : null,
    items: d.items.map((i) => ({ id: i.id, elementId: i.element.id, note: i.note.trim() || null })), people: d.people.map((p) => p.id), groups: d.groups.map((g) => g.id),
  })
  const refresh = () => { qc.invalidateQueries({ queryKey: ['element-lists'] }); qc.invalidateQueries({ queryKey: ['element'] }) }
  const save = async () => {
    const v = validate(d)
    if (v) return (setErr(v), false)
    setBusy(true)
    setErr('')
    try {
      const l = await api.saveElementList(list.id, { ...input(), updatedAt: base.updatedAt })
      adopt(l)
      qc.setQueryData(['element-list', list.id], l)
      setSaved('Gespeichert.')
      return true
    } catch (e) {
      if (e instanceof ApiError && e.code === 'list_stale') setStale(true)
      else setErr(errText(e))
      return false
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const leave = useLeaveGuard({ dirty, summary: `«${d.name}» ist noch nicht gespeichert.`, save, busy })
  const reload = async () => adopt(await qc.fetchQuery({ queryKey: ['element-list', list.id], queryFn: () => api.elementList(list.id), staleTime: 0 }))
  const del = async () => {
    try {
      await api.deleteElementList(list.id)
      qc.removeQueries({ queryKey: ['element-list', list.id] })
      refresh()
      void leave.allow(() => nav('/elemente/uebungen'))
    } catch (e) {
      setErr(errText(e))
    }
  }
  const add = (e: Item['element']) => d.items.length >= MAX_ITEMS ? setErr(`Höchstens ${MAX_ITEMS} Elemente.`) : setItems([...d.items, { element: e, note: '' }])

  const people = (gym.data ?? []).filter((g) => !g.archived && !d.people.some((p) => p.id === g.id)).map((g) => ({ value: g.id, label: g.name }))
  const grp = groups.filter((g) => !d.groups.some((x) => x.id === g.id)).map((g) => ({ value: g.id, label: groupLabel(g) }))
  const isU = d.kind === 'routine'

  const editor = (
    <section className="ue-ed ecard" aria-label="Editor"><Frozen>
      <div className="ue-fields">
        <label className="ue-name"><span className="sel-l">Name</span><input type="text" maxLength={120} value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <Segmented label="Art" value={d.kind} options={[{ value: 'routine', label: 'Übung' }, { value: 'list', label: 'Liste' }]} onChange={(v) => set({ kind: v as Draft['kind'] })} />
        <Select label="Gerät" value={d.apparatus ?? ''} placeholder="Gerät wählen …" options={[...(isU ? [] : [{ value: '', label: 'Gemischt' }]), ...APPARATUS.map(([c, n]) => ({ value: c, label: `${c.toUpperCase()} · ${n}` }))]} onChange={(v) => set({ apparatus: (v || null) as ResourceCode | null })} />
        {isU && <Select label="Geturnt in Kategorie" value={d.category ?? ''} placeholder="Kategorie wählen …" options={CATS.map((c) => ({ value: c, label: CAT_LABEL[c] }))} onChange={(v) => set({ category: v as ListCategory })} />}
      </div>
      <div className="ue-assign">
        <span className="sel-l">Zugewiesen an</span>
        <ul className="ue-pills">
          {[...d.people.map((p) => ({ ...p, g: false })), ...d.groups.map((p) => ({ ...p, g: true }))].map((p) => (
            <li key={p.id} className="ue-pill">{p.name}{p.g && ' (Gruppe)'} <button type="button" aria-label={`${p.name} entfernen`} onClick={() => set(p.g ? { groups: d.groups.filter((x) => x.id !== p.id) } : { people: d.people.filter((x) => x.id !== p.id) })}>×</button></li>
          ))}
        </ul>
        <div className="ue-pick">
          <Select label="Turner:in hinzufügen" value="" recent="people" options={people} placeholder="Turner:in wählen …" onChange={(v) => { const g = gym.data?.find((x) => x.id === v); if (g && d.people.length < 50) set({ people: [...d.people, { id: g.id, name: g.name }] }) }} />
          <Select label="Gruppe hinzufügen" value="" options={grp} placeholder="Gruppe wählen …" onChange={(v) => { const g = groups.find((x) => x.id === v); if (g && d.groups.length < 20) set({ groups: [...d.groups, { id: g.id, name: g.name }] }) }} />
        </div>
      </div>
      <p className="muted">Geändert von {base.updatedBy.name}, {when(base.updatedAt)}</p>

      <h2 className="ue-h">{elements(d.items.length)} <span className="muted">· {isU ? 'Reihenfolge = Wettkampfübung' : 'Reihenfolge frei'}</span></h2>
      {d.items.length === 0 && <p className="muted">Noch keine Elemente. Such rechts oder im Katalog und füge welche hinzu.</p>}
      <ol className="ue-items">
        {d.items.map((it, i) => (
          <li key={i} className="ue-item">
            <span className="ue-n" aria-hidden="true">{isU ? i + 1 : '•'}</span>
            {it.element.pictogram ? <img loading="lazy" width={84} height={32} alt="" src={pict(it.element.pictogram, true)} /> : <span aria-hidden="true" />}
            <div className="ue-t">
              <Link to={`/elemente/${it.element.id}`}>{cleanTitle(it.element.title)}</Link>
              <span className="emeta"><Chips e={it.element} />
                {dup.has(i) && <span className="ue-warn">doppelt</span>}
                {it.element.withdrawn && <span className="ue-warn">nicht mehr im Katalog</span>}
                {isU && d.apparatus && it.element.apparatus !== d.apparatus && <span className="ue-warn">anderes Gerät</span>}
              </span>
              <input type="text" maxLength={200} aria-label={`Notiz zu ${cleanTitle(it.element.title)}`} placeholder="Notiz (z. B. Verbindung, Hilfestellung)" value={it.note} onChange={(e) => setItems(d.items.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
            </div>
            <div className="ue-btns">
              <button type="button" className="btn icon" aria-label={`${cleanTitle(it.element.title)} nach oben`} disabled={i === 0} onClick={() => setItems(move(d.items, i, -1))}>↑</button>
              <button type="button" className="btn icon" aria-label={`${cleanTitle(it.element.title)} nach unten`} disabled={i === d.items.length - 1} onClick={() => setItems(move(d.items, i, 1))}>↓</button>
              <button type="button" className="btn icon danger" aria-label={`${cleanTitle(it.element.title)} entfernen`} onClick={() => setItems(d.items.filter((_, j) => j !== i))}>×</button>
            </div>
          </li>
        ))}
      </ol>
      {phone && <button data-write type="button" className="btn" onClick={() => setAdding(true)}>Element hinzufügen</button>}

      <Check d={d} />

      {stale && (
        <div className="ue-stale" role="alert">
          <p className="error">{errText(new ApiError(409, 'list_stale'))}</p>
          <button type="button" className="btn" onClick={reload}>Neu laden</button>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      <p className="sr" role="status">{saved}</p>
      <div className="ue-bar">
        <button data-write type="button" className="btn primary" disabled={busy || !dirty} onClick={save}>Speichern</button>
        <Link className="btn" to={`/elemente/uebungen/${list.id}/drucken`}>Drucken</Link>
        {saved && <span className="muted">{saved}</span>}
        {dirty && !saved && <span className="muted">Nicht gespeichert</span>}
        {confirm ? (
          <>
            <span>«{base.name}» wirklich löschen?</span>
            <button type="button" className="btn danger" onClick={del}>Ja, löschen</button>
            <button type="button" className="btn" onClick={() => setConfirm(false)}>Abbrechen</button>
          </>
        ) : <button data-write type="button" className="btn danger" onClick={() => setConfirm(true)}>Löschen</button>}
      </div>
    </Frozen></section>
  )

  return (
    <div className="ecols ue-cols">
      {!phone && <aside className="ue-side ecard" aria-label="Alle Übungen und Listen"><NewButton /><Rows lists={all} current={list.id} /></aside>}
      {editor}
      {leave.ui}
      {!phone && <aside className="ue-add ecard" aria-labelledby="ue-add"><h2 id="ue-add" className="ue-h">Element hinzufügen</h2><AddPanel apparatus={d.apparatus} onAdd={add} /></aside>}
      {adding && (
        <Sheet label="Element hinzufügen" full onClose={() => setAdding(false)} head={<h2>Element hinzufügen</h2>}>
          <AddPanel apparatus={d.apparatus} onAdd={add} full />
          <button type="button" className="btn primary" onClick={() => setAdding(false)}>Fertig</button>
        </Sheet>
      )}
    </div>
  )
}

export function ElementListEditor() {
  const { id = '' } = useParams()
  const q = useQuery({ queryKey: ['element-list', id], queryFn: () => api.elementList(id) })
  const all = useLists()
  return (
    <>
      <Head />
      <p><Link to="/elemente/uebungen">‹ Alle Übungen und Listen</Link></p>
      {q.isLoading && <p className="muted" role="status">Lädt …</p>}
      {q.isError && <p className="error" role="alert">{q.error instanceof ApiError && q.error.code === 'not_found' ? 'Diese Übung gibt es nicht (mehr).' : errText(q.error)}</p>}
      {q.data && <Editor key={q.data.id} list={q.data} all={all.data ?? []} />}
    </>
  )
}
