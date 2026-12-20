import { addDays, formatDate } from './dates'

export type Dismissal = 'later' | 'sent' | null
type MeLike = { emailVerified: boolean; usernameLoginUntil?: string | null }

/** True while the username still logs in (the last day counts). */
export const deadlineOpen = (until: string | null | undefined, today: string) => !!until && today <= until

/**
 * Whether the person is sent to the "E-Mail hinterlegen" page (add an email address). "later" holds only until the deadline;
 * "sent" (link mailed, person moved on) always holds, so the page never traps anyone.
 */
export const needsEmailStep = (me: MeLike, dismissed: Dismissal, today: string) =>
  !me.emailVerified && dismissed !== 'sent' && !(dismissed === 'later' && deadlineOpen(me.usernameLoginUntil, today))

const KEY = 'getu.emailStep'
export const readDismissal = (): Dismissal => {
  try {
    const v = sessionStorage.getItem(KEY)
    return v === 'later' || v === 'sent' ? v : null
  } catch {
    return null
  }
}
export const writeDismissal = (v: Exclude<Dismissal, null>) => {
  try {
    sessionStorage.setItem(KEY, v)
  } catch {
    /* Private browsing can refuse storage, so the page simply shows again. */
  }
}

export const RESEND_SECONDS = 60
/** Seconds left until a resend is allowed; `sentAt` and `now` are epoch ms. */
export const resendLeft = (sentAt: number, now: number, cooldown = RESEND_SECONDS) =>
  Math.min(cooldown, Math.max(0, Math.ceil(cooldown - (now - sentAt) / 1000)))
export const resendLabel = (left: number) => (left > 0 ? `Erneut senden in ${left} s` : 'Erneut senden')

/** Calm text for the 429 (too many requests) answer of POST /me/email, which sends one mail per minute. */
export const waitText = (retryAfter?: number) => `Der letzte Link ist eben erst unterwegs. Versuche es in ${Math.max(1, retryAfter ?? RESEND_SECONDS)} Sekunden nochmals.`

/** Deadline label, e.g. "Ab 28.12.2026". The deadline day is the last one that works. */
export const bannerText = (until: string | null | undefined, today: string) =>
  deadlineOpen(until, today) ? `Ab ${formatDate(addDays(until!, 1))} ist die Anmeldung nur noch mit E-Mail möglich.` : 'Die Anmeldung ist nur noch mit E-Mail möglich.'
