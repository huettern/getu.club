import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import _sodium from 'libsodium-wrappers-sumo'

await _sodium.ready
const s = _sodium
const v: Record<string, Record<string, any>[]> = JSON.parse(readFileSync(new URL('../../../../crypto/vectors/v1/primitives.json', import.meta.url), 'utf8'))
const h = (x: string) => s.from_hex(x)
const hex = (x: Uint8Array) => s.to_hex(x)
const utf8 = (x: string) => new TextEncoder().encode(x)
const cat = (...a: (Uint8Array | string)[]) => Uint8Array.from(a.flatMap((x) => [...(typeof x === 'string' ? utf8(x) : x)]))
const u32 = (n: number) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n)
const vf = (f: string) => JSON.parse(readFileSync(new URL(`../../../../crypto/vectors/v1/${f}`, import.meta.url), 'utf8'))

describe('primitive vectors v1', () => {
  it.each(v.aead_xchacha20poly1305_ietf)('aead $name', (c) => {
    const ad = c.ad === null ? null : h(c.ad)
    if (c.fails) {
      expect(() => s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, h(c.ciphertext), ad, h(c.nonce), h(c.key))).toThrow()
      return
    }
    expect(hex(s.crypto_aead_xchacha20poly1305_ietf_encrypt(h(c.plaintext), ad, null, h(c.nonce), h(c.key)))).toBe(c.ciphertext)
    expect(hex(s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, h(c.ciphertext), ad, h(c.nonce), h(c.key)))).toBe(c.plaintext)
  })

  it.each(v.box_seal)('box_seal $name', (c) => {
    const kp = s.crypto_box_seed_keypair(h(c.recipient_seed))
    expect(hex(kp.publicKey)).toBe(c.recipient_public_key)
    expect(hex(s.crypto_box_seal_open(h(c.sealed), kp.publicKey, kp.privateKey))).toBe(c.plaintext)
    const own = s.crypto_box_seal(h(c.plaintext), kp.publicKey)
    expect(hex(s.crypto_box_seal_open(own, kp.publicKey, kp.privateKey))).toBe(c.plaintext)
    const other = s.crypto_box_seed_keypair(h(c.wrong_recipient_seed))
    expect(() => s.crypto_box_seal_open(h(c.sealed), other.publicKey, other.privateKey)).toThrow()
  })

  it.each(v.sign_ed25519)('sign $name', (c) => {
    const kp = s.crypto_sign_seed_keypair(h(c.seed))
    expect(hex(kp.publicKey)).toBe(c.public_key)
    expect(hex(s.crypto_sign_detached(h(c.message), kp.privateKey))).toBe(c.signature)
    expect(s.crypto_sign_verify_detached(h(c.signature), h(c.message), kp.publicKey)).toBe(true)
    const m = h(c.message.length ? c.message : '00')
    m[0] ^= 1
    // An empty message becomes one byte here, which the signature does not cover either.
    expect(s.crypto_sign_verify_detached(h(c.signature), m, kp.publicKey)).toBe(false)
  })

  it.each(v.pwhash_argon2id13)('pwhash $name', (c) => {
    expect(hex(new TextEncoder().encode(c.password))).toBe(c.password_utf8)
    const out = s.crypto_pwhash(32, c.password, h(c.salt), c.ops, c.mem, s.crypto_pwhash_ALG_ARGON2ID13)
    expect(hex(out)).toBe(c.hash)
  })

  it.each(v.kdf_blake2b)('kdf $name', (c) => {
    expect(hex(s.crypto_kdf_derive_from_key(32, c.subkey_id, c.context, h(c.key)))).toBe(c.subkey)
  })

  it.each(v.generichash_blake2b)('generichash $name', (c) => {
    expect(hex(s.crypto_generichash(c.length, h(c.input), c.key === null ? null : h(c.key)))).toBe(c.hash)
  })

  it.each(v.pad_iso7816)('pad $name', (c) => {
    if (c.fails) {
      expect(() => s.unpad(h(c.padded), c.block)).toThrow()
      return
    }
    expect(hex(s.pad(h(c.input), c.block))).toBe(c.padded)
    expect(hex(s.unpad(h(c.padded), c.block))).toBe(c.input)
  })
})

const fields: Record<string, Record<string, any>[]> = vf('fields.json')
const map: { fields: Record<string, any>[] } = vf('fields-map.json')

