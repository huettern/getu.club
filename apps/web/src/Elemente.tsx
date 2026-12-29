import { keyState } from './crypto/store'
import { Fragment, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, useOutletContext, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, Element, Me } from './api'
import { hasFeature } from './club'
import { errText } from './act'
import { APPARATUS, appName, buildIndex, cleanTitle, code, Filters, levelName, NO_SW, searchElements } from './elementSearch'
import { usePhone } from './phone'
import { Select } from './Select'
import { Sheet } from './Sheet'
import { useAddTo } from './AddToList'
import { Chips, ElementView, pict } from './Element'

const PAGE = 60
const SW = ['SW4', 'SW5', 'SW6', 'SW7', NO_SW]
const swLabel = (v: string) => (v === NO_SW ? 'Ohne SW (K, B)' : v)

const Search = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
)

export function Head() {
  const me = useOutletContext<Me>()
  return (
    <>
      <h1>Elemente</h1>
      {/* A single tab is not shown as a tab bar. Without the lists feature only the catalogue remains. */}
      {hasFeature(me, 'lists') && (
        <nav className="tabs htabs" aria-label="Bereich">
          <NavLink className="tab" to="/elemente" end>Katalog</NavLink>
          <NavLink className="tab" to="/elemente/uebungen">Übungen und Listen</NavLink>
        </nav>
      )}
    </>
  )
}

// The catalogue rows of the Elemente page.

function Row({ e, phone, checked, current, toggle, open, add }: { e: Element; phone: boolean; checked: boolean; current: boolean; toggle: () => void; open: () => void; add?: () => void }) {
  const body = (
    <>
      {e.pictogram ? <img className="ethumb" loading="lazy" width={112} height={42} alt="" src={pict(e.pictogram, true)} /> : <span className="ethumb" aria-hidden="true" />}
      <span className="etxt">
        <span className="ettl">{cleanTitle(e.title)}</span>
        <span className="emeta"><Chips e={e} /><span>{e.groups.join(' / ')}</span></span>
      </span>
    </>
  )
  return (
    <li className={'erow' + (current ? ' cur' : '')}>
      {add && <label className="eck"><input type="checkbox" checked={checked} onChange={toggle} aria-label={`Auswählen: ${cleanTitle(e.title)}`} /></label>}
      {phone ? <Link className="ebtn" to={`/elemente/${e.id}`}>{body}</Link> : <button type="button" className="ebtn" aria-current={current} onClick={open}>{body}</button>}
      {phone && add && <button type="button" className="eplus" aria-label={`Zu Übung oder Liste: ${cleanTitle(e.title)}`} onClick={(ev) => (ev.currentTarget.focus(), add())}>+</button>}
    </li>
  )
}

/** Options of one filter as buttons; used inside a phone sheet. */
function Choice({ options, value, onPick }: { options: { value: string; label: string; n?: number }[]; value: string[]; onPick: (v: string) => void }) {
  return (
    <div className="eopts">
      {options.map((o) => (
        <button key={o.value} type="button" className="eopt" aria-pressed={value.includes(o.value)} onClick={() => onPick(o.value)}>
          <span>{o.label}</span>{o.n !== undefined && <small>{o.n}</small>}
        </button>
      ))}
    </div>
  )
}

type Sheets = 'g' | 'sw' | 'gr' | 'st'

