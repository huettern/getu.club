import { describe, expect, it, test } from 'vitest'
import { deriveAuthKey, lengthProblem, newVerifier, passwordProblem, pwLength, ruleText, weakText } from './password'

test('length counts code points, not UTF-16 units', () => {
  expect(pwLength('ab😀')).toBe(3)
  expect(lengthProblem('😀'.repeat(5), 5)).toBe('')
  expect(lengthProblem('😀'.repeat(4), 5)).toBe('Das Passwort braucht mindestens 5 Zeichen.')
  expect(lengthProblem('a'.repeat(128), 10)).toBe('')
  expect(lengthProblem('😀'.repeat(129), 10)).toBe('Das Passwort darf höchstens 128 Zeichen haben.')
})

test('one message per reason, the general one for an unknown or missing reason', () => {
  const texts = ['too_short', 'common', 'personal'].map(weakText)
  expect(new Set(texts).size).toBe(3)
  expect(weakText('something_new')).toBe('Passwort zu schwach')
  expect(weakText()).toBe('Passwort zu schwach')
  expect(ruleText(10)).toBe('Mindestens 10 Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name.')
})

// The reference cases: the Android and iOS clients repeat them.
test('passwordProblem names each reason', async () => {
  const w = { minLength: 10, words: ['lea.zimmermann1', 'Lea Zimmermann'] }
  for (const [pw, reason] of [['short', 'too_short'], ['schatz2024!!', 'common'], ['Password1!', 'common'], ['ＳＣＨＡＴＺ2024!!', 'common'], ['aaaaaaaaaaaa', 'common'], ['Lea.Zimmermann2024', 'personal'], ['zimmermannLEA!getu', 'personal']] as const)
    expect(await passwordProblem(pw, w), pw).toBe(reason)
  expect(await passwordProblem('lea likes purple horses', w)).toBeNull() // a passphrase that contains a name
})

test('passwordProblem: minimum from the setting, tokens of 3 letters, no regular expression from user text, NFKC length', async () => {
  const w = { minLength: 10, words: ['a.b+c(d@x', 'Lea', 'Zi', '.*'] }
  expect(await passwordProblem('0123456789', w)).toBe('common')
  expect(await passwordProblem('lea.*(.*)xyz!!', w)).toBeNull()
  expect(await passwordProblem('qpzxmvbn', { minLength: 8, words: [] })).toBeNull()
  expect(await passwordProblem('qpzxmvbn', { minLength: 9, words: [] })).toBe('too_short')
  expect(await passwordProblem('ﬁﬁﬁﬁﬁ', { minLength: 10, words: [] })).toBeNull()
})

describe('derivation (crypto spec §4.2)', async () => {
  const { readFileSync } = await import('node:fs')
  const { default: s } = await import('libsodium-wrappers-sumo')
  await s.ready
  const v = JSON.parse(readFileSync(new URL('../../../crypto/vectors/v1/keys.json', import.meta.url), 'utf8')).password_derivation as any[]
  const b64 = (hex: string) => s.to_base64(s.from_hex(hex), s.base64_variants.URLSAFE_NO_PADDING)
  it.each(v)('auth_key $name', async (c: any) => {
    expect(await deriveAuthKey(c.password, { salt: b64(c.pw_salt), opsLimit: c.ops, memLimit: c.mem })).toBe(b64(c.auth_key))
  }, 30000)
  it('refuses parameters below the floor', async () => {
    await expect(deriveAuthKey('x', { salt: 'AAAA', opsLimit: 2, memLimit: 64 * 1024 * 1024 })).rejects.toThrow()
    await expect(deriveAuthKey('x', { salt: 'AAAA', opsLimit: 3, memLimit: 32 * 1024 * 1024 })).rejects.toThrow()
  })
  it('a new verifier uses the fixed parameters and derives its own key', async () => {
    const r = await newVerifier('hunter2 hunter2')
    expect([r.opsLimit, r.memLimit]).toEqual([3, 67108864])
    expect(await deriveAuthKey('hunter2 hunter2', r)).toBe(r.authKey)
  }, 30000)
})
