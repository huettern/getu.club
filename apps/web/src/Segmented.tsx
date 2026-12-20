import { Opt } from './Select'

/** Two or three options, all visible, so one tap picks. `hideLabel` is for table cells. */
export function Segmented({ label, value, options, onChange, hideLabel }: { label: string; value: string; options: Opt[]; onChange: (v: string) => void; hideLabel?: boolean }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const n = options[(i + d + options.length) % options.length]
    onChange(n.value)
    ;(e.currentTarget.parentElement!.children[(i + d + options.length) % options.length] as HTMLElement).focus()
  }
  return (
    <div className="sel">
      <span className={hideLabel ? 'sr' : 'sel-l'}>{label}</span>
      <div className="segm" role="radiogroup" aria-label={label}>
        {options.map((o, i) => (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} onClick={() => onChange(o.value)} onKeyDown={(e) => move(e, i)}>{o.label}</button>
        ))}
      </div>
    </div>
  )
}
