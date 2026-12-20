import type { Feedback, MailStatus } from './api'

/** A feedback page path is turned into a link only when it is a plain relative app path, with no scheme and no `//host`. */
export const safePath = (p?: string | null) => !!p && p.startsWith('/') && !p.startsWith('//') && !/[:\\\x00-\x1f\x7f]/.test(p)

export const shorten = (t: string, max = 80) => (t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…')

export const newCount = (items: Pick<Feedback, 'status'>[]) => items.filter((i) => i.status === 'new').length

export const MAIL_CHIP = { ready: 'Bereit', off: 'Aus', error: 'Fehler' } as const
export const MAIL_CHIP_CLASS = { ready: '', off: 'none', error: 'locked' } as const
export const KIND_LABEL = { bug: 'Fehler', idea: 'Verbesserung', question: 'Frage' } as const

export const mailRows = (m: MailStatus, fmt: (iso: string) => string): [string, string][] => [
  ['Anbieter', m.host ? `SMTP · ${m.host}` : '–'],
  ['Absender', m.from ?? '–'],
  ['Heute versendet', `${m.sentToday} von ${m.dailyLimit}`],
  ['Letzter Fehler', m.lastError ? `${fmt(m.lastError.at)} · ${m.lastError.text}` : '–'],
]
