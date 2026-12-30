import { KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePhone } from './phone'
import { Sheet } from './Sheet'
import { highlight, search as find } from './search'

export type Opt = { value: string; label: string; sub?: string }
export const opts = (t: readonly (readonly [string, string])[]): Opt[] => t.map(([value, label]) => ({ value, label }))

const KEEP = 3
export const recentsOf = (key?: string): string[] => {
  try {
    return key ? JSON.parse(localStorage.getItem('getu.recent.' + key) ?? '[]') : []
  } catch {
    return []
  }
}
export const remember = (key: string, v: string) => {
  try {
    localStorage.setItem('getu.recent.' + key, JSON.stringify([v, ...recentsOf(key).filter((x) => x !== v)].slice(0, KEEP)))
  } catch { /* In private mode the list simply stays empty. */ }
}

type Row = { head: string } | { o: Opt } | { create: string }

/**
 * A dropdown: a popover under the field on desktop, a `Sheet` on phones. The search field appears above 10 options, and always for lists with `recent` (people).
 * `recent` is the localStorage key of a person list, which shows «Zuletzt gewählt» (recently chosen) above «Alle Personen (n)» (all people). `create` adds a last row that links away.
 */
export function Select({ label, value, options, onChange, placeholder = 'Wählen …', hideLabel, search, recent, create, again }: {
  label: string
  value: string
  options: Opt[]
  onChange: (v: string) => void
  placeholder?: string
  hideLabel?: boolean
  search?: boolean
  recent?: string
  create?: { label: (q: string) => string; href: string }
  /** A value that calls `onChange` even when it is already chosen, for an option that opens a dialog. */
  again?: string
}) {
  const phone = usePhone()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const [at, setAt] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number }>()
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const buf = useRef({ s: '', t: 0 })
  const hasSearch = search ?? (!!recent || options.length > 10)
  const query = hasSearch ? q.trim() : ''
  const cur = options.find((o) => o.value === value)

  const { rows, flat } = useMemo(() => {
    const rows: Row[] = []
    let flat: Opt[]
    if (query) {
      const by = new Map(options.map((o) => [o.value, o]))
      flat = find(options.map((o) => ({ id: o.value, name: o.label, sub: o.sub ?? '' })), query).map((i) => by.get(i.id)!)
      rows.push(...flat.map((o) => ({ o })))
    } else if (recent) {
      const ids = recentsOf(recent)
      const rec = ids.flatMap((v) => options.filter((o) => o.value === v && v !== ''))
      const rest = options.filter((o) => !rec.includes(o))
      const real = options.filter((o) => o.value !== '')
      if (rec.length) rows.push({ head: 'Zuletzt gewählt' }, ...rec.map((o) => ({ o })))
      rows.push({ head: `Alle Personen (${real.length})` }, ...rest.map((o) => ({ o })))
      flat = [...rec, ...rest]
    } else {
      flat = options
      rows.push(...options.map((o) => ({ o })))
    }
    if (create && query) rows.push({ create: create.label(query) })
    return { rows, flat }
  }, [options, query, recent, create, open])
  const nCreate = create && query ? 1 : 0
  const last = flat.length + nCreate - 1
  const at_ = Math.min(hi, Math.max(last, 0))

  const place = () => {
    const r = btn.current!.getBoundingClientRect()
    const below = innerHeight - r.bottom - 12
    setAt(below < 220 && r.top > below ? { left: r.left, width: r.width, bottom: innerHeight - r.top + 4, max: Math.min(300, r.top - 12) } : { left: r.left, width: r.width, top: r.bottom + 4, max: Math.min(300, below) })
  }
  const close = (refocus = true) => {
    setOpen(false)
    setQ('')
    if (refocus && !phone) btn.current?.focus()
  }
  const show = () => {
    setHi(Math.max(0, flat.findIndex((o) => o.value === value)))
    if (!phone) place()
    setOpen(true)
  }
  const pick = (o: Opt) => {
    if (recent && o.value) remember(recent, o.value)
    close()
    if (o.value !== value || o.value === again) onChange(o.value)
  }

  useEffect(() => {
    if (!open) return
    // The Sheet focuses its close button first, but a phone user needs the search field.
    if (phone) {
      setTimeout(() => (hasSearch ? document.getElementById(id + 's')?.querySelector('input') : document.getElementById(id))?.focus())
      return
    }
    // Without a search field the list itself takes the focus, so that a screen reader follows its `aria-activedescendant`.
    ;(pop.current?.querySelector<HTMLElement>('input') ?? document.getElementById(id))?.focus({ preventScroll: true })
    const t0 = Date.now()
    const away = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(false) }
    // Opening can scroll the page once (scrollIntoView of the selected option), and that scroll must not close the popup.
    const scroll = (e: Event) => { if (!pop.current?.contains(e.target as Node) && (e.type === 'resize' || Date.now() - t0 > 400)) close(false) }
    document.addEventListener('mousedown', away)
    addEventListener('scroll', scroll, true)
    addEventListener('resize', scroll)
    return () => (document.removeEventListener('mousedown', away), removeEventListener('scroll', scroll, true), removeEventListener('resize', scroll))
  }, [open, phone])
  useEffect(() => { document.getElementById(`${id}-${at_}`)?.scrollIntoView({ block: 'nearest' }) }, [at_, open])

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), setHi(Math.min(last, at_ + 1)))
    else if (e.key === 'ArrowUp') (e.preventDefault(), setHi(Math.max(0, at_ - 1)))
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (at_ < flat.length) flat[at_] && pick(flat[at_])
      else if (create) location.assign(create.href)
    } else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), close())
    else if (e.key === 'Tab' && !phone) close() // Focus is back on the field before the browser moves it on.
    else if (!hasSearch && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const b = buf.current
      b.s = Date.now() - b.t > 700 ? e.key : b.s + e.key
      b.t = Date.now()
      const k = b.s.toLowerCase()
      const i = flat.findIndex((o) => o.label.toLowerCase().startsWith(k))
      if (i >= 0) setHi(i)
    }
  }

  let n = -1
  const list = (
    <>
      {hasSearch && (
        <div className="sel-search">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <input value={q} onChange={(e) => (setQ(e.target.value), setHi(0))} placeholder="Suchen …" aria-label={`${label} suchen`} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={`${id}-${at_}`} autoComplete="off" />
          {q && <button type="button" className="sel-clear" aria-label="Suche leeren" onClick={() => (setQ(''), setHi(0))}>×</button>}
        </div>
      )}
      {hasSearch && <div role="status" className="sel-status">{query ? (flat.length === 1 ? '1 Treffer' : `${flat.length} Treffer`) : ''}</div>}
      <div id={id} role="listbox" aria-label={label} className="sel-list" style={phone ? undefined : { maxHeight: at?.max }} tabIndex={hasSearch ? -1 : 0} aria-activedescendant={hasSearch ? undefined : `${id}-${at_}`}>
        {query && flat.length === 0 && <p className="sel-none">Keine Treffer für «{query}»</p>}
        {rows.map((r, k) => {
          if ('head' in r) return <div key={'h' + k} role="presentation" className="sel-head">{r.head}</div>
          const i = ++n
          if ('create' in r) return <a key="create" id={`${id}-${i}`} role="option" aria-selected={false} className={'sel-opt create' + (i === at_ ? ' hi' : '')} href={create!.href}>{r.create}</a>
          const [a, m, z] = highlight(r.o.label, query)
          return (
            <div key={r.o.value + k} id={`${id}-${i}`} role="option" aria-selected={r.o.value === value} className={'sel-opt' + (i === at_ ? ' hi' : '')} onMouseMove={() => setHi(i)} onClick={() => pick(r.o)}>
              <span className="sel-t"><span>{a}{m && <mark>{m}</mark>}{z}</span>{r.o.sub && <small>{r.o.sub}</small>}</span>
              {r.o.value === value && <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg>}
            </div>
          )
        })}
      </div>
    </>
  )

  return (
    <div className="sel">
      <span id={id + 'l'} className={hideLabel ? 'sr' : 'sel-l'}>{label}</span>
      <button ref={btn} type="button" className={'sel-field' + (open ? ' open' : '')} aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}l ${id}v`} onClick={() => (open ? close() : show())} onKeyDown={(e) => e.key === 'ArrowDown' && !open && (e.preventDefault(), show())}>
        <span id={id + 'v'} className="sel-t">{cur ? <><span>{cur.label}</span>{cur.sub && <small>{cur.sub}</small>}</> : <span className="muted">{placeholder}</span>}</span>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && phone && <Sheet label={label} head={<h2>{label}</h2>} onClose={() => close()}><div id={id + 's'} className="sel-sheet" onKeyDown={keys}>{list}</div></Sheet>}
      {open && !phone && at && createPortal(<div ref={pop} className="sel-pop" tabIndex={-1} style={{ left: at.left, minWidth: at.width, top: at.top, bottom: at.bottom }} onKeyDown={keys}>{list}</div>, document.body)}
    </div>
  )
}
