import { buildAwk, buildSheet, formatAwk, formatSheet, participantCount, type AttendancePeriod } from './ndsExport'
import { byName, UNREADABLE } from './names'
import { type CoursePerson, type ExportPreview, type JsCourse, type JsCourseTime } from './jsCourse'
import type { Kdf, Verifier } from './password'
import { endSupport, keyState } from './crypto/store'
import type { FieldKeys } from './crypto/fields'
/** Resource code of an apparatus in the club's sport packet (`BA`, `RE`, …). The list is in `packets/getu/manifest.json`. */
export type ResourceCode = string
export type Role = 'coach' | 'head_coach' | 'club_admin' | 'js_coach' | 'participant'
export type CoachFunction = 'leiter' | 'hilfsleiter'
export type Feature = 'trainingsplan' | 'attendance' | 'elements' | 'lists' | 'contests'
export type ContestStatus = 'planned' | 'live' | 'closed'
/** A contest as the client holds it: name, categories and grades opened (they are sealed only, ADR 0019); `unreadable` counts grades that did not open. */
export type ContestScore = { id: string; discipline: ResourceCode; value: number; updatedAt: string; /** The envelope as read, sent back as the expected one. */ valueCt?: string }
export type GradeEnvelope = { id: string; value: number; valueCt?: string }
export type ContestEntry = { id: string; personId: string; category: string; disciplines: ResourceCode[]; scores: ContestScore[] }
export type ContestData = { id: string; packet: string; name: string; date: string; disciplines: ResourceCode[]; status: ContestStatus; entries: ContestEntry[]; updatedAt: string; unreadable: number }
export type ContestEntryChange = { id: string; personId: string; category: string; disciplines?: ResourceCode[]; added?: boolean }
export type ClubStatus = 'active' | 'suspended'
export type Club = { id: string; slug: string; name: string; hasLogo: boolean; features: Feature[]; status: ClubStatus }
export type Me = { id: string; accountId: string; name: string; username: string | null; email: string | null; emailVerified: boolean; usernameLoginUntil: string | null; roles: Role[]; actingRole?: ActingRole | null; actingBy?: { id: string; name: string } | null; platformAdmin: boolean; club: Club | null }
/** Byte strings are base64url without padding (api/v2/crypto.yaml). */
export type UnlockInput = { method: 'password' | 'passkey' | 'recovery'; methodId: string; wrapped: string }
export type Unlock = UnlockInput & { id: string; createdAt: string }
export type AccountKeyInput = { suite: number; xPk: string; sPk: string; sig: string; sealAmk: string; unlocks: UnlockInput[]; currentAuthKey: string }
export type AccountKey = Omit<AccountKeyInput, 'unlocks' | 'currentAuthKey'> & { unlocks: Unlock[]; createdAt: string }
export type ClubKeyWrapInput = { scope: number; epoch: number; accountId: string | null; wrapped: string; sig: string }
export type ClubKeys = { scopes: { scope: number; epoch: number; rotate: boolean }[]; wraps: (ClubKeyWrapInput & { signerAccountId: string })[]; keyedAdmins: number; escrowAt?: string | null; escrowBy?: string | null }
export type RosterRow = { seq: number; entry: string; sig: string; signerAccountId: string; createdAt: string }
export type RosterTodo = { personId: string | null; accountId: string; action: 'add' | 'key' | 'role' | 'remove'; roles: Role[]; xPk: string | null; sPk: string | null; sig: string | null }
export type ResealItem = { field: string; rowId: string; plain: string | null; ct: string | null; token: string }
export type ResealWrite = { field: string; rowId: string; token: string; ct: string; bidx?: string }
export type ActingRole = 'coach' | 'head_coach' | 'js_coach'
/** `groupIds` are the groups the person regularly coaches. */
export type ActingOptions = { roles: ActingRole[]; people: { id: string; name: string; roles: Role[]; groupIds: string[] }[] }
export type Membership = { club: Club; roles: Role[]; lastOpened: boolean }
export type LoginState = 'active' | 'invited' | 'none' | 'locked'
export type Person = {
  id: string; name: string; firstName?: string; lastName?: string; roles: Role[]; hasLogin: boolean; groupIds: string[]
  jsNumber: string | null // Null for everyone without the js_coach role.
  coachFunction: CoachFunction
  accountId?: string | null // Only for a club admin: links the person to a key in the member list.
  // Only admin callers receive these fields.
  email?: string | null; emailState?: 'verified' | 'suggested' | 'missing'; loginState?: LoginState; inviteExpiresAt?: string | null; lastLoginAt?: string | null
}
export type Participant = { id: string; name: string; firstName?: string; lastName?: string; roles: Role[]; groupIds: string[]; archived: boolean; hasLogin: boolean; jsNumber: string | null }
export type Settings = {
  sessionDays: number; maxFailedLogins: number; lockMinutes: number; passwordMinLength: number; inviteDays: number
  backupEnabled: boolean; backupTime: string; backupKeepDays: number
  clubName: string; privacyUrl: string
  webmasterEmail: string; resetMinutes: number; passwordResetEnabled: boolean; usernameLoginUntil: string | null
}
export type MailStatus = { state: 'ready' | 'off' | 'error'; host: string | null; from: string | null; sentToday: number; dailyLimit: number; lastError: { at: string; text: string } | null }
export type FeedbackKind = 'bug' | 'idea' | 'question'
export type Feedback = { id: string; at: string; person: { id: string; name: string } | null; kind: FeedbackKind; text: string; page: { path: string; title: string } | null; client: { version: string; userAgent: string; viewportWidth: number }; status: 'new' | 'done'; hasScreenshot: boolean; textSealed?: string | null }
export type PlatformFeedback = Feedback & { clubId: string; clubName: string }
export type Status = {
  env: 'dev' | 'test' | 'prod'; version: string; buildDate: string; publicUrl: string
  database: { reachable: boolean; migration: string | null }
  lastBackup: { at: string; ok: boolean; error?: string } | null
  sessions: number
}
export type Backup = { name: string; at: string; trigger: 'auto' | 'before_generate' | 'manual'; person: string | null; size: number; encrypted: boolean }
export type AuditArea = 'plan' | 'calendar' | 'people' | 'system' | 'auth' | 'mail' | 'elements' | 'settings' | 'pay'
export type AuditEntry = { id: string; at: string; personId: string | null; area: AuditArea; action: string; detail: Record<string, unknown> }
export type AuditFilter = { area?: AuditArea; personId?: string; from?: string; to?: string }
/** Query string of `GET /platform/feedback`: only the filters that are set. */
export const platformFeedbackQuery = (f: { clubId?: string; status?: string }) => new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString()
export const auditQuery = (f: object, cursor?: string) =>
  new URLSearchParams(Object.entries({ ...f, cursor }).filter(([, v]) => v) as [string, string][]).toString()
