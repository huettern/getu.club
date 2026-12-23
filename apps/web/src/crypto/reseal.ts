import { api, ApiError, Me } from '../api'
import { bidxOf, fieldOf, openCt, sealCt, type FieldKeys } from './fields'
import { loadClub } from './flow'
import { keyState } from './store'

export type ResealResult = { written: number; failed: number; remaining: number }
const MAX_BODY = 600_000 // below the server's 1 MiB limit for the request body

/** Why the next batch cannot be sealed at all: a reason for the whole run, never for one value. */
const blocked = (k: FieldKeys, scope: number, bidx: boolean) =>
  k.readOnly.includes(scope) ? 'read_only' : scope >= 2 && k.keyedAdmins < 2 ? 'key_setup_required' : !k.current.has(scope) || (bidx && !k.bk) ? 'no_key' : null

/**
 * The one-time encryption and the re-seal after a rotation (spec §6.4): reads batches from `GET /club/reseal`, opens each older envelope with the key of its own epoch
 * (any wrap this admin holds, under either signer rule of spec §6.2, which `loadClub` applies), seals under the current epoch, opens the result again before it is sent
 * (`sealCt`), and writes. A value that does not open or breaks its rule is counted in `failed` and left as it is. Throws `read_only`, `key_setup_required` or `no_key` when a scope cannot be sealed.
 */
export async function reseal(me: Me, onProgress: (r: ResealResult) => void = () => {}): Promise<ResealResult> {
  await loadClub(me)
  const res: ResealResult = { written: 0, failed: 0, remaining: 0 }
  const bad = new Set<string>()
  let retried = false
  for (;;) {
    const k = keyState().fields
    if (!k) throw new Error('locked')
    const { items, remaining } = await api.reseal(100)
    res.remaining = remaining + items.length
    const writes: Parameters<typeof api.putReseal>[0] = []
    for (const i of items) {
      const id = `${i.field}|${i.rowId}`
      if (bad.has(id)) continue
      const [table, column] = i.field.split('.')
      const f = fieldOf(table, column)
      const why = blocked(k, f.scope, f.value === 'text_bidx')
      if (why) throw new Error(why)
      try {
        const value = i.ct ? openCt(k, table, column, i.rowId, i.ct) : i.plain
        if (!value) throw new Error('empty')
        const ct = sealCt(k, table, column, i.rowId, value)!
        writes.push({ field: i.field, rowId: i.rowId, token: i.token, ct, ...(f.value === 'text_bidx' && { bidx: bidxOf(k, value)! }) })
      } catch {
        bad.add(id)
        res.failed++
      }
    }
    if (!writes.length) {
      if (items.every((i) => bad.has(`${i.field}|${i.rowId}`))) return res
      continue
    }
    const before = res.written
    try {
      for (let at = 0; at < writes.length; ) {
        let size = 0
        const chunk = []
        while (at < writes.length && chunk.length < 100 && (size += writes[at].ct.length) < MAX_BODY) chunk.push(writes[at++])
        res.written += (await api.putReseal(chunk)).written
      }
    } catch (e) {
      if (retried || !(e instanceof ApiError && e.code === 'key_epoch_stale')) throw e
      retried = true // a rotation landed: read the keys again, then the batch again
      await loadClub(me)
      continue
    }
    res.remaining = remaining + items.length - (res.written - before) // `remaining` counts what is left after this batch
    onProgress({ ...res })
    if (res.written === before) return res // every item was skipped (changed meanwhile): the next run starts again
  }
}
