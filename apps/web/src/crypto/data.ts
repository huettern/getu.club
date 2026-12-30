import type { AttendanceDay, AttendanceGroup, AttendanceSave } from '../api'
import { entryKey } from '../attendance'
import { byName, displayNames, isHidden, NOT_GRANTED, UNREADABLE } from '../names'
import { keyState, subscribe } from './store'
import { bidxOf, canonAssignees, canonIds, canonRates, fieldOf, openCt, ratesOf, sealCt, type FieldKeys } from './fields'

// Opens the sealed properties of answers and seals those of writes (ADR 0020 decision 6, spec §5). Loaded lazily by api.ts once this tab holds the club keys.
export { UNREADABLE }
/** Property to its column and the property that holds its envelope. */
type Cols = Record<string, [column: string, ct: string]>
type O = Record<string, any>
const text = (k: FieldKeys, table: string, column: string, id: string, ct: string) => {
  if (k.granted && !k.granted.includes(fieldOf(table, column).scope)) return NOT_GRANTED
  try {
    return openCt(k, table, column, id, ct)
  } catch {
    return UNREADABLE // a ciphertext that does not open is an error, never the plaintext next to it
  }
}
/** The opened value in place of the plaintext, wherever the answer carries an envelope. */
const fill = <T extends object>(k: FieldKeys, table: string, id: string, o: T, m: Cols): T => {
  const r: O = { ...o }
  for (const [p, [c, ct]] of Object.entries(m)) if (r[ct] != null) r[p] = text(k, table, c, id, r[ct])
  return r as T
}
/** Adds `<prop>Ct` for each sealed property the body carries; the plaintext stays until the contract (spec §5). */
const put = <B extends object>(k: FieldKeys, table: string, id: string, body: B, m: Cols): B => {
  const r: O = { ...body }
  for (const [p, [c, ct]] of Object.entries(m)) {
    if (typeof r[p] !== 'string' || !r[p].trim()) continue
    if (isHidden(r[p])) throw new Error('unreadable') // never saved back over the stored value
    const s = sealCt(k, table, c, id, r[p].trim())
    if (s) r[ct] = s
  }
  return r as B
}
const newId = () => crypto.randomUUID()

const NAME: Cols = { name: ['name', 'nameCt'] }
const PERSON: Cols = { firstName: ['first_name', 'firstNameCt'], lastName: ['last_name', 'lastNameCt'], jsNumber: ['js_number', 'jsNumberCt'] }
const GROUP: Cols = { name: ['name', 'nameCt'], level: ['level', 'levelCt'] }
const COURSE: Cols = { name: ['name', 'nameCt'], ndsNumber: ['nds_number', 'ndsNumberCt'], place: ['place', 'placeCt'] }
const FN: Cols = { coachFunction: ['coach_function', 'coachFunctionCt'] }

// ---- what the web remembers of the last answers, so a write can seal what it needs without the page passing it ----
let functions = new Map<string, string>() // person id to coach function, from the last people list
let names = new Map<string, string>() // person id to display name, from the last whole people list
const groupNames = new Map<string, string>() // group id to name, from the groups opened so far
const trainingNames = new Map<string, string>()
const calendarLabels = new Map<string, string>()
const facilityNames = new Map<string, string>()
const jsNumbers = new Map<string, string | null>() // person id to J+S number, from the last people lists
const calendarFrom = new Map<string, string>() // entry id to first day, to order a day's entries
let peopleRead = false
let groupsRead = false
let trainingsRead = false
let club = ''
let calendarRead = false
let facilitiesRead = false
let payId: string | null = null
let day: AttendanceDay | null = null

