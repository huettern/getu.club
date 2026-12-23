import { expect, test } from 'vitest'
import { lengthProblem, passwordProblem, pwLength, ruleText, weakText } from './password'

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
