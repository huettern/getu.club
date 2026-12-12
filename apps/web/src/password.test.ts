import { expect, test } from 'vitest'
import { lengthProblem, pwLength, ruleText, weakText } from './password'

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
