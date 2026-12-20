import { groupColor } from './groupColor'

/** The round dot before a group name. Nothing is shown for no colour or an unknown one. The name next to it carries the meaning. */
export const Gdot = ({ color, big }: { color?: string | null; big?: boolean }) => {
  const c = groupColor(color)
  return c ? <span className={big ? 'gdot big' : 'gdot'} aria-hidden="true" style={{ background: c }} /> : null
}