export function Elemente() {
  const phone = usePhone()
  const me = useOutletContext<Me>()
  const isAdmin = me.roles.includes('club_admin')
  const canAdd = hasFeature(me, 'lists') && !keyState().support // The element picker needs the lists feature.
  const { add, ui } = useAddTo()
  const [params, setParams] = useSearchParams()
  const els = useQuery({ queryKey: ['elements'], queryFn: api.elements, staleTime: Infinity })
  const abbr = useQuery({ queryKey: ['element-abbreviations'], queryFn: api.elementAbbreviations, staleTime: Infinity })
  const [limit, setLimit] = useState(PAGE)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [open, setOpen] = useState<number | null>(null)
  const [sheet, setSheet] = useState<Sheets | null>(null)
  const [help, setHelp] = useState(false)
  const [onlySel, setOnlySel] = useState(false)
  const panel = useRef<HTMLElement>(null)
  // On narrow desktops the panel wraps below the list, so scroll it into view.
  useEffect(() => { if (open) panel.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [open])

  const q = params.get('q') ?? ''
  const app = APPARATUS.some(([c]) => c === params.get('g')) ? params.get('g')! : ''
  const f: Filters = {
    app,
    sw: (params.get('sw') ?? '').split(',').filter((v) => SW.includes(v)),
    group: app ? params.get('gr') ?? '' : '',
    level: params.get('st') ?? '',
  }
  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k)
    setParams(n, { replace: true })
  }
  const key = params.toString()
  useEffect(() => setLimit(PAGE), [key])

  const index = useMemo(() => buildIndex(els.data ?? []), [els.data])
  const r = useMemo(() => searchElements(index, q, abbr.data ?? [], f), [index, abbr.data, q, key]) // eslint-disable-line react-hooks/exhaustive-deps
  const levels = useMemo(() => [...new Set((els.data ?? []).flatMap((e) => e.levels))].sort((a, b) => a.localeCompare(b, 'de', { numeric: true })), [els.data])
  const groups = useMemo(() => [...new Set((els.data ?? []).filter((e) => e.apparatus === app).flatMap((e) => e.groups))], [els.data, app])

  const setApp = (v: string) => set({ g: v, gr: '' })
  const toggleSw = (v: string) => set({ sw: (f.sw.includes(v) ? f.sw.filter((x) => x !== v) : [...f.sw, v]).join(',') })
  const filtered = q.trim() !== '' || app || f.sw.length || f.group || f.level
  const reset = () => setParams({}, { replace: true })
  const toggle = (id: number) => setSel((s) => (s.delete(id) || s.add(id), new Set(s)))
  // The selection survives searches and filters, so it can be shown on its own.
  const list = onlySel ? (els.data ?? []).filter((e) => sel.has(e.id)) : r.results
  const shown = list.slice(0, limit)

  const loaded = !!els.data // No counts before the catalogue has loaded, because «0» would read as «no elements».
  const appOpts = [{ value: '', label: 'Alle Geräte', n: loaded ? r.total : undefined }, ...APPARATUS.map(([c, n]) => ({ value: c as string, label: `${c.toUpperCase()} ${n}`, n: loaded ? r.counts[c] ?? 0 : undefined }))]
  const swOpts = SW.map((v) => ({ value: v, label: swLabel(v) }))
  const grOpts = [{ value: '', label: 'Alle Gruppen' }, ...groups.map((g) => ({ value: g, label: g }))]
  const stOpts = [{ value: '', label: 'Alle' }, ...levels.map((l) => ({ value: l, label: levelName(l) ? `${l} · ${levelName(l)}` : l }))]
  const chip = (s: Sheets, label: string, val: string, on: boolean) => (
    <button type="button" className={'fchip' + (on ? ' on' : '')} aria-haspopup="dialog" onClick={(e) => (e.currentTarget.focus(), setSheet(s))}>
      {label}{val && `: ${val}`} <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 9l6 6 6-6" /></svg>
    </button>
  )
  const done = (body: ReactNode, label: string, multi?: boolean) => (
    <Sheet label={label} onClose={() => setSheet(null)} head={<h2>{label}</h2>}>
      {body}
      {multi && <button type="button" className="btn primary" onClick={() => setSheet(null)}>Fertig</button>}
    </Sheet>
  )
  const pick = (fn: (v: string) => void) => (v: string) => (fn(v), setSheet(null))

  return (
    <>
      <Head />
      <div className="esearch">
        <Search />
        <label className="sr" htmlFor="esuche">Elemente suchen</label>
        <input id="esuche" type="search" value={q} onChange={(e) => set({ q: e.target.value })} autoComplete="off" placeholder="Suchen: z. B. «rolle rw», «salto vw geh», «sw6 kippe», «#222»" />
        <button type="button" className="ehelp" aria-expanded={help} aria-controls="eabk" aria-label="Abkürzungen anzeigen" onClick={() => setHelp(!help)}>?</button>
      </div>
      {help && (
        <div className="epop" id="eabk" role="region" aria-label="Abkürzungen">
          <dl>{(abbr.data ?? []).map((a) => <Fragment key={a.abbr}><dt>{a.abbr}</dt><dd>{a.expansion}</dd></Fragment>)}</dl>
          <p className="muted">½ = 1/2 = halb. Gross/klein und Umlaute sind egal.</p>
        </div>
      )}
      <p className="ehint" role="status">
        {r.exps.length > 0 && <>Gesucht nach: {r.exps.map((x) => <span key={x.from} className="exp"><span className="muted">{x.from}</span> → <strong>{x.to}</strong></span>)}</>}
      </p>

      {phone ? (
        <div className="fchips scroll" role="group" aria-label="Filter">
          {chip('g', 'Gerät', code(app), !!app)}
          {chip('sw', 'Schwierigkeit', f.sw.length ? String(f.sw.length) : '', f.sw.length > 0)}
          {chip('gr', 'Gruppe', f.group, !!f.group)}
          {chip('st', 'Stufe', f.level, !!f.level)}
        </div>
      ) : (
        <div className="efilters">
          <div className="ef">
            <span className="lab" id="lg">Gerät</span>
            <div className="fchips" role="group" aria-labelledby="lg">
              {appOpts.map((o) => (
                <button key={o.value} type="button" className="fchip" aria-pressed={app === o.value} title={APPARATUS.find(([c]) => c === o.value)?.[1]} disabled={o.n === 0 && app !== o.value} onClick={() => setApp(o.value)}>
                  {o.value ? o.value.toUpperCase() : 'Alle'} {o.n === undefined ? <span className="eskel" aria-hidden="true" /> : <span>{o.n}</span>}
                </button>
              ))}
            </div>
          </div>
          <div className="ef">
            <span className="lab" id="lsw">Schwierigkeit</span>
            <div className="fchips" role="group" aria-labelledby="lsw">
              {SW.map((v) => <button key={v} type="button" className="fchip" aria-pressed={f.sw.includes(v)} onClick={() => toggleSw(v)}>{swLabel(v)}</button>)}
            </div>
          </div>
          {app && <div className="ef grow"><Select label={`Elementgruppe (${appName(app)})`} value={f.group} options={grOpts} onChange={(v) => set({ gr: v })} /></div>}
          <div className="ef grow"><Select label="Stufe" value={f.level} options={stOpts} onChange={(v) => set({ st: v })} /></div>
        </div>
      )}
      {sheet === 'g' && done(<Choice options={appOpts} value={[app]} onPick={pick(setApp)} />, 'Gerät')}
      {sheet === 'sw' && done(<Choice options={swOpts} value={f.sw} onPick={toggleSw} />, 'Schwierigkeit', true)}
      {sheet === 'gr' && done(app ? <Choice options={grOpts} value={[f.group]} onPick={pick((v) => set({ gr: v }))} /> : <p className="muted">Wähle zuerst ein Gerät.</p>, 'Elementgruppe')}
      {sheet === 'st' && done(<Choice options={stOpts} value={[f.level]} onPick={pick((v) => set({ st: v }))} />, 'Stufe')}

      {els.isLoading && <p className="muted" role="status">Lädt …</p>}
      {els.isError && <p className="error" role="alert">{errText(els.error)}</p>}
      {els.data && (
        <div className="ecols">
          <section className="ecard" aria-label="Treffer">
            <div className="ecount">
              <p role="status"><strong>{list.length}</strong> {onlySel ? 'ausgewählte ' : ''}Elemente</p>
              {filtered && <button type="button" className="link" onClick={reset}>Filter zurücksetzen</button>}
            </div>
            {canAdd && <p className="muted ehint2">{sel.size === 0 ? 'Auswählen, um zu Übung/Liste hinzuzufügen' : `${sel.size} ausgewählt`}</p>}
            {els.data.length === 0 ? (
              <div className="eempty">
                <strong>Der Elementkatalog ist noch leer.</strong>
                <p className="muted">{isAdmin ? <>Lade ihn unter <Link to="/admin/elemente">Optionen › Elemente-Verwaltung</Link>.</> : 'Ein Admin lädt ihn unter «Optionen › Elemente-Verwaltung».'}</p>
              </div>
            ) : list.length === 0 ? (
              <div className="eempty">
                <strong>Kein Element gefunden.</strong>
                <p className="muted">Weniger Wörter versuchen oder Filter zurücksetzen. Gesucht wird im Titel und in der Elementgruppe.</p>
                <button type="button" className="btn" onClick={reset}>Alles zurücksetzen</button>
              </div>
            ) : (
              <ul className="elist">
                {shown.map((e) => <Row key={e.id} e={e} phone={phone} checked={sel.has(e.id)} current={open === e.id} toggle={() => toggle(e.id)} open={() => setOpen(e.id)} add={canAdd ? () => add([e.id]) : undefined} />)}
              </ul>
            )}
            {/* shortcut: the list renders every row, not a virtual list, upgrade if 888 rows prove slow on old phones. */}
            {list.length > limit && <button type="button" className="btn emore" onClick={() => setLimit(limit + PAGE)}>Weitere anzeigen ({list.length - limit})</button>}
          </section>
          {!phone && (
            <aside className="epanel" aria-label="Element" ref={panel}>
              {open && <button type="button" className="link eclose" onClick={() => setOpen(null)}>Schliessen ×</button>}
              {open ? <ElementView id={open} add={add} full /> : <p className="muted">Element in der Liste antippen, um es hier zu sehen.</p>}
            </aside>
          )}
        </div>
      )}
      {canAdd && sel.size > 0 && (
        <div className="ebar" role="region" aria-label="Auswahl">
          <button type="button" className="eviewsel" aria-pressed={onlySel} onClick={() => setOnlySel(!onlySel)}>{sel.size} ausgewählt · {onlySel ? 'Alle Treffer zeigen' : 'Auswahl anzeigen'}</button>
          <button type="button" className="btn primary" onClick={(ev) => (ev.currentTarget.focus(), add([...sel]))}>Zu Übung/Liste hinzufügen</button>
          <button type="button" className="btn" onClick={() => (setSel(new Set()), setOnlySel(false))}>Auswahl aufheben</button>
        </div>
      )}
      {ui}
    </>
  )
}
