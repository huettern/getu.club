import type { Training } from './api'

/** The selected training: the `?training=` id if it is still a live one, else the first non-archived training; null if there is none. */
export function selectedTraining(trainings: Training[], param: string | null) {
  const live = trainings.filter((t) => !t.archived)
  return (live.find((t) => t.id === param) ?? live[0])?.id ?? null
}

/** The index a tab key moves the selection to, following the ARIA (Accessible Rich Internet Applications) tabs pattern: arrows wrap, Home and End jump. Returns null for any other key. */
export function tabTarget(key: string, i: number, n: number) {
  if (key === 'ArrowRight') return (i + 1) % n
  if (key === 'ArrowLeft') return (i - 1 + n) % n
  return key === 'Home' ? 0 : key === 'End' ? n - 1 : null
}

/** The id to focus when `id` leaves the list: the one after it, else the one before. Returns undefined when there is none, or when `id` is not listed. */
export const neighbourId = (ids: string[], id: string) => {
  const i = ids.indexOf(id)
  return i < 0 ? undefined : (ids[i + 1] ?? ids[i - 1])
}
