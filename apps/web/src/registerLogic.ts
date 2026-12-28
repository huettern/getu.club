import { ApiError } from './api'
import { tooMany } from './auth'
import { lengthProblem } from './password'
import { SLUG } from './slug'

export type RegisterValues = { firstName: string; lastName: string; password: string; again: string; privacy: boolean; clubName: string; clubSlug: string; terms: boolean }

/** What keeps a step (0 name and password, 1 privacy, 2 club) from being left; empty when it is complete. */
export function stepProblem(step: number, v: RegisterValues, minLength: number) {
  if (step === 0) {
    if (!v.firstName.trim() || !v.lastName.trim()) return 'Gib deinen Vor- und Nachnamen ein.'
    return lengthProblem(v.password, minLength) || (v.password !== v.again ? 'Die beiden Passwörter sind nicht gleich.' : '')
  }
  if (step === 1) return v.privacy ? '' : 'Ohne deine Zustimmung geht es nicht weiter.'
  if (!v.clubName.trim()) return 'Gib den Namen deines Vereins ein.'
  if (!SLUG.test(v.clubSlug)) return 'Das Kürzel braucht 2 bis 40 Zeichen: Kleinbuchstaben, Ziffern und Bindestriche.'
  return v.terms ? '' : 'Ohne die Zustimmung für den Verein geht es nicht weiter.'
}

/** Where a failed registration leads: the dead-link or closed page, or a message on a step. The link stays usable on the 409s. */
export function registerFailure(e: unknown): 'invalid' | 'closed' | { step: number; text: string; reread?: boolean } {
  const code = e instanceof ApiError ? e.code : ''
  if (code === 'invite_invalid') return 'invalid'
  if (code === 'registration_closed') return 'closed'
  if (code === 'slug_taken') return { step: 2, text: 'Dieses Kürzel ist schon vergeben. Wähle ein anderes.' }
  if (code === 'email_taken') return { step: 2, text: 'Zu dieser E-Mail-Adresse gibt es schon ein Login. Melde dich an.' }
  if (code === 'privacy_version_stale') return { step: 1, text: 'Die Texte wurden gerade geändert. Lies sie nochmals und stimme neu zu.', reread: true }
  return { step: 2, text: tooMany(e) || 'Das hat nicht geklappt. Versuche es nochmals.' }
}
