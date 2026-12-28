import type Sodium from 'libsodium-wrappers-sumo'

// The client half of docs/security/crypto-spec.md. libsodium is a lazy chunk: preloaded with integrity for SRI (spec §10), evaluated only on first use: import this module only through `await import()` and call `loadSodium()` first.
let s: typeof Sodium
export async function loadSodium() {
  if (!s) {
    s = (await import('libsodium-wrappers-sumo')).default
    await s.ready
  }
}

export const SUITE = 1
export const MIN_OPS = 3
export const MIN_MEM = 67108864
const enc = new TextEncoder()
export const cat = (...p: (Uint8Array | number[] | string)[]) => {
  const a = p.map((x) => (typeof x === 'string' ? enc.encode(x) : Uint8Array.from(x)))
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0))
  let i = 0
  for (const x of a) (o.set(x, i), (i += x.length))
  return o
}
export const b64 = (b: Uint8Array) => s.to_base64(b, s.base64_variants.URLSAFE_NO_PADDING)
export const unb64 = (t: string) => s.from_base64(t, s.base64_variants.URLSAFE_NO_PADDING)
export const hex = (b: Uint8Array) => s.to_hex(b)
export const unhex = (t: string) => s.from_hex(t)
/** 16 bytes of a uuid, with or without hyphens. */
export const uuidBytes = (id: string) => unhex(id.replaceAll('-', ''))
export const hash = (b: Uint8Array) => s.crypto_generichash(32, b, null)
/** Four groups of four hex digits of the hash: what people compare in person (roster head, a member's signing key). */
export const fingerprint = (b: Uint8Array) => hex(hash(b)).slice(0, 16).match(/.{4}/g)!.join(' ')
export const wipe = (...bs: (Uint8Array | undefined)[]) => bs.forEach((b) => b && s.memzero(b))
export const random = (n: number) => s.randombytes_buf(n)
export const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
export const verify = (sig: Uint8Array, msg: Uint8Array, pk: Uint8Array) => {
  try {
    return s.crypto_sign_verify_detached(sig, msg, pk)
  } catch {
    return false
  }
}
export const sign = (msg: Uint8Array, sSk: Uint8Array) => s.crypto_sign_detached(msg, sSk)
export const scalarBase = (sk: Uint8Array) => s.crypto_scalarmult_base(sk)
export const boxKeypair = () => s.crypto_box_keypair()
export const boxSeal = (msg: Uint8Array, xPk: Uint8Array) => s.crypto_box_seal(msg, xPk)
export const boxSealOpen = (box: Uint8Array, xPk: Uint8Array, xSk: Uint8Array) => s.crypto_box_seal_open(box, xPk, xSk)

export type Kdf = { salt: Uint8Array; ops: number; mem: number }
/** Clients refuse parameters below ops 3 / 64 MiB (a server that lowered them would get a cheaper `auth_key` to guess offline) and above 12 / 512 MiB (memory exhaustion), spec §4.2. */
export const kdfOk = (k: Kdf) => k.salt.length === 16 && k.ops >= MIN_OPS && k.mem >= MIN_MEM && k.ops <= 12 && k.mem <= 512 * 1024 * 1024

/** `auth_key` goes to the server; `unlock_key` never leaves the client. The password is NFKC-normalised first (spec §4.2). */
export function derive(password: string, k: Kdf) {
  if (!kdfOk(k)) throw new Error('kdf_too_weak')
  const root = s.crypto_pwhash(32, enc.encode(password.normalize('NFKC')), k.salt, k.ops, k.mem, s.crypto_pwhash_ALG_ARGON2ID13)
  const out = { authKey: s.crypto_kdf_derive_from_key(32, 1, 'getuAUTH', root), unlockKey: s.crypto_kdf_derive_from_key(32, 2, 'getuUNLK', root) }
  wipe(root)
  return out
}
export type Derived = ReturnType<typeof derive>
export const recoveryWrapKey = (secret: Uint8Array) => s.crypto_kdf_derive_from_key(32, 1, 'getuREC_', secret)

// `fixed` is a test hook for the vectors: outside the test build it is ignored, so a caller can never pick a nonce.
const aeadSeal = (key: Uint8Array, ad: Uint8Array, msg: Uint8Array, fixed?: Uint8Array) => aeadSealWith(key, ad, msg, (import.meta.env.MODE === 'test' && fixed) || s.randombytes_buf(24))
const aeadSealWith = (key: Uint8Array, ad: Uint8Array, msg: Uint8Array, nonce: Uint8Array) => cat(nonce, s.crypto_aead_xchacha20poly1305_ietf_encrypt(msg, ad, null, nonce, key))
const aeadOpen = (key: Uint8Array, ad: Uint8Array, box: Uint8Array) => s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, box.subarray(24), ad, box.subarray(0, 24), key)

