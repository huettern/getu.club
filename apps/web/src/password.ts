// The password rule (docs/adr/0016-walk-follow-ups.md, decision 2). The server never sees a password (ADR 0020), so this web rule is the reference: Android and iOS must match it.
export const PASSWORD_MAX = 128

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
// The list is the API's file (copied into the build image by the Dockerfile); it is a lazy chunk, loaded when a password is chosen.
let common: Promise<Set<string>> | undefined
const commonList = () => (common ??= import('../../api/src/data/common-passwords.txt?raw').then((m) => new Set(m.default.split('\n').filter((l) => l && !l.startsWith('#')))))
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

const OPS = 3
const MEM = 64 * 1024 * 1024

// libsodium-sumo is big: loaded on the first login, not with the app.
const sodium = async () => {
  const { default: s } = await import('libsodium-wrappers-sumo')
  await s.ready
  return s
}

/** `auth_key` of crypto spec §4.2 as base64url. Refuses parameters below the floor (a hostile server would get a cheaper key) or above the cap (memory exhaustion). */
export async function deriveAuthKey(password: string, { salt, opsLimit, memLimit }: Kdf): Promise<string> {
  if (opsLimit < OPS || memLimit < MEM || opsLimit > 12 || memLimit > 512 * 1024 * 1024) throw new Error('kdf_params')
  const s = await sodium()
  const root = s.crypto_pwhash(32, s.from_string(password.normalize('NFKC')), s.from_base64(salt, s.base64_variants.URLSAFE_NO_PADDING), opsLimit, memLimit, s.crypto_pwhash_ALG_ARGON2ID13)
  return s.to_base64(s.crypto_kdf_derive_from_key(32, 1, 'getuAUTH', root), s.base64_variants.URLSAFE_NO_PADDING)
}

/** A fresh salt and the key derived with it, for `acceptInvite`. */
export async function newVerifier(password: string): Promise<Verifier> {
  const s = await sodium()
  const salt = s.to_base64(s.randombytes_buf(16), s.base64_variants.URLSAFE_NO_PADDING)
  const k = { salt, opsLimit: OPS, memLimit: MEM }
  return { ...k, authKey: await deriveAuthKey(password, k) }
}