// ---- reads ----
/** Another club: nothing read so far names its ids. */
export const forClub = (id: string) => {
  if (id === club) return
  club = id
  ;[names, functions, jsNumbers, groupNames, trainingNames, calendarLabels, calendarFrom, facilityNames].forEach((m) => m.clear())
  peopleRead = groupsRead = trainingsRead = calendarRead = facilitiesRead = false
  payId = day = null
}
// Locking, logging out and switching the club drop the names with the keys.
subscribe(() => forClub(keyState().fields?.clubId ?? ''))
const nameless = (p: O) => p.lastName || p.email || 'Ohne Namen'
const sortNames = <T extends O>(l: T[]): T[] => l.sort((a, b) => byName(a.name ?? '', b.name ?? '') || String(a.id).localeCompare(String(b.id)))
/** The whole club's people: the display names are computed here (a person with an unreadable part shows as unreadable and sets nobody apart) and the list is ordered by them. */
export const openPeople = <T extends O>(k: FieldKeys, l: T[]): T[] => {
  let r = l.map((p) => fill(k, 'person', p.id, p, { ...PERSON, ...FN }))
  const ok = (p: O) => !isHidden(p.firstName) && !isHidden(p.lastName)
  const why = (p: O) => (p.firstName === NOT_GRANTED || p.lastName === NOT_GRANTED ? NOT_GRANTED : UNREADABLE)
  const d = displayNames(r.filter(ok) as any)
  r = r.map((p) => ({ ...p, name: ok(p) ? d.get(p.id) || nameless(p) : why(p) })).sort((a, b) => byName(a.name, b.name) || a.id.localeCompare(b.id))
  names = new Map(r.map((p) => [p.id, p.name]))
  functions = new Map(r.filter((p) => p.coachFunction).map((p) => [p.id, p.coachFunction]))
  r.forEach((p: O) => p.jsNumber !== undefined && jsNumbers.set(p.id, p.jsNumber))
  peopleRead = true
  return r
}
/** One person of a write's answer: the display name stays the one of the last people list. */
export const openPerson = <T extends O>(k: FieldKeys, p: T): T => {
  const r = fill(k, 'person', p.id, p, { ...PERSON, ...FN })
  return { ...r, name: names.get(p.id) ?? (isHidden(r.firstName) ? r.firstName : isHidden(r.lastName) ? r.lastName : r.firstName || nameless(r)) }
}
export const openParticipants = <T extends O>(k: FieldKeys, l: T[]): T[] => sortNames(l.map((p): O => ({ ...fill(k, 'person', p.id, p, PERSON), name: nm(names, p.id, p.name) }))) as T[]
export const openGroup = <T extends O>(k: FieldKeys, g: T): T => {
  const r: O = fill(k, 'training_group', g.id, g, GROUP)
  groupNames.set(g.id, r.name)
  if (g.regularCoaches) r.regularCoaches = g.regularCoaches.map((c: O) => ({ ...c, person: pr(c.person) })).sort((a: O, b: O) => byName(a.person.name, b.person.name))
  return r as T
}
export const openGroups = <T extends O>(k: FieldKeys, l: T[]): T[] => ((groupsRead = true), l.map((g) => openGroup(k, g)))
/** The group name from the last opened groups, for names embedded in other answers. */
export const groupName = (id: string, fallback = UNREADABLE) => groupNames.get(id) ?? fallback
export const openTraining = <T extends O>(k: FieldKeys, t: T): T => {
  const r = { ...fill(k, 'training', t.id, t, NAME), ...(t.groups && { groups: t.groups.map((g: O) => openGroup(k, g)) }) }
  trainingNames.set(t.id, r.name)
  if (t.times) (r as O).times = t.times.map((x: O) => ({ ...x, facility: fr(x.facility) }))
  return r
}
export const openTrainings = <T extends O>(k: FieldKeys, l: T[]): T[] => ((trainingsRead = true), l.map((t) => openTraining(k, t)))
export const openFacility = <T extends O>(k: FieldKeys, f: T): T => {
  const r = fill(k, 'facility', f.id, f, NAME)
  facilityNames.set(f.id, r.name)
  return r
}
export const openFacilities = <T extends O>(k: FieldKeys, l: T[]): T[] => ((facilitiesRead = true), sortNames(l.map((f): O => openFacility(k, f))) as T[])
export const facilitiesKnown = () => facilitiesRead
export const openCalendar = <T extends O>(k: FieldKeys, c: T): T => {
  const r = fill(k, 'calendar_entry', c.id, c, { label: ['label', 'labelCt'] })
  calendarLabels.set(c.id, r.label)
  calendarFrom.set(c.id, c.from)
  return r
}
/** Whether the lists the names below resolve from have been read; the plan and the preview read them first when not. */
// shortcut: read once per club and tab, so a name added elsewhere shows as unreadable until its list is read again; reread on an unknown id if that bites.
export const namesKnown = () => peopleRead && groupsRead && trainingsRead
/** The name of `id` from the owning list; else the plaintext the server still sends, and unreadable once that is empty. */
const nm = (m: Map<string, string>, id: string | null | undefined, fb: string) => (id && m.get(id)) || fb || (id ? UNREADABLE : fb)
const clashNames = (c: O[]) => c.map((x) => ({ ...x, facility: fr(x.facility), groups: x.groups.map((g: O) => ({ ...g, training: nm(trainingNames, g.trainingId, g.training), group: nm(groupNames, g.groupId, g.group) })) }))
const coachNames = (l: O[]) => l.map((c) => ({ ...c, name: c.personId === null ? null : nm(names, c.personId, c.name) }))
/** The plan preview with training, group, coach and calendar names from the owning lists (calendar read first). */
export const openPreview = <T extends O>(_k: FieldKeys, p: T): T => ({
  ...p,
  items: p.items.map((i: O) => ({ ...i, training: nm(trainingNames, i.trainingId, i.training), groups: i.groups.map((g: O) => ({ ...g, group: nm(groupNames, g.groupId, g.group), coaches: coachNames(g.coaches), before: g.before && { ...g.before, coaches: coachNames(g.before.coaches) } })) })),
  skipped: p.skipped.map((s: O) => ({ ...s, training: s.trainingId === null ? null : nm(trainingNames, s.trainingId, s.training), label: nm(calendarLabels, s.calendarEntryId, s.label), ...(s.groups && { groups: s.groups.map(gr) }) })),
  clashes: clashNames(p.clashes),
}) as T
const pr = (o: O | null | undefined) => o && { ...o, name: nm(names, o.id, o.name) }
const gr = (o: O | null | undefined) => o && { ...o, name: nm(groupNames, o.id, o.name) }
const fr = (o: O) => ({ ...o, name: nm(facilityNames, o.id, o.name) })
const tr = (o: O) => ({ ...o, name: nm(trainingNames, o.id, o.name) })
const groupSession = (g: O) => ({ ...g, group: gr(g.group), slots: g.slots.map((x: O) => ({ ...x, person: pr(x.person) })) })
const session = (s: O) => ({ ...s, training: tr(s.training), facility: fr(s.facility) })
/** The days of the plan with the names of trainings, groups, coaches and absent people from the owning lists. */
export const openPlan = <T extends O>(_k: FieldKeys, days: T[]): T[] => days.map((d) => ({
  ...d,
  absences: d.absences.map((a: O) => ({ ...a, person: pr(a.person)! })).sort((a: O, b: O) => byName(a.person.name, b.person.name)),
  ...(d.participantAbsences && { participantAbsences: d.participantAbsences.map((a: O) => ({ ...a, person: pr(a.person)! })).sort((a: O, b: O) => byName(a.person.name, b.person.name)) }),
  calendar: d.calendar.map((c: O) => ({ ...c, label: nm(calendarLabels, c.id, c.label), ...(c.groups && { groups: c.groups.map(gr) }) }))
    .sort((a: O, b: O) => (calendarFrom.get(a.id) ?? '').localeCompare(calendarFrom.get(b.id) ?? '') || byName(a.label, b.label)),
  clashes: clashNames(d.clashes),
  sessions: d.sessions.map((s: O) => ({ ...session(s), groups: s.groups.map(groupSession) })),
}))
/** The open or own coach slots with the names of person, training, group and the conflicting group. */
export const openBoard = <T extends O>(_k: FieldKeys, l: T[]): T[] =>
  l.map((e) => ({ ...e, slot: { ...e.slot, person: pr(e.slot.person) }, session: session(e.session), groupSession: groupSession(e.groupSession), myConflict: e.myConflict && { ...e.myConflict, group: gr(e.myConflict.group) } }))