export type MemberRole = 'coach' | 'head_coach' | 'club_admin'
export type PlatformClub = Club & { memberCount: number; admins: { name: string; pending: boolean }[]; openInvites: number; lastLoginAt: string | null; createdAt: string; statusReason: string | null; deleteAfter?: string | null }
export type CreatedClub = PlatformClub & { inviteUrl: string | null }
export type PlatformMember = { personId: string; accountId: string; name: string; email: string | null; role: MemberRole; login: 'active' | 'invited' | 'locked' | 'never'; inviteExpiresAt: string | null; lastLoginAt: string | null; otherClubs: number }
export type PlatformUser = { accountId: string; email: string | null; platformAdmin: boolean; login: PlatformMember['login']; clubs: { clubId: string; clubName: string; personId: string; role: MemberRole }[] }
export type PlatformAdmin = { accountId: string; name: string; email: string | null; clubs: string[]; since: string }
export type PlatformArea = 'clubs' | 'members' | 'features' | 'admins' | 'system' | 'backup'
export type PlatformAuditEntry = { id: string; at: string; actor: string; clubId: string | null; clubName: string | null; area: PlatformArea; action: string; text: string; detail: Record<string, unknown> }
export type PlatformAuditFilter = { clubId?: string; area?: PlatformArea; from?: string; to?: string }
export type PlatformSettings = Pick<Settings, 'sessionDays' | 'maxFailedLogins' | 'lockMinutes' | 'passwordMinLength' | 'resetMinutes' | 'passwordResetEnabled' | 'usernameLoginUntil' | 'backupEnabled' | 'backupTime' | 'backupKeepDays' | 'privacyUrl' | 'inviteDays' | 'webmasterEmail'> & { privacyVersion: string | null; clubTermsVersion: string | null; registrationEnabled: boolean } & AppLinks
/** Links to the test versions of the phone apps; empty means none. */
export type AppLinks = { androidTestGroupUrl: string; androidTestUrl: string; iosTestUrl: string }
export type NewClub = { slug: string; name: string; adminEmail: string; adminFirstName?: string; adminLastName?: string; features: Feature[] }
export type JoinRole = 'coach' | 'head_coach'
export type JoinInfo = { clubName: string; role: JoinRole; approval: boolean; expiresAt: string }
export type JoinResult = { state: 'joined' | 'requested'; inviteUrl?: string }
export type JoinLink = { id: string; role: JoinRole; singleUse: boolean; approval: boolean; createdAt: string; expiresAt: string }
export type JoinRequest = { id: string; firstName: string; lastName: string; email: string; role: JoinRole; requestedAt: string }
export type ApiKey = { id: string; name: string; scopes: string[]; createdAt: string; expiresAt: string; lastUsedAt?: string | null }
export type Invite = { url: string; expiresAt: string; mailQueued: boolean }
export type RegistrationInfo = { email: string; expiresAt: string; passwordMinLength: number; privacyVersion: string; clubTermsVersion: string }
export type RegistrationBody = { password: Verifier; firstName: string; lastName: string; clubName: string; clubSlug: string; privacyVersion: string; clubTermsVersion: string }
export type Privacy = { current?: string | null; accepted?: string | null }
export type LoginPage = { passwordMinLength?: number; registrationEnabled?: boolean; privacyUrl: string; env: 'dev' | 'test' | 'prod'; passwordResetEnabled: boolean; usernameLoginUntil: string | null }
export type CoachSlot = {
  id: string
  groupSessionId: string
  person: { id: string; name: string } | null
  origin: 'regular' | 'claimed' | 'assigned' | null
  until?: string | null // The end of this leader's Leitung (HH:MM) when they leave early.
}
export type GroupSession = {
  id: string
  group: { id: string; name: string; level: string; color?: string | null }
  resources: ResourceCode[]
  status: 'planned' | 'cancelled'
  slots: CoachSlot[]
}
export type SessionBase = {
  id: string
  training: { id: string; name: string }
  date: string
  startTime: string
  endTime: string
  facility: { id: string; name: string }
  status: 'planned' | 'cancelled'
}
export type Session = SessionBase & { groups: GroupSession[] }
export type Clash = {
  date: string
  facility: { id: string; name: string }
  resource: ResourceCode
  from: string
  to: string
  capacity: number
  groups: { trainingId?: string; groupId?: string; training: string; group: string }[]
}
export type Day = {
  date: string
  calendar: { id?: string; label: string; noTraining: boolean; trainingId: string | null; facilityId: string | null; groups?: PersonRef[] }[]
  absences: { person: { id: string; name: string }; kind: 'A' | 'E' }[]
  /** Planned absences of participants (ADR 0029), sent to coaches only. */
  participantAbsences?: { person: PersonRef; groupId: string; kind: ParticipantAbsenceKind }[]
  sessions: Session[]
  clashes: Clash[]
}
export type BoardEntry = { slot: CoachSlot; session: SessionBase; groupSession: GroupSession; myConflict: { groupSession: { id: string }; group: { id: string; name: string } } | null }
export type Absence = { date: string; kind: 'A' | 'E' | 'P' }
export type HeadCoach = { id: string; name: string; email: string | null }
export type CalendarKind = 'school_holidays' | 'public_holiday' | 'facility_closed' | 'competition' | 'event'
export type CalendarEntry = { id: string; from: string; to: string; label: string; noTraining: boolean; trainingId: string | null; facilityId: string | null; groupIds?: string[]; kind: CalendarKind
  // Set on an entry from a subscribed calendar (docs/adr/0032-calendar-feeds.md): the feed, the values of its last import and what was done with it here.
  feedId?: string | null; feedLabel?: string | null; feedFrom?: string | null; feedTo?: string | null; feedGone?: boolean; hidden?: boolean }
export type CalendarBody = Partial<Omit<CalendarEntry, 'id'>>
/** A subscribed ICS calendar; `lastSyncedAt` is the last good sync and `lastError` a code, see `FEED_ERRORS` in `calendar.ts`. */
export type CalendarFeed = { id: string; name: string; url: string; kind: CalendarKind; noTraining: boolean; reviewNew: boolean; lastCheckedAt?: string | null; lastSyncedAt?: string | null; lastError?: string | null; entryCount: number; hiddenCount: number; changedCount: number }
export type CalendarFeedBody = Pick<CalendarFeed, 'name' | 'url' | 'kind' | 'noTraining' | 'reviewNew'>
export type Affected = { date: string; training: { id: string; name: string }; entry: { id: string; label: string }; groups?: PersonRef[] }

export type FacilityRef = { id: string; name: string }
export type TrainingTime = { id: string; trainingId: string; weekday: number; startTime: string; endTime: string; facility: FacilityRef }
/** When a regular coach is planned (ADR 0029). Absent `everyWeeks` is 1, that is every week. */
export type Recurrence = { everyWeeks?: number; startsOn?: string | null; endsOn?: string | null }
export type RegularRule = Recurrence & { timeId: string; personId: string }
export type ParticipantAbsenceKind = 'A' | 'E'
export type Group = {
  id: string
  trainingId: string
  name: string
  level: string
  color: string | null
  coachesNeeded: number
  pos: number
  archived: boolean
  participantCount: number
  regularCoaches: (Recurrence & { timeId: string; person: { id: string; name: string } })[]
}
export type Training = { id: string; name: string; pos: number; archived: boolean; times: TrainingTime[]; groups: Group[] }
export type Facility = { id: string; name: string; resources: Record<ResourceCode, number>; archived: boolean }
/** GeTu plan settings of a group (`GET /packets/getu/groups`). */
export type GroupPlan = { groupId: string; rotation: ResourceCode[]; perSession: number }
export type PlanMode = 'fill' | 'rebuild'
export type PlanRange = { from: string; to: string; mode: PlanMode }
export type PlanSummary = { create: number; update: number; unchanged: number; remove: number; kept: number; conflicts: number; clashes: number }
export type GroupAction = 'create' | 'update' | 'unchanged' | 'kept' | 'remove'
export type CoachName = { personId?: string | null; name: string | null }
export type PlanItem = {
  action: GroupAction | 'conflict'
  date: string
  trainingId?: string
  training: string
  startTime: string
  endTime: string
  facility: FacilityRef
  groups: { groupId?: string; group: string; action: GroupAction; before: { resources: ResourceCode[]; coaches: CoachName[] } | null; resources: ResourceCode[]; coaches: CoachName[] }[]
}
export type PlanPreview = {
  token: string
  summary: PlanSummary
  items: PlanItem[]
  skipped: { date: string; calendarEntryId?: string; trainingId?: string | null; training: string | null; label: string; groups?: PersonRef[] }[]
  clashes: Clash[]
}