// Spec §5: ad = "getu/v1/field|" || club_id || table || "|" || row_id || "|" || column || "|" || scope || epoch.
const fieldAd = (c: Record<string, any>) => cat('getu/v1/field|', h(c.club_id), c.table, '|', h(c.row_id), '|', c.column, '|', Uint8Array.of(c.ad_scope), u32(c.ad_epoch))
const unpadField = (b: Uint8Array) => s.unpad(b, b.length > 224 ? 64 : 32)
const openField = (c: Record<string, any>) => {
  const env = h(c.envelope)
  return s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, env.subarray(30), fieldAd(c), env.subarray(6, 30), h(c.key))
}

describe('field vectors v1', () => {
  it.each([...fields.envelope, ...fields.rename])('envelope $name', (c) => {
    expect(hex(fieldAd(c))).toBe(c.ad)
    const env = h(c.envelope)
    expect([env[0], env[1], (env[2] << 24) | (env[3] << 16) | (env[4] << 8) | env[5]]).toEqual([1, c.scope, c.epoch])
    if (c.fails) {
      expect(() => openField(c)).toThrow()
      return
    }
    expect(hex(utf8(c.value))).toBe(c.value_utf8)
    expect(hex(unpadField(openField(c)))).toBe(c.value_utf8)
    // Sealing again with the vector's nonce gives the same bytes.
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(s.pad(utf8(c.value), c.block), fieldAd(c), null, h(c.nonce), h(c.key))
    expect(hex(cat(Uint8Array.of(1, c.scope), u32(c.epoch), h(c.nonce), ct))).toBe(c.envelope)
  })

  // Spec §5 opening: the scope comes from the field map, and a bad header is refused before decrypting.
  it.each(fields.refuse)('refuse $name', (c) => {
    const f = map.fields.find((x) => x.table === c.table && x.column === c.column)!
    const env = h(c.envelope)
    const headerOk = env.length >= 78 && env[0] === 1 && env[1] === f.scope
    expect(headerOk).toBe(!c.refuse_before_open)
    if (!c.refuse_before_open) expect(() => unpadField(openField(c))).toThrow()
  })

  // §5.1: NFKC, then ASCII digits only, leading zeros kept, empty refused.
  it.each(fields.blind_index)('blind index $name', (c) => {
    expect(hex(utf8(c.input))).toBe(c.input_utf8)
    const digits = c.input.normalize('NFKC').replace(/[^0-9]/g, '')
    if (c.fails) {
      expect(digits).toBe('')
      return
    }
    expect(hex(utf8(digits))).toBe(c.normalised)
    expect(hex(s.crypto_generichash(32, utf8(digits), h(c.bk_js)))).toBe(c.bidx)
  })

  // §5: a list opens, then must be canonical (lowercase hyphenated uuids, sorted, no duplicates; assignees: groups, then people).
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  const canonical = (text: string) => {
    const list = (a: unknown) => Array.isArray(a) && a.every((x) => typeof x === 'string' && uuidRe.test(x)) && a.every((x, i) => i === 0 || a[i - 1] < x)
    let v: any
    try { v = JSON.parse(text) } catch { return false }
    const ok = Array.isArray(v) ? list(v) : v && Object.keys(v).join() === 'groups,people' && list(v.groups) && list(v.people)
    return !!ok && JSON.stringify(v) === text
  }
  it.each(fields.list)('list $name', (c) => {
    const text = new TextDecoder().decode(unpadField(openField(c)))
    expect(text).toBe(c.value)
    expect(canonical(text)).toBe(!c.fails)
  })

  // The §5 table lists these names; a sealed column is its name plus `_ct`, a blind index `_bidx`.
  it('fixed names match the spec table', () => {
    const spec = readFileSync(new URL('../../../../docs/security/crypto-spec.md', import.meta.url), 'utf8')
    const rows = [...spec.matchAll(/^\| (club|people|js)(?: `0x0\d`)? \| `(\w+)` \| `(\w+)` \| `(\w+)` \|/gm)]
    expect(rows.length).toBe(map.fields.length)
    for (const [i, r] of rows.entries()) {
      const f = map.fields[i]
      expect([f.scope, f.table, f.column, f.sealed_column]).toEqual([{ club: 1, people: 2, js: 3 }[r[1] as 'club'], r[2], r[3], r[4]])
      expect(f.sealed_column).toBe(`${f.column}_ct`)
    }
  })
})