export const openTasks = <T extends O>(_k: FieldKeys, t: T): T => ({ ...t, attendance: t.attendance.map((a: O) => ({ ...a, group: gr(a.group), training: tr(a.training) })) })
/** Function and counts come from the sealed Leitung rows; the server's stay while any of them is missing or does not open. */
export const openEinsaetze = <T extends O>(k: FieldKeys, r: T): T => {
  let all = true
  const rows: O[] = r.rows.map((x: O) => {
    const o = { ...x, groups: x.groups.map(gr) }
    const fns: (string | null)[] = (x.leaderFunctions ?? []).map((l: O) => (l.functionCt != null ? text(k, 'attendance_leader', 'function', l.rowId, l.functionCt) : null))
    if (!fns.length || fns.some((f) => f === null || isHidden(f))) return ((all = false), o)
    return { ...o, function: fns.includes('leiter') ? 'leiter' : 'hilfsleiter' }
  })
  const n = (fn: string) => rows.filter((x) => x.function === fn).length
  return { ...r, rows, ...(all && { counts: { ...r.counts, leiter: n('leiter'), hilfsleiter: n('hilfsleiter') } }) }
}
export const openHeadCoaches = <T extends O>(_k: FieldKeys, l: T[]): T[] => sortNames(l.map((p) => pr(p)!)) as unknown as T[]
/** The present lists of the period feed; `presentIds` holds only where there is no sealed list. One that does not open fails, an export without it would be wrong. */
export const openPeriod = <T extends O>(k: FieldKeys, p: T): T => ({
  ...p,
  entries: p.entries.map((e: O) => {
    if (e.presentCt == null || !e.rowId) return e
    const t = text(k, 'attendance_group', 'present', e.rowId, e.presentCt)
    if (isHidden(t)) throw new Error('unreadable')
    return { ...e, presentIds: JSON.parse(t) }
  }),
})
export const openFeedback = <T extends O>(_k: FieldKeys, l: T[]): T[] => l.map((f) => ({ ...f, person: pr(f.person) }))
export const openAffected = <T extends O>(_k: FieldKeys, l: T[]): T[] => l.map((a) => ({ ...a, training: tr(a.training), entry: { ...a.entry, label: nm(calendarLabels, a.entry.id, a.entry.label) }, ...(a.groups && { groups: a.groups.map(gr) }) }))
export const openCalendars = <T extends O>(k: FieldKeys, l: T[]): T[] => ((calendarRead = true), l.map((c) => openCalendar(k, c)).sort((a: O, b: O) => String(a.from).localeCompare(String(b.from)) || byName(a.label, b.label)))
export const calendarKnown = () => calendarRead
export const peopleKnown = () => peopleRead
export const openCourse = <T extends O>(k: FieldKeys, c: T): T => fill(k, 'js_course', c.id, c, COURSE)
export const openCourses = <T extends O>(k: FieldKeys, l: T[]): T[] => l.map((c) => openCourse(k, c)).sort((a: O, b: O) => String(b.from).localeCompare(String(a.from)) || byName(a.name, b.name))
export const openCoursePerson = <T extends O>(k: FieldKeys, p: T): T => {
  const r: O = fill(k, 'person', p.personId, p, { jsNumber: ['js_number', 'jsNumberCt'] })
  if (p.courseFunctionCt != null && p.courseFunctionId) r.courseFunction = text(k, 'js_course_function', 'function', p.courseFunctionId, p.courseFunctionCt)
  if (jsNumbers.has(p.personId)) r.jsNumber = jsNumbers.get(p.personId)
  const fn = r.courseFunction ?? functions.get(p.personId)
  if (r.inCourseAs !== 'participant' && fn && !isHidden(fn)) r.inCourseAs = fn
  return r as T
}
/** The people of a J+S course with their names and group names from the owning lists, in order by name (the people list and the groups must have been read, else they show as unreadable). */
export const openCoursePeople = <T extends O>(k: FieldKeys, l: T[]): T[] =>
  l.map((p): O => {
    const o: O = openCoursePerson(k, p)
    return { ...o, name: names.get(o.personId) ?? UNREADABLE, groups: o.groups.map((g: O) => ({ ...g, name: groupNames.get(g.id) ?? UNREADABLE })).sort((a: O, b: O) => byName(a.name, b.name)) }
  }).sort((a, b) => byName(a.name, b.name) || a.personId.localeCompare(b.personId)) as unknown as T[]
