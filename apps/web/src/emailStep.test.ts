import { describe, expect, it } from 'vitest'
import { bannerText, deadlineOpen, needsEmailStep, resendLabel, resendLeft, waitText } from './emailStep'

const unverified = { emailVerified: false, usernameLoginUntil: '2026-12-27' }

describe('needsEmailStep', () => {
  it('never for a verified e-mail', () => expect(needsEmailStep({ emailVerified: true, usernameLoginUntil: '2026-12-27' }, null, '2026-11-16')).toBe(false))
  it('asks an unverified person until dismissed', () => {
    expect(needsEmailStep(unverified, null, '2026-11-16')).toBe(true)
    expect(needsEmailStep(unverified, 'later', '2026-11-16')).toBe(false)
  })
  it('"later" ends with the deadline, the last day still counts', () => {
    expect(needsEmailStep(unverified, 'later', '2026-12-27')).toBe(false)
    expect(needsEmailStep(unverified, 'later', '2026-12-28')).toBe(true)
    expect(needsEmailStep({ emailVerified: false, usernameLoginUntil: null }, 'later', '2026-11-16')).toBe(true)
  })
  it('"sent" always lets the person on', () => expect(needsEmailStep(unverified, 'sent', '2027-03-01')).toBe(false))
  it('deadlineOpen', () => {
    expect(deadlineOpen(null, '2026-11-16')).toBe(false)
    expect(deadlineOpen('2026-11-16', '2026-11-16')).toBe(true)
  })
})

describe('resend countdown', () => {
  it('counts down and stops at 0', () => {
    expect(resendLeft(0, 0)).toBe(60)
    expect(resendLeft(0, 1)).toBe(60)
    expect(resendLeft(0, 1001)).toBe(59)
    expect(resendLeft(0, 60000)).toBe(0)
    expect(resendLeft(0, 90000)).toBe(0)
    expect(resendLeft(5000, 0)).toBe(60) // A sent time in the future (clock skew) gives at most the full cooldown.
  })
  it('labels', () => {
    expect(resendLabel(42)).toBe('Erneut senden in 42 s')
    expect(resendLabel(0)).toBe('Erneut senden')
  })
  it('rate-limit text', () => {
    expect(waitText(30)).toContain('30 Sekunden')
    expect(waitText()).toContain('60 Sekunden')
  })
})

describe('bannerText', () => {
  it('names the first day without username login', () => expect(bannerText('2026-12-27', '2026-11-16')).toBe('Ab 28.12.2026 ist die Anmeldung nur noch mit E-Mail möglich.'))
  it('after the deadline', () => expect(bannerText('2026-11-01', '2026-11-16')).toBe('Die Anmeldung ist nur noch mit E-Mail möglich.'))
})
