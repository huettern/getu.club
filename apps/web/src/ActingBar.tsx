import { useEffect, useRef } from 'react'
import type { Me } from './api'
import { useActingOptions } from './ActingSwitch'
import { initials, roleLabels } from './club'

/** Always in view while the session acts as a role or a person (ADR 0025). */
export function ActingBar({ me, onSwitch, onEnd }: { me: Me; onSwitch?: () => void; onEnd: () => void }) {
  const by = me.actingBy
  const acting = !!(by || me.actingRole)
  const groups = useActingOptions(!!by).people.find((p) => p.id === me.id)?.groups
  const bar = useRef<HTMLDivElement>(null)
  // The rail and other sticky parts start below the bar, whose height grows with a long name (app.css).
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const root = document.documentElement.style
    const ro = new ResizeObserver(() => root.setProperty('--actbar-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => (ro.disconnect(), void root.removeProperty('--actbar-h'))
  }, [acting])
  if (!acting) return null
  const name = by ? me.name || me.email || 'Ohne Namen' : roleLabels([me.actingRole!])
  return (
    <div className="actbar" ref={bar}>
      <span className="actav" aria-hidden="true">{initials(me.name || me.email || '')}</span>
      <p role="status">
        <span>Du handelst als <strong>{name}</strong></span>
        <span className="dsk"><small>{by ? `${[roleLabels(me.roles), groups].filter(Boolean).join(', ')}. Im Protokoll steht «${by.name || 'Ohne Namen'} als ${name}».` : `Du bleibst ${me.name || 'du selbst'}, siehst und darfst aber nur, was diese Rolle darf.`}</small></span>
      </p>
      {onSwitch && <button type="button" className="btn actsw" aria-haspopup="dialog" aria-label="Ansicht wechseln" onClick={(e) => (e.currentTarget.focus(), onSwitch())}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h14M14 4l4 4-4 4" /><path d="M20 16H6M10 12l-4 4 4 4" /></svg>
        <span className="dsk">Wechseln</span>
      </button>}
      <button type="button" className="btn actoff" onClick={onEnd}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        Beenden
      </button>
    </div>
  )
}