export const openHint = <T extends O>(k: FieldKeys, h: T): T => ({ ...fill(k, 'packet_getu_element_hint', h.id, h, { body: ['body', 'bodyCt'] }), author: pr(h.author) })
/** The assignee ids of the opened envelope narrow `people` and `groups`; one that does not open shows as a single unreadable person, which a save refuses. */
const NIL = '00000000-0000-0000-0000-000000000000'
function assignees(k: FieldKeys, l: O, r: O) {
  if (l.assigneesCt == null) return
  const t = text(k, 'packet_getu_element_list', 'assignees', l.id, l.assigneesCt)
  if (isHidden(t)) return Object.assign(r, { people: [{ id: NIL, name: t }], groups: [] })
  const a = JSON.parse(t)
  // An id the loaded list lacks is gone (a deleted person or group).
  const of = (ids: string[], served: O[], m: Map<string, string>, read: boolean) => ids.flatMap((id) => {
    const name = m.get(id) || served.find((x) => x.id === id)?.name
    return name ? [{ id, name }] : read ? [] : [{ id, name: UNREADABLE }]
  })
  Object.assign(r, { people: of(a.people, l.people, names, peopleRead), groups: of(a.groups, l.groups, groupNames, groupsRead) })
}
export const openElementList = <T extends O>(k: FieldKeys, l: T): T => {
  const r: O = fill(k, 'packet_getu_element_list', l.id, l, NAME)
  assignees(k, l, r)
  if (r.people) r.people = sortNames(r.people.map(pr))
  if (r.groups) r.groups = sortNames(r.groups.map(gr))
  if (r.updatedBy) r.updatedBy = pr(r.updatedBy)
  if (l.items) r.items = l.items.map((i: O) => (i.noteCt != null && i.id ? { ...i, note: text(k, 'packet_getu_element_list_item', 'note', i.id, i.noteCt) } : i))
  return r as T
}
export const openPayRates = <T extends O>(k: FieldKeys, r: T): T => {
  payId = r.id ?? null
  if (r.valueCt == null || !r.id) return r
  const v = text(k, 'setting', 'value', r.id, r.valueCt)
  try {
    return { ...r, ...ratesOf(v) }
  } catch {
    return { ...r, fahrt: NaN, hilfsleiter: NaN, leiter: NaN, unreadable: true } // never the plaintext beside it; saving is refused
  }
}
/** Prefers the sealed function over the plaintext copy of a leader row, as openAttendance does. */
export const openPayLeaders = <T extends O>(k: FieldKeys, r: T): T => ({ ...r, leaders: r.leaders.map((l: O) => (l.functionCt != null && l.rowId ? { ...l, function: text(k, 'attendance_leader', 'function', l.rowId, l.functionCt) } : l)) })
export function openAttendance<T extends AttendanceDay>(k: FieldKeys, d: T): T {
  const groups = d.groups.map((g: AttendanceGroup & O) => {
    const r: O = { ...g, leaders: g.leaders.map((l: O) => (l.functionCt != null && l.rowId ? { ...l, function: text(k, 'attendance_leader', 'function', l.rowId, l.functionCt) } : l)) }
    r.group = { ...gr(g.group), training: tr(g.group.training) }
    r.leaders = r.leaders.map(pr)
    r.members = g.members.map((m: O) => pr(m))
    r.recordedBy = pr(g.recordedBy)
    if (g.courseFunctions) r.courseFunctions = g.courseFunctions.map((c: O) => (c.functionCt != null ? { ...c, function: text(k, 'js_course_function', 'function', c.rowId, c.functionCt) } : c))
    if (g.presentCt != null && g.rowId) {
      const t = text(k, 'attendance_group', 'present', g.rowId, g.presentCt)
      if (isHidden(t)) Object.assign(r, { readOnly: true, unreadable: t === UNREADABLE }) // the card is shown but never saved: a save would null the stored list
      else {
        const ids = new Set<string>(JSON.parse(t))
        r.members = r.members.map((m: O) => ({ ...m, present: ids.has(m.id) }))
        // People present from elsewhere are not `members` after the contract release.
        const have = new Set(r.members.map((m: O) => m.id))
        for (const id of ids) if (!have.has(id) && (names.has(id) || !peopleRead)) r.members.push({ id, name: names.get(id) ?? UNREADABLE, present: true, moved: true })
      }
    }
    return r as AttendanceGroup
  })
  const log = d.log?.map((e) => ({ ...e, by: pr(e.by) as AttendanceDay['drivers'][number], group: gr(e.group) ?? null }))
  day = { ...d, drivers: d.drivers?.map((x) => pr(x) as AttendanceDay['drivers'][number]), groups, log }
  return day as T
}

