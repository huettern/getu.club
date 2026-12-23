import type { AttendanceDay, AttendanceGroup, AttendanceSave } from '../api'
import { entryKey } from '../attendance'
import { byName, displayNames, UNREADABLE } from '../names'
import { bidxOf, canonAssignees, canonIds, canonRates, openCt, ratesOf, sealCt, type FieldKeys } from './fields'

// Opens the sealed properties of answers and seals those of writes (ADR 0020 decision 6, spec §5). Loaded lazily by api.ts once this tab holds the club keys.
export { UNREADABLE }
/** Property to its column and the property that holds its envelope. */
type Cols = Record<string, [column: string, ct: string]>
type O = Record<string, any>
const text = (k: FieldKeys, table: string, column: string, id: string, ct: string) => {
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
    if (r[p] === UNREADABLE) throw new Error('unreadable') // never saved back over the stored value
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
let payId: string | null = null
let day: AttendanceDay | null = null

// ---- reads ----
/** The whole club's people: the display names are computed here (a person with an unreadable part shows as unreadable and sets nobody apart) and the list is ordered by them. */
export const openPeople = <T extends O>(k: FieldKeys, l: T[]): T[] => {
  let r = l.map((p) => fill(k, 'person', p.id, p, { ...PERSON, ...FN }))
  const ok = (p: O) => p.firstName !== UNREADABLE && p.lastName !== UNREADABLE
  const d = displayNames(r.filter(ok) as any)
  r = r.map((p) => ({ ...p, name: ok(p) ? d.get(p.id)! : UNREADABLE })).sort((a, b) => byName(a.name, b.name) || a.id.localeCompare(b.id))
  names = new Map(r.map((p) => [p.id, p.name]))
  functions = new Map(r.filter((p) => p.coachFunction).map((p) => [p.id, p.coachFunction]))
  return r
}
/** One person of a write's answer: the display name stays the one of the last people list. */
export const openPerson = <T extends O>(k: FieldKeys, p: T): T => {
  const r = fill(k, 'person', p.id, p, { ...PERSON, ...FN })
  return { ...r, name: names.get(p.id) ?? (r.firstName === UNREADABLE || r.lastName === UNREADABLE ? UNREADABLE : r.firstName) }
}
export const openParticipants = <T extends O>(k: FieldKeys, l: T[]): T[] => l.map((p) => fill(k, 'person', p.id, p, PERSON))
export const openGroup = <T extends O>(k: FieldKeys, g: T): T => {
  const r = fill(k, 'training_group', g.id, g, GROUP)
  groupNames.set(g.id, r.name)
  return r
}
/** The group name from the last opened groups, for names embedded in other answers. */
export const groupName = (id: string, fallback = UNREADABLE) => groupNames.get(id) ?? fallback
export const openTraining = <T extends O>(k: FieldKeys, t: T): T => ({ ...fill(k, 'training', t.id, t, NAME), ...(t.groups && { groups: t.groups.map((g: O) => openGroup(k, g)) }) })
export const openFacility = <T extends O>(k: FieldKeys, f: T): T => fill(k, 'facility', f.id, f, NAME)
export const openCalendar = <T extends O>(k: FieldKeys, c: T): T => fill(k, 'calendar_entry', c.id, c, { label: ['label', 'labelCt'] })
export const openCourse = <T extends O>(k: FieldKeys, c: T): T => fill(k, 'js_course', c.id, c, COURSE)
export const openCoursePerson = <T extends O>(k: FieldKeys, p: T): T => {
  const r: O = fill(k, 'person', p.personId, p, { jsNumber: ['js_number', 'jsNumberCt'] })
  if (p.courseFunctionCt != null && p.courseFunctionId) r.courseFunction = text(k, 'js_course_function', 'function', p.courseFunctionId, p.courseFunctionCt)
  return r as T
}
/** The people of a J+S course with their names and group names from the owning lists, in order by name (the people list and the groups must have been read, else they show as unreadable). */
export const openCoursePeople = <T extends O>(k: FieldKeys, l: T[]): T[] =>
  l.map((p): O => {
    const o: O = openCoursePerson(k, p)
    return { ...o, name: names.get(o.personId) ?? UNREADABLE, groups: o.groups.map((g: O) => ({ ...g, name: groupNames.get(g.id) ?? UNREADABLE })).sort((a: O, b: O) => byName(a.name, b.name)) }
  }).sort((a, b) => byName(a.name, b.name) || a.personId.localeCompare(b.personId)) as unknown as T[]
export const openHint = <T extends O>(k: FieldKeys, h: T): T => fill(k, 'packet_getu_element_hint', h.id, h, { body: ['body', 'bodyCt'] })
/** The assignee ids of the opened envelope narrow `people` and `groups`; one that does not open shows as a single unreadable person, which a save refuses. */
const NIL = '00000000-0000-0000-0000-000000000000'
function assignees(k: FieldKeys, l: O, r: O) {
  if (l.assigneesCt == null) return
  const t = text(k, 'packet_getu_element_list', 'assignees', l.id, l.assigneesCt)
  if (t === UNREADABLE) return Object.assign(r, { people: [{ id: NIL, name: UNREADABLE }], groups: [] })
  const a = JSON.parse(t)
  Object.assign(r, { people: l.people.filter((p: O) => a.people.includes(p.id)), groups: l.groups.filter((g: O) => a.groups.includes(g.id)) })
}
export const openElementList = <T extends O>(k: FieldKeys, l: T): T => {
  const r: O = fill(k, 'packet_getu_element_list', l.id, l, NAME)
  assignees(k, l, r)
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
    if (g.presentCt != null && g.rowId) {
      const t = text(k, 'attendance_group', 'present', g.rowId, g.presentCt)
      if (t === UNREADABLE) Object.assign(r, { readOnly: true, unreadable: true }) // the card is shown but never saved: a save would null the stored list
      else {
        const ids = new Set<string>(JSON.parse(t))
        r.members = g.members.map((m) => ({ ...m, present: ids.has(m.id) }))
      }
    }
    return r as AttendanceGroup
  })
  day = { ...d, groups }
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

/**
 * Seals the lists of one save: the lists of the cards in `body` after their change, and every other card the move rule empties a person from (it is sent with no `added` or `removed`).
 * Built from the day as read last (`openAttendance`); without it, or when nothing can be sealed, the body goes as it is and the server nulls the ciphertext.
 * A card that ends up with nobody present, neither `empty` nor `skipped`, is not recorded and gets no list (the server refuses one).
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
    const ct = touched.has(key) && rec ? sealCt(k, 'attendance_group', 'present', rowId, canonIds(ids)) : undefined
    return ct ? { rowId, presentCt: ct, presentCount: ids.length, recordedAt: g.recordedAt } : {}
  }
  const leaderFns = (g: AttendanceGroup & O, ids: string[]) => ids.flatMap((personId) => {
    const l: O | undefined = g.leaders.find((x) => x.id === personId)
    const fn = l?.function ?? functions.get(personId)
    if (fn === UNREADABLE) throw new Error('unreadable')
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
    if ('presentCt' in it) groups.push({ groupId: g.group.id, ...(g.sessionId && { sessionId: g.sessionId }), added: [], removed: [], ...it } as AttendanceSave['groups'][number])
  }
  return { ...body, groups }
}
