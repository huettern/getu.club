import map from '../../../../crypto/vectors/v1/fields-map.json'
import { MAX } from '../contest'
import { blindIndex, b64, envelopeEpoch, openField, sealField, unb64 } from './keys'

// The sealed fields (spec §5): fixed names, value rules and the J+S number index. The names come from crypto/vectors/v1/fields-map.json, never from the live schema.
export type Field = { scope: number; table: string; column: string; sealed_column: string; value: string; only_key?: string }
export const FIELDS: Field[] = map.fields as Field[]
export const fieldOf = (table: string, column: string) => FIELDS.find((f) => f.table === table && f.column === column) ?? (() => { throw new Error(`no_field ${table}.${column}`) })()

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const idList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && UUID.test(x)) && v.every((x, i) => i === 0 || v[i - 1] < x)
/** The list rules of spec §5: sorted unique lowercase uuids, the assignee object with exactly `groups` and `people`, the pay rates as integer Rappen; canonical JSON as the only spelling. */
export function valueOk(f: Field, text: string) {
  if (f.table === 'contest_score') return /^(0|[1-9]\d*)$/.test(text) && +text <= MAX // the grade in hundredths, spec §5
  if (f.value === 'text' || f.value === 'text_bidx') return f.table !== 'setting' || ratesOk(text)
  try {
    const v = JSON.parse(text)
    const good = f.value === 'assignees' ? !!v && Object.keys(v).join() === 'groups,people' && idList(v.groups) && idList(v.people) : idList(v)
    return good && JSON.stringify(v) === text
  } catch {
    return false
  }
}
function ratesOk(text: string) {
  try {
    const v = JSON.parse(text)
    return Object.keys(v).join() === 'fahrt,hilfsleiter,leiter' && Object.values(v).every((x) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 10000000) && JSON.stringify(v) === text
  } catch {
    return false
  }
}
export const canonIds = (ids: Iterable<string>) => JSON.stringify([...new Set(ids)].sort())
export const canonAssignees = (groups: string[], people: string[]) => `{"groups":${canonIds(groups)},"people":${canonIds(people)}}`
/** CHF with two decimals to the canonical Rappen object. */
export const canonRates = (r: { fahrt: number; hilfsleiter: number; leiter: number }) => `{"fahrt":${Math.round(r.fahrt * 100)},"hilfsleiter":${Math.round(r.hilfsleiter * 100)},"leiter":${Math.round(r.leiter * 100)}}`
export const ratesOf = (text: string) => { const v = JSON.parse(text); return { fahrt: v.fahrt / 100, hilfsleiter: v.hilfsleiter / 100, leiter: v.leiter / 100 } }

/** Spec §5.1: NFKC, then only the ASCII digits stay, leading zeros kept. An empty result is refused. */
export function jsDigits(v: string) {
  const d = v.normalize('NFKC').replace(/[^0-9]/g, '')
  if (!d) throw new Error('no_digits')
  return d
}

/** What a client holds of a club: the keys it may seal with, and every key it can open with. */
export type FieldKeys = {
  clubId: string
  /** The club's scopes this person's roles are given: without the current key of one, the value must not be saved. */
  required?: number[]
  /** Current epoch's key per scope, opened under the first rule; absent for a scope this member lacks. */
  current: Map<number, { epoch: number; ck: Uint8Array }>
  /** Every held key by scope and epoch (older ones too, spec §6.4). */
  held: Map<string, Uint8Array>
  /** `bk_js`, scope 131. */
  bk?: Uint8Array
  /** Scopes below the epoch floor (ADR 0023): nothing is sealed. */
  readOnly: number[]
  /** Two club admins hold keys, the server's condition for people and js ciphertexts. */
  keyedAdmins: number
  /** Support sessions only: the scopes of the grant; fields of any other show «nicht freigegeben». */
  granted?: number[]
}
export const heldKey = (k: FieldKeys, scope: number, epoch: number) => k.held.get(`${scope}.${epoch}`)

/** Opens an envelope for its field. Throws when it does not open or breaks the field's value rule. */
export function openCt(k: FieldKeys, table: string, column: string, rowId: string, ct: string) {
  const f = fieldOf(table, column)
  const text = openField((e) => heldKey(k, f.scope, e), k.clubId, table, rowId, column, f.scope, unb64(ct))
  if (!valueOk(f, text)) throw new Error('bad_value')
  return text
}

/**
 * Seals a value for writing, then opens the result with the same key and `ad` and compares (spec §6.4: a wrong `ad` is never written, the server cannot check it).
 * Throws `read_only` below the epoch floor. Returns undefined when this client may not seal it: no key for the scope, or the server would refuse people and js values (fewer than two keyed admins).
 */
export function sealCt(k: FieldKeys, table: string, column: string, rowId: string, value: string): string | undefined {
  const f = fieldOf(table, column)
  const cur = k.current.get(f.scope)
  if (k.readOnly.includes(f.scope)) throw new Error('read_only') // below the epoch floor (ADR 0023): nothing of the scope is written
  if (f.scope >= 2 && k.keyedAdmins < 2) return undefined
  if (!cur) {
    if (k.required?.includes(f.scope)) throw new Error('no_key') // this person should hold it: nothing goes out in plaintext
    return undefined
  }
  if (!valueOk(f, value)) throw new Error('bad_value')
  const env = sealField(cur.ck, k.clubId, table, rowId, column, f.scope, cur.epoch, value)
  if (openField((e) => (e === cur.epoch ? cur.ck : undefined), k.clubId, table, rowId, column, f.scope, env) !== value) throw new Error('seal_check')
  return b64(env)
}
export const ctEpoch = (ct: string) => envelopeEpoch(unb64(ct))
/** The index of a J+S number under `bk_js`; undefined when there is no key. */
export const bidxOf = (k: FieldKeys, jsNumber: string) => (k.bk ? b64(blindIndex(k.bk, jsDigits(jsNumber))) : undefined)