// ---- writes ----
export const sealTraining = <B extends O>(k: FieldKeys, id: string, b: B): B => put(k, 'training', id, b, NAME)
export const createTraining = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...put(k, 'training', id, b, NAME), id } }
export const sealFacility = <B extends O>(k: FieldKeys, id: string, b: B): B => put(k, 'facility', id, b, NAME)
export const createFacility = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...put(k, 'facility', id, b, NAME), id } }
export const sealCalendar = <B extends O>(k: FieldKeys, id: string, b: B): B => put(k, 'calendar_entry', id, b, { label: ['label', 'labelCt'] })
export const createCalendar = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...sealCalendar(k, id, b), id } }
export const sealGroup = <B extends O>(k: FieldKeys, id: string, b: B): B => put(k, 'training_group', id, b, GROUP)
export const createGroup = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...sealGroup(k, id, b), id } }
export const sealCourse = <B extends O>(k: FieldKeys, id: string, b: B): B => put(k, 'js_course', id, b, COURSE)
export const createCourse = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...sealCourse(k, id, b), id } }

/** A J+S number is sealed with its blind index; `null` clears both, and a value without a digit stays plaintext only (the server refuses it as a number anyway). */
function sealNumber<B extends O>(k: FieldKeys, id: string, b: B, p = 'jsNumber'): B {
  const r: O = put(k, 'person', id, b, { [p]: ['js_number', p + 'Ct'] })
  if (r[p + 'Ct']) {
    try {
      r[p + 'Bidx'] = bidxOf(k, r[p].trim())!
    } catch {
      delete r[p + 'Ct'] // no digit: no index, so no ciphertext either
    }
    if (r[p + 'Ct'] && !k.bk && k.required?.includes(131)) throw new Error('no_key')
    if (!r[p + 'Bidx']) delete r[p + 'Ct']
  }
  return r as B
}
export const sealPerson = <B extends O>(k: FieldKeys, id: string, b: B): B => sealNumber(k, id, put(k, 'person', id, b, { ...Object.fromEntries(Object.entries(PERSON).filter(([p]) => p !== 'jsNumber')), ...FN }), 'jsNumber')
export const createPerson = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...sealPerson(k, id, b), id } }
export const sealJsNumber = sealNumber
export const sealHint = <B extends O>(k: FieldKeys, id: string, b: B): B => put(k, 'packet_getu_element_hint', id, b, { body: ['body', 'bodyCt'] })
export const createHint = <B extends O>(k: FieldKeys, b: B): B => { const id = newId(); return { ...sealHint(k, id, b), id } }

