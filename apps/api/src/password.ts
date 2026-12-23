import { readFileSync } from "node:fs";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import sodium from "libsodium-wrappers-sumo";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(pw, salt, 64)).toString("hex")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  const h = Buffer.from(hash, "hex");
  return timingSafeEqual(await scryptAsync(pw, Buffer.from(salt, "hex"), h.length), h);
}

export const newToken = () => randomBytes(32).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const COMMON = new Set(readFileSync(new URL("./data/common-passwords.txt", import.meta.url), "utf8").split("\n").filter((l) => l && !l.startsWith("#")));
const norm = (s: string) => s.normalize("NFKC").toLowerCase();
const points = (s: string) => [...s].length;
const isLetter = (ch: string) => /\p{L}/u.test(ch);

export type PasswordProblem = "too_short" | "common" | "personal";

/**
 * Null when the password is fine (decision 2 of ADR 0016, an architecture decision record). `words` are the texts the password must not be made of (e-mail local part, names, club, username).
 * Compares lower-case text in the Unicode normal form NFKC; the hash is made of the password as sent.
 * shortcut: the name check runs on the server and needs the plaintext names, upgrade when the rule and its list move into the clients.
 */
export function passwordProblem(pw: string, { minLength, words }: { minLength: number; words: string[] }): PasswordProblem | null {
  const n = norm(pw);
  if (points(pw) < minLength) return "too_short";
  const cs = [...n];
  let a = 0, b = cs.length;
  while (a < b && !isLetter(cs[a])) a++;
  while (b > a && !isLetter(cs[b - 1])) b--;
  if (COMMON.has(n) || COMMON.has(cs.slice(a, b).join("")) || cs.every((c) => c === cs[0])) return "common";
  // Splits and joins with plain strings: a regular expression built from user text could be abused.
  const tokens = [...new Set([...words, "getu"].flatMap((w) => norm(w).split(/[^\p{L}]+/u)).filter((t) => points(t) >= 3))].sort((x, y) => y.length - x.length);
  return points(tokens.reduce((s, t) => s.split(t).join(""), n)) < minLength ? "personal" : null;
}

/** libsodium, ready. The server only verifies and stores: it never derives a key from a password. */
export const getSodium = async () => (await sodium.ready, sodium);
/** The stored verifier of an `auth_key` (crypto spec §4.2): Argon2id with 2 passes and 19 MiB, since every offline guess already pays the client's Argon2id. The parameters are part of the string, so older verifiers keep verifying. */
export const hashAuthKey = async (authKey: Uint8Array) => (await getSodium()).crypto_pwhash_str(authKey, 2, 19922944);
/** True for an `$argon2id$` verifier; the other stored hash is the legacy scrypt string. */
export const isAuthKeyHash = (stored: string) => stored.startsWith("$argon2id$");
/** False for a scrypt hash and for a wrong key. */
export const verifyAuthKey = async (stored: string, authKey: Uint8Array) => isAuthKeyHash(stored) && (await getSodium()).crypto_pwhash_str_verify(stored, authKey);

/** The only Argon2id parameters a stored salt may go with (crypto spec §4.2); `prelogin` answers an unknown e-mail with them. */
export const KDF = { opsLimit: 3, memLimit: 67108864 };
/** `auth_key` of crypto spec §4.2. The clients derive it; the server needs it only to seed dev accounts and in tests. */
export const deriveAuthKey = async (password: string, salt: Uint8Array) => {
  const s = await getSodium();
  return s.crypto_kdf_derive_from_key(32, 1, "getuAUTH", s.crypto_pwhash(32, password.normalize("NFKC"), salt, KDF.opsLimit, KDF.memLimit, s.crypto_pwhash_ALG_ARGON2ID13));
};
