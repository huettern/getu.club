// The password rule as the invite page shows it. The server decides (docs/adr/0016-walk-follow-ups.md, decision 2); the web checks only the length, in code points.
export const PASSWORD_MAX = 128

/** Length as the server counts it: Unicode code points of the password as typed. */
export const pwLength = (pw: string) => [...pw].length

export const ruleText = (min: number) => `Mindestens ${min} Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name.`

const WEAK: Record<string, string> = {
  too_short: 'Das Passwort ist zu kurz.',
  common: 'Dieses Passwort ist zu häufig. Wähle ein anderes.',
  personal: 'Das Passwort enthält zu viel von deiner E-Mail-Adresse oder deinem Namen.',
}

/** One message per `reason` of a 400 `password_weak` answer. The reasons are an open set, so an unknown reason gets the general message. */
export const weakText = (reason?: string) => (reason && WEAK[reason]) || 'Passwort zu schwach'

/** The message for a password that fails the length rule, checked before sending. Returns '' when it is fine. */
export const lengthProblem = (pw: string, min: number) => {
  const n = pwLength(pw)
  return n < min ? `Das Passwort braucht mindestens ${min} Zeichen.` : n > PASSWORD_MAX ? `Das Passwort darf höchstens ${PASSWORD_MAX} Zeichen haben.` : ''
}
