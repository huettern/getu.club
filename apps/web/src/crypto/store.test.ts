import { beforeEach, expect, it } from 'vitest'
import type { FieldKeys } from './fields'
import { clubSession, resetKeys, setKeyState } from './store'

const fields = (clubId: string): FieldKeys => ({ clubId, current: new Map(), held: new Map(), readOnly: [], keyedAdmins: 2 })
beforeEach(() => resetKeys())

it('dropping the old club’s keys leaves the load of the new club alone', () => {
  setKeyState({ fields: fields('a') })
  const b = clubSession('b')
  setKeyState({ fields: undefined })
  expect(b()).toBe(true)
})

it('a drop stops a load in flight of the same club, also before it has set keys', () => {
  const a = clubSession('a')
  setKeyState({ fields: undefined })
  expect(a()).toBe(false)
})