export type AttendanceKind = 'Training' | 'Wettkampf' | 'Trainingstag' | 'Lagertag'
export type PersonRef = { id: string; name: string }
export type AttendanceGroup = {
  group: { id: string; name: string; level: string; color?: string | null; training: { id: string; name: string } }
  sessionId?: string | null; readOnly?: boolean; startTime: string | null; endTime: string | null; mine: boolean
  recordedBy: PersonRef | null; recordedAt: string | null; empty: boolean; skipped?: boolean
  leaders: { id: string; name: string; function: CoachFunction; until?: string | null }[]; leadersPrefilled: boolean; openSlots: number
  courseFunctions?: { personId: string; rowId: string; function: CoachFunction; functionCt?: string | null }[]
  members: { id: string; name: string; present: boolean; moved?: boolean; absence?: ParticipantAbsenceKind }[]
}
export type CalendarDay = { date: string; planned: number; open: number; recorded: number; openMine?: number; plannedMine?: number }
/** `actingPersonId` is there only when `by` saved as somebody else; `present`, `leaderIds` and `driverIds` only when the save changed them (docs/adr/0012-server-written-text.md). */
export type AttendanceLogEntry = {
  at: string; by: PersonRef; actingPersonId?: string; group: { id: string; name: string } | null
  entryKind?: 'group' | 'drivers'; present?: number; empty?: boolean; skipped?: boolean; leaderIds?: string[]; driverIds?: string[]
}
export type AttendanceDay = {
  date: string; kind: AttendanceKind; durationMin: number | null; recorded: boolean; drivers: PersonRef[]; groups: AttendanceGroup[]
  log: AttendanceLogEntry[]
}
export type AttendanceSave = { kind?: AttendanceKind; durationMin?: number | null; drivers?: string[]; groups: { groupId: string; sessionId?: string; added: string[]; removed: string[]; leaders?: string[]; empty?: boolean; skipped?: boolean }[] }
export type Season = { startMonth: number; startDay: number }
export type PayRates = { leiter: number; hilfsleiter: number; fahrt: number }
export type PayCounts = { leiter: number; hilfsleiter: number; fahrten: number }
export type Einsatz = { leaderFunctions?: { rowId: string; functionCt?: string | null }[]; date: string; kind: AttendanceKind; time: string | null; durationMin: number | null; groups: PersonRef[]; function: CoachFunction; drove: boolean }
export type PayLeaders = { from: string; to: string; leaders: { date: string; personId: string; groupId: string; rowId: string; function: CoachFunction; functionCt?: string | null; time: string | null; kind: AttendanceKind; durationMin: number | null }[]; drivers: { date: string; personId: string }[] }
export type MyEinsaetze = { from: string; to: string; rows: Einsatz[]; counts: PayCounts }
export type JsCourseInput = { name: string; ndsNumber: string | null; place: string | null; from: string; to: string; times: JsCourseTime[] }
export type Tasks = { count: number; attendance: { date: string; group: PersonRef; training: PersonRef; sessionId: string; startTime: string; mine?: boolean }[] }
export type Preferences = { notifyAttendance: boolean; notifyHour: number; notifyEvery: 1 | 2 | 7; notifyOpenSlots?: boolean; notifyOpenHour?: number }

export type Element = {
  id: number; title: string; apparatus: ResourceCode | null; difficulty: string | null
  levels: string[]; groups: string[]; criteria: string[]; pictogram: string | null; withdrawn: boolean
}
export type ElementAbbreviation = { abbr: string; expansion: string }
export type ElementHint = { id: string; elementId: number; body: string; author: PersonRef; createdAt: string; updatedAt: string; mine: boolean }
export type ListCategory = 'K1' | 'K2' | 'K3' | 'K4' | 'K5' | 'K6' | 'K7' | 'DH'
export type ElementListSummary = { id: string; kind: 'routine' | 'list'; name: string; apparatus: ResourceCode | null; category: ListCategory | null; itemCount: number; people: PersonRef[]; groups: PersonRef[]; updatedAt: string; updatedBy: PersonRef }
export type ElementListInput = { kind: 'routine' | 'list'; name: string; apparatus: ResourceCode | null; category: ListCategory | null; items: { id?: string; elementId: number; note: string | null }[]; people: string[]; groups: string[] }
export type ElementList = Omit<ElementListInput, 'items' | 'people' | 'groups'> & { id: string; items: { id?: string; element: Element; note: string | null }[]; people: PersonRef[]; groups: PersonRef[]; updatedAt: string; updatedBy: PersonRef }
export type ElementDetail = { element: Element; hints: ElementHint[]; lists: { id: string; kind: 'routine' | 'list'; name: string; position: number }[] }

export type ElementsImportSummary = { created: number; changed: number; withdrawn: number; restored: number; unchanged: number }
export type ElementsPreview = {
  token: string; fileSha256: string; summary: ElementsImportSummary
  items: { action: 'create' | 'update' | 'withdraw' | 'restore'; id: number; title: string; apparatus: ResourceCode | null; changes?: { field: string; from: unknown; to: unknown }[] }[]
}
export type ElementImport = { id: string; createdAt: string; person: PersonRef | null; fileSha256: string; summary: ElementsImportSummary }

/** The build's dotted version, sent as `X-Client` (set at build time as `VITE_APP_VERSION`). */
// shortcut: links, images and location downloads cannot send headers, so they count as client `unknown`, upgrade only if the server must tell them apart.
export const APP_VERSION = /^\d+(\.\d+)*/.exec(import.meta.env.VITE_APP_VERSION ?? '')?.[0] ?? '0.0.0'
const CLIENT = `web/${APP_VERSION}`

/** Fired on a 426 `client_outdated` answer; the app shows a reload hint. */
export const CLIENT_OUTDATED = 'client-outdated'

/** Fired on a 401 `unauthenticated`: the session expired or was ended elsewhere. */
export const SESSION_ENDED = 'session-ended'

export class ApiError extends Error {
  /** `clubs`: only with `last_admin` of the account deletion (ADR 0027). */
  constructor(public status: number, public code: string, public retryAfter?: number, public reason?: string, public clubs?: { id: string; name: string }[],
    /** `path`: the wrong place of a catalogue import. `current`: the stored grade on a `list_stale` of one. */
    public path?: string, public current?: unknown) {
    super(code)
  }
}

/** Fired on a 403 `privacy_acceptance_required`; the app then shows the agreement screen (ADR 0026 §7). */
export const PRIVACY_REQUIRED = 'privacy-required'

/** Fired when the view changed without this tab asking: acting ended on the server (409 `acting_ended`, ADR 0025) or another tab switched. */
export const ACTING_ENDED = 'acting-ended'
/** `me` is missing when the server could not be told to stop acting; `was` is the view before, when the sender knows it. */
export type ActingEnded = { me?: Me; was?: Me; lost: boolean }
// Changes of the view run one after the other, so that the shown `Me` comes from the last answer.
let turn: Promise<unknown> = Promise.resolve()
const inTurn = <T>(f: () => Promise<T>) => {
  const p = turn.then(f)
  turn = p.catch(() => {})
  return p
}
let switches = 0
const switchActing = (method: string, path: string, body?: unknown) => inTurn(async () => {
  const me = await req<Me>(method, path, body)
  switches++
  return me
})
let ending: Promise<Me | undefined> | undefined
let lost = false // A call of this round was a change, so it was not saved.
/** Parallel failures share one DELETE and one event. `since` is the number of switches when the failed request was sent. */
export function endActing(wrote = false, since = switches) {
  lost ||= wrote
  return (ending ??= inTurn(async () => {
    // A switch since then already replaced the view that ended.
    if (since !== switches) return void (lost = false)
    try {
      const me = await req<Me>('DELETE', '/me/acting-person')
      switches++
      globalThis.dispatchEvent(new CustomEvent<ActingEnded>(ACTING_ENDED, { detail: { me, lost } }))
      lost = false
      return me
    } catch {
      // Still acting, so the next request tries again.
      globalThis.dispatchEvent(new CustomEvent<ActingEnded>(ACTING_ENDED, { detail: { lost } }))
    }
  }).finally(() => (ending = undefined)))
}

