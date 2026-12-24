import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { FIELDS, bidxOf, canonAssignees, canonRates, fieldOf, jsDigits, openCt, sealCt, valueOk, type FieldKeys } from './fields'
import * as k from './keys'

const vf = (f: string) => JSON.parse(readFileSync(new URL(`../../../../crypto/vectors/v1/${f}`, import.meta.url), 'utf8'))
const v = vf('fields.json')
beforeAll(() => k.loadSodium())

describe('contest grade rule (spec §5)', () => {
  const f = () => fieldOf('contest_score', 'value')
  it('takes the integer hundredths from 0 to the preset maximum, no sign or leading zero', () => {
    for (const t of ['0', '5', '935', '1000']) expect(valueOk(f(), t)).toBe(true)
    for (const t of ['1001', '-1', '09', '9.35', '', ' 935']) expect(valueOk(f(), t)).toBe(false)
  })
})

describe('field vectors v1', () => {
  it('the fixed names are the spec §5 table', () => {
    const spec = readFileSync(new URL('../../../../docs/security/crypto-spec.md', import.meta.url), 'utf8')
    const rows = [...spec.matchAll(/^\| (?:club `0x01`|people `0x02`|js `0x03`|club|people|js) \| `(\w+)` \| `(\w+)` \| `(\w+)` \|/gm)].map((m) => `${m[1]}.${m[2]}.${m[3]}`)
    expect(FIELDS.map((f) => `${f.table}.${f.column}.${f.sealed_column}`)).toEqual(rows)
  })

  it.each([...v.envelope, ...v.rename, ...v.list] as any[])('envelope $name', (c: any) => {
    const key = k.unhex(c.key)
    const env = k.unhex(c.envelope)
    const keyOf = (e: number) => (e === c.epoch ? key : undefined)
    const open = () => k.openField(keyOf, c.club_id, c.table, c.row_id, c.column, c.scope, env)
    const adHeader = k.hex(k.fieldAd(c.club_id, c.table, c.row_id, c.column, c.scope, c.epoch))
    if (c.ad_scope !== c.scope || c.ad_epoch !== c.epoch) {
      expect(k.hex(k.fieldAd(c.club_id, c.table, c.row_id, c.column, c.ad_scope, c.ad_epoch))).toBe(c.ad)
      return expect(adHeader).not.toBe(c.ad)
    }
    if (c.fails && !c.fails_after_open) return expect(open).toThrow()
    expect(adHeader).toBe(c.ad)
    expect(open()).toBe(c.value)
    expect(k.hex(k.sealField(key, c.club_id, c.table, c.row_id, c.column, c.scope, c.epoch, c.value, k.unhex(c.nonce)))).toBe(c.envelope)
    if (c.fails_after_open) expect(valueOk(fieldOf(c.table, c.column), c.value)).toBe(false)
    else if (c.canonical) expect(valueOk(fieldOf(c.table, c.column), c.value)).toBe(true)
  })

  it.each(v.refuse as any[])('refuse $name', (c: any) => {
    const open = () => k.openField((e) => (e === c.epoch ? k.unhex(c.key) : undefined), c.club_id, c.table, c.row_id, c.column, c.scope, k.unhex(c.envelope))
    expect(open).toThrow()
  })

  it.each(v.blind_index as any[])('blind index $name', (c: any) => {
    if (c.fails) return expect(() => jsDigits(c.input)).toThrow()
    expect(jsDigits(c.input)).toBe(k.hex(k.unhex(c.normalised)).replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))))
    expect(k.hex(k.blindIndex(k.unhex(c.bk_js), jsDigits(c.input)))).toBe(c.bidx)
  })
})

describe('sealing', () => {
  const ck = new Uint8Array(32).fill(7)
  const id = '3d95e634-6cb3-fce4-3508-b162b4768057'
  const club = 'e143aff2-4d35-c4ef-e200-4494048af003'
  const keys = (over: Partial<FieldKeys> = {}): FieldKeys => ({ clubId: club, current: new Map([[2, { epoch: 3, ck }], [3, { epoch: 1, ck }]]), held: new Map([['2.3', ck], ['3.1', ck]]), bk: ck, readOnly: [], keyedAdmins: 2, ...over })
  it('seals and opens, and refuses another row', () => {
    const ct = sealCt(keys(), 'person', 'first_name', id, 'Lea')!
    expect(openCt(keys(), 'person', 'first_name', id, ct)).toBe('Lea')
    expect(() => openCt(keys(), 'person', 'first_name', club, ct)).toThrow()
    expect(() => openCt(keys(), 'person', 'last_name', id, ct)).toThrow()
  })
  it('does not seal below the floor, without two keyed admins or without a key', () => {
    expect(() => sealCt(keys({ readOnly: [2] }), 'person', 'first_name', id, 'Lea')).toThrow('read_only')
    expect(sealCt(keys({ keyedAdmins: 1 }), 'person', 'first_name', id, 'Lea')).toBeUndefined()
    expect(sealCt(keys({ current: new Map() }), 'person', 'first_name', id, 'Lea')).toBeUndefined()
    expect(sealCt(keys({ keyedAdmins: 1 }), 'training', 'name', id, 'Mo')).toBeUndefined() // no club key in this set
  })
  it('keeps the value rules', () => {
    expect(() => sealCt(keys(), 'attendance_group', 'present', id, '["B"]')).toThrow()
    expect(canonAssignees(['b', 'a'], [])).toBe('{"groups":["a","b"],"people":[]}')
    expect(canonRates({ fahrt: 0.7, hilfsleiter: 41, leiter: 52.5 })).toBe('{"fahrt":70,"hilfsleiter":4100,"leiter":5250}')
    expect(valueOk(fieldOf('setting', 'value'), canonRates({ fahrt: 0.7, hilfsleiter: 41, leiter: 52.5 }))).toBe(true)
    expect(bidxOf(keys(), '12 34')).toBe(bidxOf(keys(), '1234'))
  })
})