/** The signing half of the club recovery key `crk` (spec §7), derived from its secret; it signs only the release of an admin's new key (spec §6.3). */
export function crkSigner(crkSk: Uint8Array) {
  const seed = s.crypto_kdf_derive_from_key(32, 1, 'getuCRK_', crkSk)
  const kp = s.crypto_sign_seed_keypair(seed)
  wipe(seed)
  return { sSk: kp.privateKey, sPk: kp.publicKey }
}

export type Account = { accountId: string; xSk: Uint8Array; xPk: Uint8Array; sSeed: Uint8Array; sSk: Uint8Array; sPk: Uint8Array }
export function accountFrom(accountId: string, xSk: Uint8Array, sSeed: Uint8Array): Account {
  const sg = s.crypto_sign_seed_keypair(sSeed)
  return { accountId, xSk, xPk: s.crypto_scalarmult_base(xSk), sSeed, sSk: sg.privateKey, sPk: sg.publicKey }
}
export function newAccount(accountId: string): Account {
  return accountFrom(accountId, s.crypto_box_keypair().privateKey, s.crypto_sign_ed25519_sk_to_seed(s.crypto_sign_keypair().privateKey))
}
const pkMsg = (accountId: string, xPk: Uint8Array, sPk: Uint8Array) => cat('getu/v1/pk|', uuidBytes(accountId), xPk, sPk)
export const selfSig = (a: Account) => sign(pkMsg(a.accountId, a.xPk, a.sPk), a.sSk)
export const selfSigOk = (accountId: string, xPk: Uint8Array, sPk: Uint8Array, sig: Uint8Array) => verify(sig, pkMsg(accountId, xPk, sPk), sPk)

const accountAd = (accountId: string) => cat('getu/v1/account|', uuidBytes(accountId))
export const sealAmk = (amk: Uint8Array, a: Account, nonce?: Uint8Array) => aeadSeal(amk, accountAd(a.accountId), cat([SUITE], a.xSk, a.sSeed), nonce)
/** Throws on a wrong key, another account's `ad` or an unknown suite. */
export function openAmk(amk: Uint8Array, accountId: string, sealed: Uint8Array): Account {
  const p = aeadOpen(amk, accountAd(accountId), sealed)
  if (p.length !== 65 || p[0] !== SUITE) throw new Error('bad_account_secrets')
  return accountFrom(accountId, p.slice(1, 33), p.slice(33))
}

const unlockAd = (accountId: string, method: string, methodId: Uint8Array) => cat('getu/v1/amk|', uuidBytes(accountId), method, methodId)
export const wrapAmk = (wrapKey: Uint8Array, amk: Uint8Array, accountId: string, method: string, methodId: Uint8Array = new Uint8Array(), nonce?: Uint8Array) =>
  cat([SUITE], aeadSeal(wrapKey, unlockAd(accountId, method, methodId), amk, nonce))
export function unwrapAmk(wrapKey: Uint8Array, accountId: string, method: string, methodId: Uint8Array, wrapped: Uint8Array) {
  if (wrapped[0] !== SUITE) throw new Error('unknown_suite')
  return aeadOpen(wrapKey, unlockAd(accountId, method, methodId), wrapped.subarray(1))
}

// Club key wraps (spec §6.2). Scope ids: 1 club, 2 people, 3 js, 131 the J+S blind index key.
export type Wrap = { scope: number; epoch: number; accountId: string | null; wrapped: Uint8Array; sig: Uint8Array }
/** The 16 signed bytes: the recipient's account id, or the first 16 bytes of `crk.pk` for a wrap to the club recovery key (ADR 0023). */
const signedId = (accountId: string | null, recipientPk: Uint8Array) => (accountId ? uuidBytes(accountId) : recipientPk.slice(0, 16))
const wrapMsg = (clubId: string, w: Omit<Wrap, 'sig'>, signed: Uint8Array) => cat('getu/v1/wrap|', uuidBytes(clubId), [w.scope], u32(w.epoch), signed, hash(w.wrapped))
export function makeWrap(clubId: string, scope: number, epoch: number, accountId: string | null, recipientXPk: Uint8Array, ck: Uint8Array, signer: Account): Wrap {
  const w = { scope, epoch, accountId, wrapped: cat([SUITE], s.crypto_box_seal(ck, recipientXPk)) }
  return { ...w, sig: sign(wrapMsg(clubId, w, signedId(accountId, recipientXPk)), signer.sSk) }
}
export type SignerRule = 'ok' | 'former' | 'no'
/**
 * Opens a wrap for `me` (an account key, or the club recovery key when `w.accountId` is null: the signed prefix is then that of `me.xPk`, ADR 0023).
 * `rule` gets a signature check and decides by the signer rule of spec §6.2 (roster.ts `signerRule`); a refusal throws `WrapRefused`.
 */