/** A list's name, assignees and items' notes; an item keeps the id it was read with, a new one gets its own. */
export function sealElementList<B extends O>(k: FieldKeys, id: string, b: B, create = false): B {
  const r: O = put(k, 'packet_getu_element_list', id, b, NAME)
  if (create) r.id = id
  if ([...(b.people ?? []), ...(b.groups ?? [])].includes(NIL)) throw new Error('unreadable')
  if (b.people && b.groups) {
    const a = sealCt(k, 'packet_getu_element_list', 'assignees', id, canonAssignees(b.groups, b.people))
    if (a) r.assigneesCt = a
  }
  if (b.items) r.items = b.items.map((i: O) => {
    const iid = i.id ?? newId()
    return i.note ? { ...put(k, 'packet_getu_element_list_item', iid, i, { note: ['note', 'noteCt'] }), id: iid } : i
  })
  return r as B
}
export const createElementList = <B extends O>(k: FieldKeys, b: B): B => sealElementList(k, newId(), b, true)

/** The server takes a sealed rate only under the id of the stored row, which a read with keys remembers. */
export const payKnown = () => payId !== null
export function sealPayRates<B extends O>(k: FieldKeys, b: B): B {
  if (Object.values(b).some((x) => typeof x === 'number' && !Number.isFinite(x))) throw new Error('unreadable')
  const id = payId ?? newId()
  const ct = sealCt(k, 'setting', 'value', id, canonRates(b as any))
  return ct ? { ...b, id, valueCt: ct } : b
}
/** The function of a leader's course entry (`rowId`: the entry as read, else a new one). */
export function sealCourseFunction(k: FieldKeys, rowId: string | undefined, fn: string) {
  const id = rowId ?? newId()
  const ct = sealCt(k, 'js_course_function', 'function', id, fn)
  return ct ? { function: fn, id, functionCt: ct } : { function: fn }
}

