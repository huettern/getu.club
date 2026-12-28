/** Work of the current identity that is not saved yet: attendance edits and typed grades (ADR 0025). `flush` sends it and says whether it was saved; `drop` keeps it from ever being sent. */
export type Draft = { flush?: () => Promise<boolean>; drop?: () => void }
const drafts = new Set<Draft>()
export const addDraft = (d: Draft) => (drafts.add(d), () => void drafts.delete(d))
/** Set once a logout went through with the drafts given up, so the browser does not ask a second time. */
export const leave = { confirmed: false }
export const hasDrafts = () => drafts.size > 0
export const flushDrafts = async () => (await Promise.all([...drafts].map((d) => d.flush?.() ?? true))).every(Boolean)
export const dropDrafts = () => (drafts.forEach((d) => d.drop?.()), drafts.clear())
