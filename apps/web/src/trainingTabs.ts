import type { Training } from './api'

/** The selected Training: the `?training=` id if it is a live one, else the first non-archived; null if none. */
export function selectedTraining(trainings: Training[], param: string | null) {
  const live = trainings.filter((t) => !t.archived)
  return (live.find((t) => t.id === param) ?? live[0])?.id ?? null
}

/** Index a tab key moves to (ARIA tabs pattern: arrows wrap, Home/End jump); null for any other key. */
export function tabTarget(key: string, i: number, n: number) {
  if (key === 'ArrowRight') return (i + 1) % n
  if (key === 'ArrowLeft') return (i - 1 + n) % n
  return key === 'Home' ? 0 : key === 'End' ? n - 1 : null
}
