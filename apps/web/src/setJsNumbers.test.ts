import { beforeAll, expect, it, vi } from 'vitest'
import { api } from './api'
import { openCt, type FieldKeys } from './crypto/fields'
import * as k from './crypto/keys'
import { setKeyState } from './crypto/store'

const id = '00000000-0000-4000-8000-000000000001'
beforeAll(() => k.loadSodium())

it('sends the normalized digits beside the envelope and the blind index', async () => {
  const ck = new Uint8Array(32).fill(2)
  const keys: FieldKeys = { clubId: 'e143aff2-4d35-c4ef-e200-4494048af003', current: new Map([[2, { epoch: 1, ck }], [3, { epoch: 1, ck }]]), held: new Map([['2.1', ck], ['3.1', ck]]), bk: new Uint8Array(32).fill(9), readOnly: [], keyedAdmins: 2 }
  setKeyState({ fields: keys })
  const f = vi.fn(async () => new Response('{"set":1,"skipped":0}', { status: 200 }))
  vi.stubGlobal('fetch', f)
  await api.setJsNumbers([{ personId: id, jsNumber: '10 00005' }])
  const row = JSON.parse(((f.mock.calls[0] as unknown as [string, RequestInit])[1].body) as string).rows[0]
  expect(row.jsNumber).toBe('1000005')
  expect(openCt(keys, 'person', 'js_number', id, row.jsNumberCt)).toBe('10 00005')
  expect(row.jsNumberBidx).toBeTruthy()
  vi.unstubAllGlobals()
})
