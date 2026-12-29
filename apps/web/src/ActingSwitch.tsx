import { createContext, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { ActingRole, api, Me } from './api'
import { askUnsaved, errText } from './act'
import { initials, roleLabels } from './club'
import { dropDrafts, flushDrafts } from './drafts'
import { byName } from './names'
import { usePhone } from './phone'
import { highlight, search } from './search'
import { recentsOf, remember } from './Select'
import { Sheet } from './Sheet'

/** Opens the switcher from a page inside the shell; unset for who may not switch. */
export const OpenSwitch = createContext<(() => void) | undefined>(undefined)

/** A role, a person, or `null` to stop acting. */
export type Target = { role: ActingRole } | { personId: string } | null

const FROM = 'getu.acting.from' // The page where acting began.
const recentKey = (me: Me) => `acting.${me.club?.id}.${me.accountId}`

/** Switches the view (ADR 0025): stays on the page, but leaves `/admin`; after «Beenden» back to where acting began. */
export function useSwitchView(me: Me | undefined, fail: (msg: string) => void, stopped?: (name: string) => void) {
  const qc = useQueryClient()
  const nav = useNavigate()
  const at = useLocation()
  return (to: Target) => askUnsaved(async () => {
    try {
      if (!(await flushDrafts())) return fail('Eine Note ist nicht gespeichert.')
      const next = await (!to ? api.stopActing() : 'role' in to ? api.setActingRole(to.role) : api.setActingPerson(to.personId))
      // A `/me` still under way may carry the old view; it must not land on top of the new one.
      await qc.cancelQueries({ queryKey: ['me'] })
      dropDrafts()
      // First, so nothing below can leave the screen showing the old identity.
      qc.setQueryData(['me'], next)
      fail('')
      let go: string | null = null
      if (!to) {
        go = sessionStorage.getItem(FROM)
        sessionStorage.removeItem(FROM)
        // Without a served name, the one the shell resolved.
        stopped?.(next.name || me?.actingBy?.name || me?.name || '')
      } else {
        if (!me?.actingRole && !me?.actingBy) sessionStorage.setItem(FROM, at.pathname + at.search)
        if ('personId' in to && me) remember(recentKey(me), to.personId)
        if (at.pathname.startsWith('/admin')) go = '/'
      }
      // After the query's own timer, so the page is already the new identity's when it moves.
      if (go) setTimeout(() => nav(go))
    } catch (e) {
      fail(errText(e))
      qc.invalidateQueries({ queryKey: ['me'] }) // The server may have switched although the answer was lost.
    }
  })
}

/** The offered roles and persons, with names and groups as this tab can read them. */
export function useActingOptions(enabled = true) {
  const options = useQuery({ queryKey: ['acting-options'], queryFn: api.actingOptions, enabled })
  const any = !!options.data?.people.length
  const people = useQuery({ queryKey: ['people'], queryFn: api.people, enabled: any })
  const groups = useQuery({ queryKey: ['groups'], queryFn: api.groups, enabled: any })
  return {
    ...options,
    roles: options.data?.roles ?? [],
    people: (options.data?.people ?? []).map((p) => {
      const names = p.groupIds.flatMap((id) => groups.data?.find((g) => g.id === id)?.name ?? [])
      return { id: p.id, name: people.data?.find((x) => x.id === p.id)?.name ?? p.name, groups: names.join(', '), sub: [roleLabels(p.roles), ...names].filter(Boolean).join(', ') }
    }).sort((a, b) => byName(a.name, b.name)),
  }
}

/** The one place for roles, search and persons: a sheet on phones; on desktop a popover under the bar, or a dialog from «Optionen». */
export function ActingSwitch({ me, from, onPick, onClose }: { me: Me; from: 'page' | 'bar'; onPick: (to: Target) => void; onClose: () => void }) {
  const phone = usePhone()
  const o = useActingOptions()
  const [q, setQ] = useState('')
  const query = q.trim()
  // The role is left out of the search, or «tu» would match every «Leitung».
  const hits = query
    ? search(o.people.map((p) => ({ id: p.id, name: p.name, sub: p.groups })), query).map((h) => o.people.find((p) => p.id === h.id)!)
    : recentsOf(recentKey(me)).flatMap((id) => o.people.filter((p) => p.id === id))
  const person = (id: string) => (me.actingBy && me.id === id ? onClose() : onPick({ personId: id }))
  return (
    <div className={from === 'bar' ? 'sw-bar' : undefined}>
      <Sheet label="Ansicht wechseln" modal={!phone} anchor={phone || from === 'page' ? null : document.body} onClose={onClose} head={<h2>Ansicht wechseln</h2>}>
        {o.isLoading && <p className="muted" role="status">Lädt …</p>}
        {o.isError && <p className="error" role="alert">{errText(o.error)}</p>}
        {o.roles.length > 0 && (
          <div className="segm actroles" role="group" aria-label="Rolle">
            {o.roles.map((r) => <button key={r} type="button" aria-pressed={me.actingRole === r} onClick={() => (me.actingRole === r ? onClose() : onPick({ role: r }))}>{roleLabels([r])}</button>)}
          </div>
        )}
        {o.people.length > 0 && (
          <>
            <div className="sel-search">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
              <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && query && hits[0] && (e.preventDefault(), person(hits[0].id))} placeholder="Person suchen …" aria-label="Person suchen" autoComplete="off" data-autofocus={phone ? undefined : true} />
            </div>
            <div className="actpeople">
              <div role="status" className="sel-status">{query ? (hits.length ? `${hits.length} Treffer` : 'Keine Treffer. Andere Admins sind nicht wählbar.') : hits.length ? 'Zuletzt gewählt' : ''}</div>
              {hits.map((p) => {
                const [a, m, z] = highlight(p.name, query)
                return (
                  <button key={p.id} type="button" className="actperson" aria-pressed={!!me.actingBy && me.id === p.id} onClick={() => person(p.id)}>
                    <span className="actav" aria-hidden="true">{initials(p.name)}</span>
                    <span><span>{a}{m && <mark>{m}</mark>}{z}</span><small>{p.sub}</small></span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </Sheet>
    </div>
  )
}