/** `raw`: send the body as is; a string value is its content type. */
async function req<T>(method: string, path: string, body?: unknown, raw?: boolean | string, signal?: AbortSignal): Promise<T> {
  // A support session is read-only (ADR 0024): nothing but leaving it is ever sent, not even in the background. The server refuses too.
  const support = keyState().support
  if (support && method !== 'GET' && !(method === 'DELETE' && ['/support/session', '/auth/session'].includes(path))) throw new ApiError(403, 'forbidden')
  // While acting ends, a change could arrive as the real person: it is not sent.
  if (ending && method !== 'GET' && !path.startsWith('/me/acting-') && path !== '/auth/session') {
    lost = true
    throw new ApiError(409, 'acting_ended')
  }
  const since = switches
  const res = await fetch('/api/v2' + path, {
    method,
    credentials: 'same-origin',
    signal,
    headers: { 'X-Client': CLIENT, ...(body === undefined ? {} : { 'Content-Type': typeof raw === 'string' ? raw : 'application/json' }) },
    body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 426) globalThis.dispatchEvent(new Event(CLIENT_OUTDATED))
    const p = await res.json().catch(() => null)
    // The grant ended or ran out: forget its keys.
    if (keyState().support && !keyState().support!.ended && (p?.code === 'support_inactive' || p?.code === 'club_required')) endSupport()
    if (p?.code === 'acting_ended' && path !== '/me/acting-person') {
      const me = await endActing(method !== 'GET', since)
      // `/me` answers with the real person, else a reload would land on the login page.
      if (me && method === 'GET' && path === '/me') return me as T
    }
    if (p?.code === 'unauthenticated') globalThis.dispatchEvent(new Event(SESSION_ENDED))
    if (p?.code === 'privacy_acceptance_required') globalThis.dispatchEvent(new Event(PRIVACY_REQUIRED))
    throw new ApiError(res.status, p?.code ?? 'unknown', typeof p?.retryAfter === 'number' ? p.retryAfter : undefined, typeof p?.reason === 'string' ? p.reason : undefined, Array.isArray(p?.clubs) ? p.clubs : undefined, typeof p?.path === 'string' ? p.path : undefined, p?.current)
  }
  if (/^(image\/|application\/octet-stream)/.test(res.headers.get('Content-Type') ?? '')) return (await res.blob()) as T
  // 204 and bodiless 202 answers have no JSON to parse.
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

type LogPage = { entries: { seq: number; entry: string; personId?: string | null }[]; anchor?: { seq: number; hash: string } | null }
export type GrantWrap = { scope: number; epoch: number; wrapped: string; sig: string }
export type SupportGrant = { grantId: string; scopes: number[]; until: string; reason: string; clubId: string; clubName: string }
export type SupportSession = { clubId: string; clubName: string; active: boolean; grant: string; sig: string; signerAccountId: string; wraps: GrantWrap[] }

type D = typeof import('./crypto/data')
/** Once this tab holds the club keys, the sealed properties of an answer are opened; until then the plaintext stays (ADR 0020 decision 5). */
const read = <T>(p: Promise<T>, f: (d: D, k: FieldKeys, r: T) => T): Promise<T> =>
  p.then(async (r) => {
    const k = keyState().fields
    return k ? f(await import('./crypto/data'), k, r) : r
  })
/** The body's properties that have a sealed column (crypto spec §5); `groups` and `people` are a list's assignees. */
export const SEALED = ['name', 'level', 'label', 'body', 'note', 'firstName', 'lastName', 'coachFunction', 'jsNumber', 'ndsNumber', 'place', 'function', 'fahrt', 'hilfsleiter', 'leiter', 'groups', 'people']
const sealable = (b: unknown): boolean =>
  Array.isArray(b) ? b.some(sealable) : Object.entries(b as object).some(([p, v]) => (p === 'items' ? sealable(v) : SEALED.includes(p) && v != null && v !== '' && v.length !== 0))
/** The body with its envelopes (and client-chosen id on a create); the plaintext stays beside them until the contract. */
const seal = async <B>(body: B, f: (d: D, k: FieldKeys, b: B) => B | Promise<B>, sendUnreleased = false): Promise<B> => {
  let k = keyState().fields
  // A locked tab, or one without any club key, must not send a sealed value in plaintext.
  if (!k?.held.size && sealable(body)) k = await (await import('./crypto/flow')).keysForWrite(sendUnreleased)
  if (!k) return body
  const d = await import('./crypto/data')
  try {
    return await f(d, k, body)
  } catch (e) {
    if (!(e instanceof Error && e.message === 'no_key')) throw e
  }
  // A key this person should hold is missing, so a rotation may have landed since the club was loaded: read it once more.
  k = (await (await import('./crypto/flow')).keysForWrite(sendUnreleased))!
  try {
    return await f(d, k, body)
  } catch (e) {
    if (!(e instanceof Error && e.message === 'no_key')) throw e
    // Still missing: the same as not released.
    if (!sendUnreleased) throw new Error('not_released')
    return f(d, { ...k, required: [] }, body)
  }
}
/**
 * Client-made row ids, kept until the request succeeds: sent again after a lost answer it creates nothing twice.
 * A different request (other list, other elements) gets other ids.
 */
const unsent = new Map<string, string[]>()
const once = async <T>(key: string, n: number, send: (ids: string[]) => Promise<T>) => {
  const ids = unsent.get(key) ?? Array.from({ length: n }, () => crypto.randomUUID())
  unsent.set(key, ids)
  try {
    const r = await send(ids)
    unsent.delete(key)
    return r
  } catch (e) {
    if (e instanceof ApiError && e.code === 'id_taken') unsent.delete(key)
    throw e
  }
}
const each = <T>(f: (d: D, k: FieldKeys, x: any) => any) => (d: D, k: FieldKeys, l: T[]) => l.map((x) => f(d, k, x)) as T[]

/** Contests are sealed only: without the club keys in this tab there is nothing to show, never a plaintext fallback. */
const keysOrThrow = () => {
  const k = keyState().fields
  if (!k) throw new Error('keys_locked')
  return k
}
const contestRead = <T>(p: Promise<T>, f: (d: D, k: FieldKeys, r: T) => T): Promise<T> => p.then(async (r) => f(await import('./crypto/data'), keysOrThrow(), r))
const sealedWith = async <T>(f: (d: D, k: FieldKeys) => T): Promise<T> => f(await import('./crypto/data'), keysOrThrow())
/** A grade save refused because somebody else's grade (null: a removed one) is stored there now. */
export class GradeConflict extends Error {
  constructor(public current: ContestScore | null) {
    super('list_stale')
  }
}
/** The error to throw for a refused grade save; `grade_unreadable` when the stored grade does not open, so nobody is asked to overwrite it. */
const gradeConflict = async (e: unknown) => {
  if (!(e instanceof ApiError && e.code === 'list_stale' && e.current !== undefined)) return e
  if (e.current === null) return new GradeConflict(null)
  const current = await sealedWith((d, k) => d.openScore(k, e.current as ContestScore))
  return current ? new GradeConflict(current) : new Error('grade_unreadable')
}
const range = (from?: string, to?: string) => (from && to ? `?from=${from}&to=${to}` : '')

const courses = (archived: boolean) => read(req<JsCourse[]>('GET', `/js/courses?archived=${archived}`), (d, k, r) => d.openCourses(k, r))

const coursePeopleIds = (archived: boolean) => req<{ courseId: string; personIds: string[]; groupIds: string[]; missingPersonIds: string[] }[]>('GET', `/js/course-people?archived=${archived}`)
const coursePeople = (id: string) => read(req<CoursePerson[]>('GET', `/js/courses/${id}/people`), (d, k, r) => d.openCoursePeople(k, r))
/** Reads the lists an answer's names resolve from (each only when not read yet), then opens the answer. */
const planNamed = async <T>(p: Promise<T>, f: (d: D, k: FieldKeys, r: T) => T): Promise<T> => {
  const r = await p
  const k = keyState().fields
  if (!k) return r
  const d = await import('./crypto/data')
  d.forClub(k.clubId)
  await Promise.all([!d.namesKnown() && Promise.all([api.people(), api.groups(), api.trainings()]), !d.calendarKnown() && api.calendar().catch((e) => {
    // The calendar belongs to the feature «trainingsplan»; a club without it has no labels to resolve, so it counts as read.
    if (!(e instanceof ApiError && e.status === 403 && e.code === 'feature_off')) throw e
    d.openCalendars(k, [])
  }), !d.facilitiesKnown() && api.facilities()])
  return f(d, k, r)
}
/** Group regular coaches resolve from the people list, so it is read before groups and trainings. */
const peopleFirst = async () => { const k = keyState().fields; if (!k) return; const d = await import('./crypto/data'); d.forClub(k.clubId); await Promise.all([!d.peopleKnown() && api.people(), !d.facilitiesKnown() && api.facilities()]) }
/** Reads the people and groups first, so names embedded in an answer resolve from them. */
const named = () => Promise.all([api.people(), api.groups()])

const exportFiles = async (c: JsCourse, from: string, to: string, audited = false) => {
  const [feed, people, groups, trainings, facilities] = await Promise.all([read(req<AttendancePeriod>('GET', `/attendance/period?from=${from}&to=${to}${audited ? `&courseId=${c.id}` : ''}`), (d, k, r) => d.openPeriod(k, r)), api.people(), api.groups(), api.trainings(), api.facilities()])
  // A sealed list may still name a deleted person.
  const known = new Set(people.map((p) => p.id))
  const period = { ...feed, entries: feed.entries.map((e) => ({ ...e, presentIds: e.presentIds.filter((id) => known.has(id)) })) }
  const names = { people, groups: new Map(groups.map((g) => [g.id, g.name])), trainings: new Map(trainings.map((t) => [t.id, t.name])), facilities: new Map(facilities.map((f) => [f.id, f.name])) }
  const o = { course: { id: c.id, place: c.place } }
  return { awk: buildAwk(period, names, o), sheet: buildSheet(period, names, o), participants: participantCount(period, c.id), groups: names.groups }
}

export const api = {
  health: () => req<{ status: 'ok'; env: 'dev' | 'test' | 'prod'; version: string }>('GET', '/healthz'),
  prelogin: (email: string) => req<Kdf>('POST', '/auth/prelogin', { email }),
  login: (login: string, authKey: string) => req<Me>('POST', '/auth/session', { login, authKey }),
  logout: () => req<void>('DELETE', '/auth/session'),
  me: () => req<Me>('GET', '/me'),
  invite: (token: string) => req<{ name: string; email: string | null; purpose: 'invite' | 'reset' | 'verify_email'; expiresAt: string; passwordMinLength: number }>('GET', `/auth/invites/${token}`),
  accountKey: () => req<AccountKey>('GET', '/account/key'),
  putAccountKey: (body: AccountKeyInput) => req<AccountKey>('PUT', '/account/key', body),
  putUnlock: (body: UnlockInput) => req<Unlock>('PUT', '/account/unlocks', body),
  changePassword: (body: { currentAuthKey: string; password: Verifier; wrapped: string }) => req<void>('PUT', '/account/password', body),
  clubKeys: () => req<ClubKeys>('GET', '/club/keys'),
  putClubKeys: (wraps: ClubKeyWrapInput[]) => req<void>('PUT', '/club/keys', { wraps }),
  roster: () => req<{ entries: RosterRow[]; todo: RosterTodo[] }>('GET', '/club/roster'),
  appendRoster: (entry: string, sig: string) => req<RosterRow>('POST', '/club/roster', { entry, sig }),
  reseal: (limit = 100) => req<{ items: ResealItem[]; remaining: number }>('GET', `/club/reseal?limit=${limit}`),
  putReseal: (items: ResealWrite[]) => req<{ written: number; skipped: number }>('PUT', '/club/reseal', { items }),
  grantLog: (after?: number) => req<LogPage>('GET', `/club/grants${after ? `?after=${after}` : ''}`),
  supportLog: (after?: number) => req<LogPage>('GET', `/club/support-log${after ? `?after=${after}` : ''}`),
  createGrant: (body: { grant: string; sig: string; wraps: GrantWrap[] }) => req<unknown>('POST', '/club/grants', body),
  endGrant: (id: string) => req<void>('DELETE', `/club/grants/${id}`),
  supportGrants: () => req<SupportGrant[]>('GET', '/support/grants'),
  supportSession: () => req<SupportSession>('GET', '/support/session'),
  openSupportSession: (grantId: string) => req<SupportSession>('POST', '/support/session', { grantId }),
  closeSupportSession: () => req<void>('DELETE', '/support/session'),
  putEscrow: (sealedCrk: string, sig: string) => req<void>('PUT', '/club/escrow', { sealedCrk, sig }),
  deleteEscrow: () => req<void>('DELETE', '/club/escrow'),
  /** Answers nothing (204) for a `verify_email` link. */
  acceptInvite: (token: string, body: { password?: Verifier }) =>
    req<Me>('POST', `/auth/invites/${token}`, body),
  passwordReset: (email: string) => req<void>('POST', '/auth/password-reset', { email }),
  joinInfo: (token: string) => req<JoinInfo>('GET', `/auth/join-links/${token}`),
  startJoin: (token: string, email: string) => req<void>('POST', `/auth/join-links/${token}`, { email }),
  confirmJoin: (token: string, body: { code: string; firstName: string; lastName: string }) => req<JoinResult>('POST', `/auth/join-links/${token}/confirm`, body),
  joinLinks: () => req<JoinLink[]>('GET', '/join-links'),
  createJoinLink: (body: { role: JoinRole; validDays: number; singleUse: boolean; approval: boolean }) => req<{ link: JoinLink; url: string }>('POST', '/join-links', body),
  deleteJoinLink: (id: string) => req<void>('DELETE', `/join-links/${id}`),
  joinRequests: () => req<JoinRequest[]>('GET', '/join-requests'),
  approveJoinRequest: (id: string) => req<{ personId: string }>('POST', `/join-requests/${id}/approve`),
  refuseJoinRequest: (id: string) => req<void>('DELETE', `/join-requests/${id}`),
  apiKeys: () => req<ApiKey[]>('GET', '/me/api-keys'),
  createApiKey: (body: { name: string; scopes: string[]; validDays: number }) => req<{ key: ApiKey; token: string }>('POST', '/me/api-keys', body),
  deleteApiKey: (id: string) => req<void>('DELETE', `/me/api-keys/${id}`),
  startRegistration: (email: string) => req<void>('POST', '/auth/registrations', { email }),
  registration: (token: string) => req<RegistrationInfo>('GET', `/auth/registrations/${token}`),
  completeRegistration: (token: string, body: RegistrationBody) => req<Me>('POST', `/auth/registrations/${token}`, body),
  privacy: () => req<Privacy>('GET', '/me/privacy'),
  acceptPrivacy: (version: string) => req<unknown>('PUT', '/me/privacy', { version }),
  deleteAccount: (body: { currentAuthKey: string; deleteClubs?: string[] }) => req<void>('POST', '/account/deletion', body),
  setEmail: (email: string) => req<void>('POST', '/me/email', { email }),
  clubs: () => req<Membership[]>('GET', '/me/clubs'),
  actingOptions: () => req<ActingOptions>('GET', '/me/acting-options'),
  setActingRole: (role: ActingRole) => switchActing('PUT', '/me/acting-role', { role }),
  setActingPerson: (personId: string) => switchActing('PUT', '/me/acting-person', { personId }),
  stopActing: () => switchActing('DELETE', '/me/acting-person'),
  chooseClub: (clubId: string) => req<Me>('PUT', '/me/club', { clubId }),
  putLogo: (file: Blob) => req<void>('PUT', '/club/logo', file, file.type),
  deleteLogo: () => req<void>('DELETE', '/club/logo'),
  settings: () => req<Settings>('GET', '/settings'),
  patchSettings: (body: Partial<Settings> & Pick<Settings, 'usernameLoginUntil'>) => req<Settings>('PATCH', '/settings', body),
  status: () => req<Status>('GET', '/admin/status'),
  logoutAll: () => req<{ removed: number }>('DELETE', '/auth/sessions'),
  backups: () => req<Backup[]>('GET', '/backups'),
  createBackup: () => req<Backup>('POST', '/backups'),
  audit: (f: AuditFilter, cursor?: string) => req<{ items: AuditEntry[]; nextCursor: string | null }>('GET', `/audit?${auditQuery(f, cursor)}`),
  people: () => read(req<Person[]>('GET', '/people'), (d, k, r) => d.openPeople(k, r)),
  participants: async () => (await peopleFirst(), read(req<Participant[]>('GET', '/participants?archived=true'), (d, k, r) => d.openParticipants(k, r))),
  createParticipant: async (body: { firstName: string; lastName: string; groupIds: string[] } | { personId: string; groupIds: string[] }) => read(req<Participant>('POST', '/participants', 'personId' in body ? body : await seal(body, (d, k, b) => d.createPerson(k, b))), (d, k, r) => d.openParticipants(k, [r])[0]),
  patchParticipant: async (id: string, body: Partial<{ firstName: string; lastName: string; archived: boolean; jsNumber: string | null; groupIds: string[] }>) => read(req<Participant>('PATCH', `/participants/${id}`, await seal(body, (d, k, b) => d.sealPerson(k, id, b))), (d, k, r) => d.openParticipants(k, [r])[0]),
  setParticipantAbsences: (id: string, body: { from: string; to: string; kind: ParticipantAbsenceKind }) => req<{ days: number }>('PUT', `/participants/${id}/absences`, body),
  clearParticipantAbsences: (id: string, from: string, to: string) => req<void>('DELETE', `/participants/${id}/absences?from=${from}&to=${to}`),
  platformClubs: () => req<PlatformClub[]>('GET', '/platform/clubs'),
  createPlatformClub: (body: NewClub) => req<CreatedClub>('POST', '/platform/clubs', body),
  patchPlatformClub: (id: string, body: Partial<{ name: string; features: Feature[]; status: ClubStatus; statusReason: string | null }>) => req<PlatformClub>('PATCH', `/platform/clubs/${id}`, body),
  putPlatformLogo: (id: string, file: Blob) => req<void>('PUT', `/platform/clubs/${id}/logo`, file, file.type),
  deletePlatformLogo: (id: string) => req<void>('DELETE', `/platform/clubs/${id}/logo`),
  lookupAccount: (email: string) => req<{ exists: boolean; name: string | null; clubs: string[] }>('GET', `/platform/accounts?email=${encodeURIComponent(email)}`),
  platformUsers: () => req<PlatformUser[]>('GET', '/platform/users'),
  platformMembers: (id: string) => req<PlatformMember[]>('GET', `/platform/clubs/${id}/members`),
  addPlatformMember: (id: string, body: { email: string; firstName?: string; lastName?: string; role: MemberRole; send: boolean }) => req<{ member: PlatformMember; url?: string }>('POST', `/platform/clubs/${id}/members`, body),
  patchPlatformMember: (id: string, personId: string, body: Partial<{ role: MemberRole; loginLocked: boolean }>) => req<PlatformMember>('PATCH', `/platform/clubs/${id}/members/${personId}`, body),
  invitePlatformMember: (id: string, personId: string, send: boolean) => req<Invite>('POST', `/platform/clubs/${id}/members/${personId}/invite`, { send }),
  removePlatformMember: (id: string, personId: string) => req<void>('DELETE', `/platform/clubs/${id}/members/${personId}`),
  platformAdmins: () => req<PlatformAdmin[]>('GET', '/platform/admins'),
  addPlatformAdmin: (email: string) => req<PlatformAdmin>('POST', '/platform/admins', { email }),
  removePlatformAdmin: (accountId: string) => req<void>('DELETE', `/platform/admins/${accountId}`),
  appLinks: () => req<AppLinks>('GET', '/app-links'),
  platformSettings: () => req<PlatformSettings>('GET', '/platform/settings'),
  patchPlatformSettings: (body: Partial<PlatformSettings>) => req<PlatformSettings>('PATCH', '/platform/settings', body),
  revokeAllSessions: () => req<{ removed: number }>('POST', '/platform/sessions/revoke'),
  platformAudit: (f: PlatformAuditFilter, cursor?: string) => req<{ items: PlatformAuditEntry[]; nextCursor: string | null }>('GET', `/platform/audit?${auditQuery(f, cursor)}`),
  loginPage: () => req<LoginPage>('GET', '/public/login-page'),
  createPerson: async (body: { firstName: string; lastName: string; roles: Role[]; email?: string }) => read(req<Person>('POST', '/people', await seal(body, (d, k, b) => d.createPerson(k, b))), (d, k, r) => d.openPerson(k, r)),
  patchPerson: async (id: string, body: Partial<{ firstName: string; lastName: string; email: string; roles: Role[]; loginLocked: boolean; jsNumber: string | null; coachFunction: CoachFunction }>) => read(req<Person>('PATCH', `/people/${id}`, await seal(body, (d, k, b) => d.sealPerson(k, id, b))), (d, k, r) => d.openPerson(k, r)),
  deletePerson: (id: string) => req<void>('DELETE', `/people/${id}`),
  createInvite: (id: string, send?: boolean) => req<Invite>('POST', `/people/${id}/invite`, send === undefined ? undefined : { send }),
  mailStatus: () => req<MailStatus>('GET', '/system/mail'),
  sendTestMail: () => req<void>('POST', '/system/mail/test'),
  platformFeedback: (f: { clubId?: string; status?: string }) => req<PlatformFeedback[]>('GET', `/platform/feedback?${platformFeedbackQuery(f)}`),
  platformFeedbackScreenshot: (clubId: string, id: string) => req<Blob>('GET', `/platform/feedback/${id}/screenshot?clubId=${clubId}`),
  sendFeedback: (body: unknown) => req<Feedback>('POST', '/feedback', body, false, AbortSignal.timeout(60_000)),
  feedback: () => planNamed(req<Feedback[]>('GET', '/feedback'), (d, k, r) => d.openFeedback(k, r)),
  patchFeedback: (id: string, status: 'new' | 'done') => req<Feedback>('PATCH', `/feedback/${id}`, { status }),
  revokeInvite: (id: string) => req<void>('DELETE', `/people/${id}/invite`),
  elements: () => req<Element[]>('GET', '/packets/getu/elements'),
  elementsAll: () => req<Element[]>('GET', '/packets/getu/elements?withdrawn=true'),
  elementImports: () => req<ElementImport[]>('GET', '/packets/getu/element-imports'),
  /** `file` is the raw text of the chosen file, sent as is. */
  previewImport: (file: string) => req<ElementsPreview>('POST', '/packets/getu/elements/import/preview', file, true),
  applyImport: (file: string, token: string, allowMassWithdrawal: boolean) => req<ElementsImportSummary>('POST', `/packets/getu/elements/import?token=${encodeURIComponent(token)}${allowMassWithdrawal ? '&allowMassWithdrawal=true' : ''}`, file, true),
  saveElementAbbreviations: (rows: ElementAbbreviation[]) => req<ElementAbbreviation[]>('PUT', '/packets/getu/element-abbreviations', rows),
  elementAbbreviations: () => req<ElementAbbreviation[]>('GET', '/packets/getu/element-abbreviations'),
  element: async (id: number) => {
    await peopleFirst()
    const r = await read(req<ElementDetail>('GET', `/packets/getu/elements/${id}`), (d, k, r) => ({ ...r, hints: r.hints.map((h) => d.openHint(k, h)) }))
    if (!r.lists.some((l) => !l.name)) return r
    const all = await api.elementLists().catch(() => [])
    return { ...r, lists: r.lists.map((l) => ({ ...l, name: l.name || all.find((x) => x.id === l.id)?.name || UNREADABLE })).sort((a, b) => byName(a.name, b.name)) }
  },
  createHint: async (elementId: number, body: string) => read(req<ElementHint>('POST', `/packets/getu/elements/${elementId}/hints`, await seal({ body }, (d, k, b) => d.createHint(k, b))), (d, k, r) => d.openHint(k, r)),
  updateHint: async (id: string, body: string) => read(req<ElementHint>('PATCH', `/packets/getu/element-hints/${id}`, await seal({ body }, (d, k, b) => d.sealHint(k, id, b))), (d, k, r) => d.openHint(k, r)),
  deleteHint: (id: string) => req<void>('DELETE', `/packets/getu/element-hints/${id}`),
  elementLists: () => planNamed(req<ElementListSummary[]>('GET', '/packets/getu/element-lists'), each((d, k, l) => d.openElementList(k, l))),
  createElementList: async (name: string, kind: 'routine' | 'list' = 'list', apparatus: ResourceCode | null = null) => req<{ id: string }>('POST', '/packets/getu/element-lists', await seal({ kind, name, apparatus, category: null, items: [], people: [], groups: [] }, (d, k, b) => d.createElementList(k, b))),
  elementList: (id: string) => planNamed(req<ElementList>('GET', `/packets/getu/element-lists/${id}`), (d, k, r) => d.openElementList(k, r)),
  saveElementList: async (id: string, body: ElementListInput & { updatedAt: string }) => read(req<ElementList>('PUT', `/packets/getu/element-lists/${id}`, await seal(body, (d, k, b) => d.sealElementList(k, id, b))), (d, k, r) => d.openElementList(k, r)),
  deleteElementList: (id: string) => req<void>('DELETE', `/packets/getu/element-lists/${id}`),
  appendToList: (id: string, elementIds: number[]) => once(`items ${id} ${elementIds}`, elementIds.length, (ids) => req<{ id: string; name: string }>('POST', `/packets/getu/element-lists/${id}/items`, { elementIds, ids })),
  plan: (from: string, to: string) => planNamed(req<Day[]>('GET', `/plan?from=${from}&to=${to}`), (d, k, r) => d.openPlan(k, r)),
  patchSession: (id: string, body: Partial<Pick<Session, 'status' | 'startTime' | 'endTime'> & { facilityId: string }>) =>
    req<Session>('PATCH', `/sessions/${id}`, body),
  patchGroupSession: (id: string, body: Partial<Pick<GroupSession, 'resources' | 'status'>>) =>
    req<GroupSession>('PATCH', `/group-sessions/${id}`, body),
  addSlot: (groupSessionId: string) => once(`slot ${groupSessionId}`, 1, ([id]) => req<GroupSession>('POST', `/group-sessions/${groupSessionId}/slots`, { id })),
  deleteSlot: (id: string) => req<void>('DELETE', `/coach-slots/${id}`),
  board: (from: string, to: string) => planNamed(req<BoardEntry[]>('GET', `/coach-slots?state=open&from=${from}&to=${to}`), (d, k, r) => d.openBoard(k, r)),
  mySlots: (from: string, to: string) => planNamed(req<BoardEntry[]>('GET', `/coach-slots?state=mine&from=${from}&to=${to}`), (d, k, r) => d.openBoard(k, r)),
  claim: (id: string) => req<CoachSlot>('POST', `/coach-slots/${id}/claim`),
  release: (id: string) => req<CoachSlot>('POST', `/coach-slots/${id}/release`),
  assign: (id: string, personId: string | null) => req<CoachSlot>('PUT', `/coach-slots/${id}/assignee`, { personId }),
  absences: (from: string, to: string, includePresent = false) => req<Absence[]>('GET', `/me/absences?from=${from}&to=${to}${includePresent ? '&includePresent=true' : ''}`),
  setAbsence: (date: string, kind: Absence['kind']) =>
    req<Absence & { releasedSlots: number }>('PUT', `/me/absences/${date}`, { kind }),
  setAbsences: (from: string, to: string, kind: Absence['kind']) => req<{ days: number; releasedSlots: number }>('PUT', '/me/absences', { from, to, kind }),
  setSlotUntil: (id: string, until: string | null) => req<CoachSlot>('PUT', `/coach-slots/${id}/until`, { until }),
  headCoaches: () => planNamed(req<HeadCoach[]>('GET', '/head-coaches'), (d, k, r) => d.openHeadCoaches(k, r)),
  clearAbsence: (date: string) => req<void>('DELETE', `/me/absences/${date}`),
  attendance: (date: string) => planNamed(req<AttendanceDay>('GET', `/attendance?date=${date}&perSession=true`), (d, k, r) => d.openAttendance(k, r)),
  attendanceCalendar: (from: string, to: string) => req<{ days: CalendarDay[] }>('GET', `/attendance/calendar?from=${from}&to=${to}&perSession=true`),
  saveAttendance: async (date: string, body: AttendanceSave) => planNamed(req<AttendanceDay>('PUT', `/attendance/${date}?perSession=true`, await seal(body, async (d, k, b) => (d.dayKnown(date) || (await api.attendance(date)), d.sealAttendance(k, date, b)), true /* a new coach can record a training before an admin releases them */)), (d, k, r) => d.openAttendance(k, r)),
  season: () => req<Season>('GET', '/settings/season'),
  setSeason: (body: Season) => req<Season>('PUT', '/settings/season', body),
  payRates: () => read(req<PayRates>('GET', '/pay/rates'), (d, k, r) => d.openPayRates(k, r)),
  setPayRates: async (body: PayRates) => read(req<PayRates>('PUT', '/pay/rates', await seal(body, async (d, k, b) => (d.payKnown() || (await api.payRates()), d.sealPayRates(k, b)))), (d, k, r) => d.openPayRates(k, r)),
  payLeaders: (from: string, to: string) => read(req<PayLeaders>('GET', `/pay/leaders?from=${from}&to=${to}`), (d, k, r) => d.openPayLeaders(k, r)),
  myEinsaetze: (from: string, to: string) => planNamed(req<MyEinsaetze>('GET', `/me/einsaetze?from=${from}&to=${to}`), (d, k, r) => d.openEinsaetze(k, r)),
  jsCourses: async (archived: boolean) => {
    const [l, ids] = await Promise.all([courses(archived), coursePeopleIds(archived)])
    return l.map((c) => { const x = ids.find((i) => i.courseId === c.id); return { ...c, people: x?.personIds.length ?? 0, missingNumbers: x?.missingPersonIds.length ?? 0 } })
  },
  createJsCourse: async (body: JsCourseInput) => read(req<JsCourse>('POST', '/js/courses', await seal(body, (d, k, b) => d.createCourse(k, b))), (d, k, r) => d.openCourse(k, r)),
  patchJsCourse: async (id: string, body: Partial<JsCourseInput> & { archived?: boolean }) => read(req<JsCourse>('PATCH', `/js/courses/${id}`, await seal(body, (d, k, b) => d.sealCourse(k, id, b))), (d, k, r) => d.openCourse(k, r)),
  jsCoursePeople: async (id: string) => (await named(), coursePeople(id)),
  /** Sets the sealed numbers of people who have none, in one transaction; 409 `js_number_taken` when a number clashes. */
  setJsNumbers: async (rows: { personId: string; jsNumber: string }[]) =>
    req<{ set: number; skipped: number }>('POST', '/js/people/numbers', { rows: await seal<any>(rows, (d, k, r) => r.map((x: { personId: string; jsNumber: string }) => { const b: any = d.sealJsNumber(k, x.personId, { jsNumber: x.jsNumber }); if (!b.jsNumberCt) throw new Error('read_only'); return { personId: x.personId, jsNumber: x.jsNumber.normalize('NFKC').replace(/\D/g, ''), jsNumberCt: b.jsNumberCt, jsNumberBidx: b.jsNumberBidx } })) }),
  /** The preview of the server for the other counts and warnings; rows, gymnasts and people without a number come from the period feed read here, group names by id. */
  jsExportPreview: async (c: JsCourse, from: string, to: string) => {
    const [pv, f] = await Promise.all([req<ExportPreview>('GET', `/js/courses/${c.id}/export?from=${from}&to=${to}`), exportFiles(c, from, to)])
    const { lines, warnings } = f.awk
    const noNumber = warnings.length ? [{ kind: 'no_number' as const, dates: [], groupId: null, groupName: null, people: warnings.map((w) => ({ id: w.personId, name: w.name })) }] : []
    const others = pv.warnings.filter((w) => w.kind !== 'no_number').map((w) => ({ ...w, groupName: (w.groupId && f.groups.get(w.groupId)) || w.groupName }))
    return { ...pv, rows: lines.length, counts: { ...pv.counts, participants: f.participants }, warnings: [...noNumber, ...others] }
  },
  /** The NDS file (AWK) and the sheet of a course, built from the period feed and the opened names. */
  jsExportFile: async (c: JsCourse, format: 'nds' | 'sheet', from: string, to: string) => { if (format === 'nds' && !c.place) throw new ApiError(409, 'js_place_missing'); const f = await exportFiles(c, from, to, true); return format === 'nds' ? formatAwk(f.awk.lines) : formatSheet(f.sheet) },
  /** `rowId`: the course entry of the person as read (`CoursePerson.courseFunctionId`), absent when it has none. */
  setJsCourseFunction: async (id: string, personId: string, fn: CoachFunction | null, rowId?: string | null) => {
    // The person's own function is no entry, and the server refuses a sealed one for it.
    const own = fn && (await api.people()).find((p) => p.id === personId)?.coachFunction
    return fn && fn !== own ? req<void>('PUT', `/js/courses/${id}/functions/${personId}`, await seal<{ function: string }>({ function: fn }, (d, k, b) => d.sealCourseFunction(k, rowId ?? undefined, b.function))) : req<void>('DELETE', `/js/courses/${id}/functions/${personId}`)
  },
  setJsNumber: async (personId: string, jsNumber: string | null) => req<{ personId: string; jsNumber: string | null }>('PUT', `/js/people/${personId}/number`, await seal({ jsNumber }, (d, k, b) => d.sealJsNumber(k, personId, b))),
  jsMissingNumbers: async () => ({ personIds: [...new Set((await coursePeopleIds(false)).flatMap((c) => c.missingPersonIds))] }),
  tasks: (catchUp?: boolean) => planNamed(req<Tasks>('GET', `/me/tasks?perSession=true${catchUp ? '&catchUp=true' : ''}`), (d, k, r) => d.openTasks(k, r)),
  preferences: () => req<Preferences>('GET', '/me/preferences'),
  setPreferences: (body: Preferences) => req<Preferences>('PUT', '/me/preferences', body),
  groups: async () => (await peopleFirst(), read(req<Omit<Group, 'regularCoaches'>[]>('GET', '/groups'), (d, k, r) => d.openGroups(k, r))),
  trainings: async () => (await peopleFirst(), read(req<Training[]>('GET', '/trainings'), (d, k, r) => d.openTrainings(k, r))),
  createTraining: async (body: { name: string }) => read(req<Training>('POST', '/trainings', await seal(body, (d, k, b) => d.createTraining(k, b))), (d, k, r) => d.openTraining(k, r)),
  patchTraining: async (id: string, body: Partial<Pick<Training, 'name' | 'archived'>>) => read(req<Training>('PATCH', `/trainings/${id}`, await seal(body, (d, k, b) => d.sealTraining(k, id, b))), (d, k, r) => d.openTraining(k, r)),
  createTime: (id: string, body: { weekday: number; startTime: string; endTime: string; facilityId: string }) => req<TrainingTime>('POST', `/trainings/${id}/times`, body),
  patchTime: (id: string, body: Partial<{ weekday: number; startTime: string; endTime: string; facilityId: string }>) => req<TrainingTime>('PATCH', `/training-times/${id}`, body),
  deleteTime: (id: string) => req<void>('DELETE', `/training-times/${id}`),
  createGroup: async (id: string, body: { name: string; level: string; coachesNeeded: number; color?: string | null }) => read(req<Group>('POST', `/trainings/${id}/groups`, await seal(body, (d, k, b) => d.createGroup(k, b))), (d, k, r) => d.openGroup(k, r)),
  patchGroup: async (id: string, body: Partial<Pick<Group, 'name' | 'level' | 'coachesNeeded' | 'color' | 'archived'>>) => read(req<Group>('PATCH', `/groups/${id}`, await seal(body, (d, k, b) => d.sealGroup(k, id, b))), (d, k, r) => d.openGroup(k, r)),
  groupPlans: () => req<GroupPlan[]>('GET', '/packets/getu/groups'),
  setGroupPlan: (id: string, body: Pick<GroupPlan, 'rotation' | 'perSession'>) => req<GroupPlan>('PUT', `/packets/getu/groups/${id}`, body),
  setRegularCoaches: (id: string, list: RegularRule[]) => req<Group>('PUT', `/groups/${id}/regular-coaches`, list),
  facilities: () => read(req<Facility[]>('GET', '/facilities'), (d, k, r) => d.openFacilities(k, r)),
  createFacility: async (body: { name: string }) => read(req<Facility>('POST', '/facilities', await seal(body, (d, k, b) => d.createFacility(k, b))), (d, k, r) => d.openFacility(k, r)),
  patchFacility: async (id: string, body: Partial<Pick<Facility, 'name' | 'resources'>>) => read(req<Facility>('PATCH', `/facilities/${id}`, await seal(body, (d, k, b) => d.sealFacility(k, id, b))), (d, k, r) => d.openFacility(k, r)),
  calendar: () => read(req<CalendarEntry[]>('GET', '/calendar?from=2000-01-01&to=2100-12-31'), (d, k, r) => d.openCalendars(k, r)),
  /** With the hidden entries, for the administration only: coaches get 403 for `hidden=true`. */
  calendarAll: () => read(req<CalendarEntry[]>('GET', '/calendar?from=2000-01-01&to=2100-12-31&hidden=true'), (d, k, r) => d.openCalendars(k, r)),
  calendarFeeds: () => req<CalendarFeed[]>('GET', '/calendar/feeds'),
  createCalendarFeed: (body: CalendarFeedBody) => req<CalendarFeed>('POST', '/calendar/feeds', body),
  patchCalendarFeed: (id: string, body: CalendarFeedBody) => req<CalendarFeed>('PATCH', `/calendar/feeds/${id}`, body),
  deleteCalendarFeed: (id: string, entries: 'keep' | 'delete') => req<void>('DELETE', `/calendar/feeds/${id}?entries=${entries}`),
  syncCalendarFeed: (id: string) => req<CalendarFeed>('POST', `/calendar/feeds/${id}/sync`),
  createCalendar: async (body: CalendarBody & Pick<CalendarEntry, 'from' | 'to' | 'label'>) => read(req<CalendarEntry>('POST', '/calendar', await seal(body, (d, k, b) => d.createCalendar(k, b))), (d, k, r) => d.openCalendar(k, r)),
  patchCalendar: async (id: string, body: CalendarBody & Pick<CalendarEntry, 'trainingId' | 'facilityId'>) => read(req<CalendarEntry>('PATCH', `/calendar/${id}`, await seal(body, (d, k, b) => d.sealCalendar(k, id, b))), (d, k, r) => d.openCalendar(k, r)),
  deleteCalendar: (id: string) => req<void>('DELETE', `/calendar/${id}`),
  affected: () => planNamed(req<Affected[]>('GET', '/calendar/affected'), (d, k, r) => d.openAffected(k, r)),
  preview: (r: PlanRange) => planNamed(req<PlanPreview>('POST', '/plan/preview', r), (d, k, p) => d.openPreview(k, p)),
  contests: (from?: string, to?: string) => contestRead(req<ContestData[]>('GET', `/contests${range(from, to)}`), (d, k, l) => l.map((c) => d.openContest(k, c))),
  /** Every contest of all seasons, for the Best tags, the prefilled categories and the Entwicklung chart. */
  contestsAll: () => contestRead(req<ContestData[]>('GET', '/contests?all=true'), (d, k, l) => l.map((c) => d.openContest(k, c))),
  contestsOf: (personId: string) => contestRead(req<ContestData[]>('GET', `/contests?personId=${personId}`), (d, k, l) => l.map((c) => d.openContest(k, c))),
  contest: (id: string) => contestRead(req<ContestData>('GET', `/contests/${id}`), (d, k, c) => d.openContest(k, c)),
  createContest: async (body: { name: string; date: string; disciplines: ResourceCode[]; status?: ContestStatus }) => {
    const id = crypto.randomUUID()
    const { name, ...rest } = body
    return contestRead(req<ContestData>('POST', '/contests', { ...rest, id, nameCt: await sealedWith((d, k) => d.sealContestName(k, id, name)) }), (d, k, c) => d.openContest(k, c))
  },
  patchContest: async (id: string, body: Partial<{ name: string; date: string; disciplines: ResourceCode[]; status: ContestStatus }>) => {
    const { name, ...rest } = body
    return contestRead(req<ContestData>('PATCH', `/contests/${id}`, { ...rest, ...(name !== undefined && { nameCt: await sealedWith((d, k) => d.sealContestName(k, id, name)) }) }), (d, k, c) => d.openContest(k, c))
  },
  /** Only the entries the user added or changed, and the people removed; a changed one without `disciplines` keeps its own. */
  patchContestEntries: async (id: string, upsert: ContestEntryChange[], remove: string[], dropGrades = false) => {
    const sealed = await sealedWith((d, k) => upsert.map(({ category, ...e }) => ({ ...e, categoryCt: d.sealContestCategory(k, e.id, category) })))
    return contestRead(req<ContestData>('PATCH', `/contests/${id}/entries`, { upsert: sealed, remove, ...(dropGrades && { dropGrades }) }), (d, k, c) => d.openContest(k, c))
  },
  /**
   * One grade on its own; a stored grade keeps its id. `env` keeps its envelope, so a retry sends the same one and the server knows its own save again.
   * `expected` is the envelope the user saw, null for none: a newer grade is refused with `GradeConflict`.
   */
  putContestScore: async (id: string, personId: string, discipline: ResourceCode, env: GradeEnvelope, expected: string | null) => {
    env.valueCt ??= await sealedWith((d, k) => d.sealContestGrade(k, env.id, env.value))
    try {
      const r = await req<{ id: string; updatedAt: string }>('PUT', `/contests/${id}/entries/${personId}/scores/${discipline}`, { id: env.id, valueCt: env.valueCt, expectedValueCt: expected })
      return { id: r.id, discipline, value: env.value, valueCt: env.valueCt, updatedAt: r.updatedAt } as ContestScore
    } catch (e) {
      if (e instanceof ApiError && e.code === 'key_epoch_stale') env.valueCt = undefined
      throw await gradeConflict(e)
    }
  },
  clearContestScore: (id: string, personId: string, discipline: ResourceCode, expected?: string) =>
    req<void>('DELETE', `/contests/${id}/entries/${personId}/scores/${discipline}${expected ? `?expectedValueCt=${expected}` : ''}`).catch(async (e) => { throw await gradeConflict(e) }),
  generate: (r: PlanRange & { token: string; allowClashes: boolean }) => req<PlanSummary>('POST', '/plan/generate', r),
}
