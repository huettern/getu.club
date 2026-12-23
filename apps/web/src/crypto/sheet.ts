import { cat, hash } from './keys'

// Recovery sheet (spec §7): 52 Crockford base32 characters of 32 bytes (4 zero pad bits) in groups of 4, then 2 checksum characters.
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const checksum = (secret: Uint8Array) => {
  const h = hash(cat('getu/v1/recovery-sheet|', secret))
  const bits = (h[0] << 2) | (h[1] >> 6) // the first 10 bits
  return ALPHA[bits >> 5] + ALPHA[bits & 31]
}

export function sheetText(secret: Uint8Array) {
  let n = 0n
  for (const b of secret) n = (n << 8n) | BigInt(b)
  n <<= 4n
  let body = ''
  for (let i = 51; i >= 0; i--) body += ALPHA[Number((n >> BigInt(5 * i)) & 31n)]
  return (body + checksum(secret)).match(/.{1,4}/g)!.join('-')
}

/** The secret of a typed sheet (lower case, spaces, `i` `l` for 1, `o` for 0), or null for a wrong character, length, pad bit or checksum. */
export function parseSheet(text: string) {
  const t = text.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
  if (!/^[0-9A-HJKMNP-TV-Z]{54}$/.test(t)) return null
  let n = 0n
  for (const c of t.slice(0, 52)) n = (n << 5n) | BigInt(ALPHA.indexOf(c))
  if (n & 15n) return null
  n >>= 4n
  const secret = new Uint8Array(32)
  for (let i = 31; i >= 0; i--, n >>= 8n) secret[i] = Number(n & 255n)
  return checksum(secret) === t.slice(52) ? secret : null
}
