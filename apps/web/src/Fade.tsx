import { ReactNode, useEffect, useRef } from 'react'

/** Fades the right edge of the horizontally scrolling child, and only while more content lies to its right. */
export function Fade({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const wrap = ref.current
    const el = wrap?.firstElementChild as HTMLElement | null
    if (!wrap || !el) return
    const update = () => wrap.classList.toggle('fade-more', el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    for (const c of Array.from(el.children)) ro.observe(c)
    return () => (el.removeEventListener('scroll', update), ro.disconnect())
  })
  return <div ref={ref} className={`fadewrap ${className}`}>{children}</div>
}
