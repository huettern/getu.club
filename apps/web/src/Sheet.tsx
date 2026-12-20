import { ReactNode, useEffect, useRef } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), select, input, textarea, [tabindex]:not([tabindex="-1"])'

/** `anchor` (with `modal`, from 768px up) shows a popover under that element instead of a centred dialog. `modal` is a centred dialog on desktop, and a bottom sheet (or full screen) over the page otherwise. A modal has a focus trap; Esc, the close button and a tap on the dim area close it, and focus returns to where it came from. */
export function Sheet({ label, head, onClose, full, modal, anchor, children }: { label: string; head: ReactNode; onClose: () => void; full?: boolean; modal?: boolean; anchor?: HTMLElement | null; children: ReactNode }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ;(box.current?.querySelector<HTMLElement>('[data-autofocus]') ?? box.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus()
    return () => {
      document.body.style.overflow = overflow
      if (from?.isConnected) from.focus()
    }
  }, [])
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return void (e.stopPropagation(), onClose())
    if (e.key !== 'Tab') return
    const f = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const [first, last] = [f[0], f[f.length - 1]]
    if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus())
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus())
    else if (!box.current!.contains(document.activeElement)) (e.preventDefault(), first.focus())
  }
  // Keeps the popover in the viewport. 560 is its height budget, and 348 is the .sheet.anchored width of 340 (border-box, padding included) plus an 8px margin.
  const r = anchor && window.innerWidth >= 768 ? anchor.getBoundingClientRect() : null
  return (
    <>
      {!full && <div className={'dim' + (r ? ' clear' : '')} onClick={onClose} aria-hidden="true" />}
      <section ref={box} role="dialog" aria-modal="true" aria-label={label} className={'sheet' + (full ? ' full' : '') + (modal ? ' modal' : '') + (r ? ' anchored' : '')} style={r ? { top: Math.min(r.bottom + 8, Math.max(8, window.innerHeight - 560)), left: Math.min(r.left, window.innerWidth - 348) } : undefined} onKeyDown={keys}>
        <div className="sheet-head">
          {full || modal || <span className="grip" aria-hidden="true" />}
          <div className="sheet-title">{head}</div>
          <button type="button" className="sheet-x" aria-label="Schliessen" onClick={onClose}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {children}
      </section>
    </>
  )
}