export class WrapRefused extends Error {
  constructor(public former: boolean) {
    super(former ? 'former_admin' : 'bad_wrap_signature')
  }
}
export function openWrap(clubId: string, w: Wrap, rule: (ok: (pk: Uint8Array) => boolean) => SignerRule, me: { xPk: Uint8Array; xSk: Uint8Array }) {
  if (w.wrapped[0] !== SUITE) throw new Error('unknown_suite')
  const msg = wrapMsg(clubId, w, signedId(w.accountId, me.xPk))
  const r = rule((pk) => verify(w.sig, msg, pk))
  if (r !== 'ok') throw new WrapRefused(r === 'former')
  return s.crypto_box_seal_open(w.wrapped.subarray(1), me.xPk, me.xSk)
}

// Field envelope (spec §5). Scope 1 club, 2 people, 3 js.
const utf8 = new TextDecoder('utf-8', { fatal: true })
export const fieldAd = (clubId: string, table: string, rowId: string, column: string, scope: number, epoch: number) =>
  cat('getu/v1/field|', uuidBytes(clubId), table, '|', uuidBytes(rowId), '|', column, '|', [scope], u32(epoch))
export function sealField(ck: Uint8Array, clubId: string, table: string, rowId: string, column: string, scope: number, epoch: number, value: string, nonce?: Uint8Array) {
  const u = enc.encode(value)
  return cat([SUITE, scope], u32(epoch), aeadSeal(ck, fieldAd(clubId, table, rowId, column, scope, epoch), s.pad(u, u.length > 200 ? 64 : 32), nonce))
}
/** The header is checked before anything is decrypted: length, suite and the field's own scope (spec §5). `keyOf` gets the header's epoch. Throws on any failure. */
export function openField(keyOf: (epoch: number) => Uint8Array | undefined, clubId: string, table: string, rowId: string, column: string, scope: number, env: Uint8Array) {
  if (env.length < 78 || env[0] !== SUITE || env[1] !== scope) throw new Error('bad_envelope')
  const epoch = new DataView(env.buffer, env.byteOffset + 2, 4).getUint32(0)
  const ck = keyOf(epoch)
  if (!ck) throw new Error('no_key')
  const m = aeadOpen(ck, fieldAd(clubId, table, rowId, column, scope, epoch), env.subarray(6))
  return utf8.decode(s.unpad(m, m.length <= 224 ? 32 : 64))
}
export const envelopeEpoch = (env: Uint8Array) => new DataView(env.buffer, env.byteOffset + 2, 4).getUint32(0)
/** Blind index (spec §5.1): keyed BLAKE2b-256 of the ASCII digits. */
export const blindIndex = (bk: Uint8Array, digits: string) => s.crypto_generichash(32, enc.encode(digits), bk)

// Support grants (spec §9). Built in like the escrow key; empty hides the grant button.
export const SUPPORT_PK: string = (import.meta.env.VITE_SUPPORT_PK ?? '').toLowerCase()

// Sealed feedback (spec §9). Built in like the escrow key; empty sends feedback unsealed.
export const FEEDBACK_PK: string = (import.meta.env.VITE_FEEDBACK_PK ?? '').toLowerCase()

// Platform escrow (spec §7). The public key is built in, never taken from an API response; unset means the switch is not offered.
export const ESCROW_PK: string = import.meta.env.VITE_ESCROW_PK ?? ''
export function sealEscrow(clubId: string, crkSk: Uint8Array, escrowPk: Uint8Array, signer: Account) {
  const sealed = cat([SUITE], s.crypto_box_seal(crkSk, escrowPk))
  return { sealed, sig: sign(cat('getu/v1/escrow|', uuidBytes(clubId), hash(sealed)), signer.sSk) }
}