/** The move rule of ADR 0015 decision 1, as on Android: sessions overlap in time (touching ones do not), the day's rows (no times) overlap every session but not each other. */
const overlaps = (a: AttendanceGroup, b: AttendanceGroup) =>
  !a.startTime || !b.startTime ? !a.startTime !== !b.startTime : !!a.endTime && !!b.endTime && a.startTime < b.endTime && b.startTime < a.endTime

/** A save is sealed from the day as read with keys; a tab unlocked by that save has not read it yet. */
export const dayKnown = (date: string) => day?.date === date
/**
 * Seals the lists of one save: the lists of the cards in `body` after their change, and every other card the move rule empties a person from (it is sent with no `added` or `removed`).
 * Built from the day as read last (`openAttendance`); without it, or when nothing can be sealed, the body goes as it is and the server nulls the ciphertext.
 * A card that ends up with nobody present, neither `empty` nor `skipped`, is not recorded: it gets no list (the server refuses one), only `presentCount: 0`.
 */
export function sealAttendance(k: FieldKeys, date: string, body: AttendanceSave): AttendanceSave {
  if (day?.date !== date) return body
  const cards = day.groups.filter((g) => !g.readOnly)
  const sets = new Map(cards.map((g) => [entryKey(g), new Set(g.members.filter((m) => m.present).map((m) => m.id))]))
  const touched = new Set<string>()
  const keyOf = (x: { groupId: string; sessionId?: string }) => (x.sessionId ? `${x.groupId}:${x.sessionId}` : x.groupId)
  // A card whose list does not open is never written, nor may a move empty it: the server would null the list we cannot read.
  const lost = day.groups.filter((g) => (g as O).unreadable)
  for (const d of body.groups) {
    const me = day.groups.find((g) => entryKey(g) === keyOf(d))
    if (lost.some((g) => g === me || (d.added.length && me && overlaps(g, me)))) throw new Error('unreadable')
  }
  for (const d of body.groups) {
    const s = sets.get(keyOf(d))
    if (!s) continue
    d.removed.forEach((p) => s.delete(p))
    d.added.forEach((p) => s.add(p))
    if (d.added.length || d.removed.length || d.empty || d.skipped) touched.add(keyOf(d))
    const me = cards.find((c) => entryKey(c) === keyOf(d))!
    for (const o of cards) if (o !== me && overlaps(me, o)) for (const p of d.added) if (sets.get(entryKey(o))!.delete(p)) touched.add(entryKey(o))
  }
  const item = (g: AttendanceGroup & O, d?: AttendanceSave['groups'][number]) => {
    const key = entryKey(g)
    const ids = [...sets.get(key)!]
    const rec = ids.length > 0 || d?.empty || d?.skipped
    const rowId = g.rowId ?? newId()
    if (touched.has(key) && !rec) return { rowId, presentCount: 0, recordedAt: g.recordedAt }
    const ct = touched.has(key) ? sealCt(k, 'attendance_group', 'present', rowId, canonIds(ids)) : undefined
    return ct ? { rowId, presentCt: ct, presentCount: ids.length, recordedAt: g.recordedAt } : {}
  }
  const leaderFns = (g: AttendanceGroup & O, ids: string[]) => ids.flatMap((personId) => {
    const l: O | undefined = g.leaders.find((x) => x.id === personId)
    // A saved row keeps its function; a new one takes the person's course function, else their own, and the served one of a prefilled leader last.
    const fn = l?.rowId ? l.function : (g.courseFunctions?.find((c: O) => c.personId === personId)?.function ?? functions.get(personId) ?? l?.function)
    if (isHidden(fn)) throw new Error('unreadable')
    if (!fn) return []
    const rowId = l?.rowId ?? newId()
    const functionCt = sealCt(k, 'attendance_leader', 'function', rowId, fn)
    return functionCt ? [{ personId, rowId, functionCt }] : []
  })
  const groups: AttendanceSave['groups'] = body.groups.map((d) => {
    const g = cards.find((c) => entryKey(c) === keyOf(d)) as (AttendanceGroup & O) | undefined
    if (!g) return d
    const lf = d.leaders ? leaderFns(g, d.leaders) : []
    return { ...d, ...item(g, d), ...(lf.length && { leaderFunctions: lf }) }
  })
  const sent = new Set(body.groups.map(keyOf))
  for (const g of cards) if (touched.has(entryKey(g)) && !sent.has(entryKey(g))) {
    const it = item(g as AttendanceGroup & O)
    if ('presentCount' in it) groups.push({ groupId: g.group.id, ...(g.sessionId && { sessionId: g.sessionId }), added: [], removed: [], ...it } as AttendanceSave['groups'][number])
  }
  return { ...body, groups }
}

