import commonUrl from '../../api/src/data/common-passwords.txt?url'

/** The list's digest, set by vite.config.ts. */
declare const __COMMON_SRI__: string

// The password rule (docs/adr/0016-walk-follow-ups.md, decision 2). The server never sees a password (ADR 0020), so this web rule is the reference: Android and iOS must match it.
export const PASSWORD_MAX = 128
/** The default of the platform setting `passwordMinLength`, for as long as the server's value (`/public/login-page`) is not there. */
export const PASSWORD_MIN = 10

/** Length in Unicode code points of the password as typed. */
export const pwLength = (pw: string) => [...pw].length

export const ruleText = (min: number) => `Mindestens ${min} Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name.`

const WEAK: Record<string, string> = {
  too_short: 'Das Passwort ist zu kurz.',
  common: 'Dieses Passwort ist zu häufig. Wähle ein anderes.',
  personal: 'Das Passwort enthält zu viel von deiner E-Mail-Adresse oder deinem Namen.',
}

/** One message per reason of `passwordProblem`; an unknown reason gets the general message. */
export const weakText = (reason?: string) => (reason && WEAK[reason]) || 'Passwort zu schwach'

export type PasswordProblem = 'too_short' | 'common' | 'personal'
// The list is the API's file (copied into the build image by the Dockerfile). It is fetched only when a password is chosen, and not as a script chunk, which integrity.ts would preload on every page.
let common: Promise<Set<string>> | undefined
const commonList = () =>
  (common ??= fetch(commonUrl, { integrity: __COMMON_SRI__ })
    .then(async (r) => {
      if (!r.ok) throw new Error('no_list')
      return new Set((await r.text()).split('\n').filter((l) => l && !l.startsWith('#')))
    })
    .catch((e) => {
      common = undefined // The next try loads it again.
      throw e
    }))
const norm = (t: string) => t.normalize('NFKC').toLowerCase()
const isLetter = (ch: string) => /\p{L}/u.test(ch)

/** Null when the password is fine, else the first reason that applies.
 `words` are the texts it must not be made of: the e-mail's local part and the person's name (the server sends no more; «getu» is added here).
 * Compares lower-case NFKC text and counts the length there too (Android and iOS must count on the NFKC text as well).
 */
export async function passwordProblem(pw: string, { minLength, words }: { minLength: number; words: string[] }): Promise<PasswordProblem | null> {
  const n = norm(pw)
  if (pwLength(pw.normalize('NFKC')) < minLength) return 'too_short'
  const cs = [...n]
  let a = 0
  let b = cs.length
  while (a < b && !isLetter(cs[a])) a++
  while (b > a && !isLetter(cs[b - 1])) b--
  const list = await commonList()
  if (list.has(n) || list.has(cs.slice(a, b).join('')) || cs.every((c) => c === cs[0])) return 'common'
  // Splits and joins with plain strings: a regular expression built from user text could be abused.
  const tokens = [...new Set([...words, 'getu'].flatMap((w) => norm(w).split(/[^\p{L}]+/u)).filter((t) => [...t].length >= 3))].sort((x, y) => y.length - x.length)
  return pwLength(tokens.reduce((t, k) => t.split(k).join(''), n)) < minLength ? 'personal' : null
}

/** The message for a password that fails the length rule, checked before sending. Returns '' when it is fine. */
export const lengthProblem = (pw: string, min: number) => {
  const n = pwLength(pw)
  return n < min ? `Das Passwort braucht mindestens ${min} Zeichen.` : n > PASSWORD_MAX ? `Das Passwort darf höchstens ${PASSWORD_MAX} Zeichen haben.` : ''
}

/** The server's prelogin answer: `salt` is base64url (crypto spec §4.2). */
export type Kdf = { salt: string; opsLimit: number; memLimit: number }
/** The `PasswordVerifier` of api/v2/crypto.yaml. */
export type Verifier = Kdf & { authKey: string }
