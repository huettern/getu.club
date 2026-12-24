import { Feature } from './api'

export const FEATURES: Feature[] = ['trainingsplan', 'attendance', 'elements', 'lists', 'contests']
/** The prerequisite of a feature. It uses the same table as the API. */
export const NEEDS: Partial<Record<Feature, Feature>> = { attendance: 'trainingsplan', lists: 'elements' }
export const FEATURE_LABEL: Record<Feature, string> = { trainingsplan: 'Trainingsplan', attendance: 'Anwesenheit', elements: 'Elemente', lists: 'Übungen und Listen', contests: 'Wettkämpfe' }

/** With `on`, the prerequisite is switched on too. Switching off also switches off what needs the feature. The result is in the fixed feature order. */
export function setFeature(current: Feature[], f: Feature, on: boolean): Feature[] {
  const set = new Set(current)
  if (on) {
    set.add(f)
    const need = NEEDS[f]
    if (need) set.add(need)
  } else {
    set.delete(f)
    for (const g of FEATURES) if (NEEDS[g] === f) set.delete(g)
  }
  return FEATURES.filter((x) => set.has(x))
}

const list = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} und ${l[l.length - 1]}`)

/** The save-bar text, e.g. «2 Änderungen: Elemente und Übungen und Listen an» (2 changes). Returns '' when nothing differs. */
export function changeText(before: Feature[], after: Feature[]): string {
  const label = (f: Feature) => FEATURE_LABEL[f]
  const on = FEATURES.filter((f) => after.includes(f) && !before.includes(f)).map(label)
  const off = FEATURES.filter((f) => !after.includes(f) && before.includes(f)).map(label)
  const n = on.length + off.length
  if (!n) return ''
  const parts = [on.length && `${list(on)} an`, off.length && `${list(off)} aus`].filter(Boolean)
  return `${n} ${n === 1 ? 'Änderung' : 'Änderungen'}: ${parts.join(', ')}`
}
