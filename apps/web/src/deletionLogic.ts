import { ApiError } from './api'
import { tooMany } from './auth'

export type OwnedClub = { id: string; name: string }

/** The request can only succeed once every club the account is the only admin of is to be deleted with it (ADR 0027 §3). */
export const allChosen = (clubs: OwnedClub[], chosen: string[]) => clubs.every((c) => chosen.includes(c.id))

export function deletionFailure(e: unknown): { text: string; clubs?: OwnedClub[] } {
  const code = e instanceof ApiError ? e.code : ''
  if (e instanceof ApiError && code === 'last_admin') return { text: 'Du bist der einzige Admin. Wähle unten, was mit dem Verein passieren soll.', clubs: e.clubs ?? [] }
  // A club got a second admin meanwhile, so it cannot be deleted any more: ask again.
  if (code === 'validation') return { text: 'Bei deinen Vereinen hat sich etwas geändert. Versuche es nochmals.', clubs: [] }
  return {
    text: tooMany(e) || (code === 'invalid_credentials' ? 'Das Passwort stimmt nicht.'
      : code === 'password_upgrade_required' ? 'Dein Konto hat noch ein altes Passwort. Setz zuerst über «Passwort vergessen?» auf der Anmeldeseite ein neues.'
        : code === 'last_platform_admin' ? 'Du bist der einzige Plattform-Admin. Bestimme zuerst einen zweiten.'
          : 'Das hat nicht geklappt. Versuche es nochmals.'),
  }
}
