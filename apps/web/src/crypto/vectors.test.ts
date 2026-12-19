import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import _sodium from 'libsodium-wrappers-sumo'

await _sodium.ready
const s = _sodium
const v: Record<string, Record<string, any>[]> = JSON.parse(readFileSync(new URL('../../../../crypto/vectors/v1/primitives.json', import.meta.url), 'utf8'))
const h = (x: string) => s.from_hex(x)
const hex = (x: Uint8Array) => s.to_hex(x)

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