// ---- contests (ADR 0019): sealed only, so a field that does not seal is an error and never a plaintext fallback ----
/** The contest with name, categories and grades opened; a grade that does not open is left out and counted in `unreadable`. */
export const openContest = <T extends O>(k: FieldKeys, c: T): T & O => {
  let unreadable = 0
  const entries = c.entries.map((e: O) => ({
    ...e,
    category: text(k, 'contest_entry', 'category', e.id, e.categoryCt),
    scores: e.scores.flatMap((s: O) => {
      const t = text(k, 'contest_score', 'value', s.id, s.valueCt)
      if (isHidden(t)) {
        if (t === UNREADABLE) unreadable++
        return []
      }
      return [{ ...s, value: Number(t) }]
    }),
  }))
  return { ...c, name: text(k, 'contest', 'name', c.id, c.nameCt), entries, unreadable }
}
/** One grade as the server holds it, opened; undefined when it does not open. */
export const openScore = <T extends O>(k: FieldKeys, s: T): (T & { value: number }) | undefined => {
  const t = text(k, 'contest_score', 'value', s.id, s.valueCt)
  return isHidden(t) ? undefined : { ...s, value: Number(t) }
}
const must = (s: string | undefined) => {
  if (s === undefined) throw new Error('no_key')
  return s
}
export const sealContestName = (k: FieldKeys, id: string, name: string) => must(sealCt(k, 'contest', 'name', id, name.trim()))
export const sealContestCategory = (k: FieldKeys, id: string, category: string) => must(sealCt(k, 'contest_entry', 'category', id, category))
export const sealContestGrade = (k: FieldKeys, id: string, value: number) => must(sealCt(k, 'contest_score', 'value', id, String(value)))
