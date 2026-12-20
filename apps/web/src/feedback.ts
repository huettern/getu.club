import { ApiError, FeedbackKind } from './api'

export const TEXT_MIN = 5
export const TEXT_MAX = 5000
export type Page = { path: string; title: string }
export type Draft = { kind: FeedbackKind; text: string; withPage: boolean }
export type Client = { version: string; userAgent: string; viewportWidth: number }

export const emptyDraft = (): Draft => ({ kind: 'bug', text: '', withPage: true })
// Module-level, so the draft survives switching between the club app and /plattform. It lives only in memory, so another account never sees it.
let kept: { id: string; draft: Draft } | undefined
export const keepDraft = (id: string, draft: Draft) => { kept = { id, draft } }
export const keptDraft = (id?: string): Draft => (id && kept?.id === id ? kept.draft : emptyDraft())

export const KINDS: { value: FeedbackKind; label: string }[] = [
  { value: 'bug', label: 'Fehler' },
  { value: 'idea', label: 'Verbesserung' },
  { value: 'question', label: 'Frage' },
]

/** Same rule as the API contract: a relative app path, with no scheme, colon, backslash or control character. */
export const validPath = (p: string) => /^\/(?!\/)[^:\\\x00-\x1f\x7f]*$/.test(p) && p.length <= 500

/** The page as the person sees it right now. Returns null when its path would be rejected, and then nothing is sent. */
export function capturePage(loc: { pathname: string; search: string }, h1: string | null | undefined): Page | null {
  const path = (loc.pathname + loc.search).slice(0, 500)
  if (!validPath(path)) return null
  return { path, title: (h1 ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) }
}

/** Returns the error text for the text field, or '' when it is fine. */
export function textError(text: string) {
  const n = text.trim().length
  return n < TEXT_MIN ? `Schreibe mindestens ${TEXT_MIN} Zeichen.` : n > TEXT_MAX ? `Höchstens ${TEXT_MAX} Zeichen.` : ''
}

export const buildBody = (d: Draft, page: Page | null, client: Client) => ({
  kind: d.kind,
  text: d.text.trim(),
  ...(d.withPage && page ? { page } : {}),
  client: { version: client.version.slice(0, 100), userAgent: client.userAgent.slice(0, 500), viewportWidth: Math.max(0, Math.round(client.viewportWidth)) },
})

export const sendError = (e: unknown) =>
  e instanceof ApiError && e.status === 429 ? `Du hast gerade viel geschickt. Versuche es in ${Math.max(1, Math.ceil((e.retryAfter ?? 60) / 60))} Min. nochmals.`
  : e instanceof ApiError && e.code === 'validation' ? 'Das Feedback ist nicht gültig. Prüfe den Text.'
  : 'Das hat nicht geklappt. Dein Text bleibt erhalten, versuche es nochmals.'

export const THANKS = 'Danke! Dein Feedback ist angekommen.'
