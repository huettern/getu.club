// Reference generator for `v1/primitives.json`; see `docs/adr/0018-libsodium-spike.md`, run it with `pnpm --filter @getu/crypto-vectors generate` (`--check` compares byte for byte).
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import sodium from "libsodium-wrappers-sumo";

await sodium.ready;
const hex = (b) => sodium.to_hex(b);
const utf8 = (s) => new TextEncoder().encode(s);
// Every input derives from its case name, so the file needs no randomness; BLAKE2b output is 16..64 bytes, so shorter inputs are cut from a 16-byte hash.
const d = (len, name, field) => sodium.crypto_generichash(Math.max(len, 16), utf8(`getu/vectors/v1|${name}|${field}`)).subarray(0, len);
const cat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const fails = (fn) => assert.throws(fn);

const aead = [];
{
  const mk = (name, len, withAd) => {
    const key = d(32, name, "key");
    const nonce = d(24, name, "nonce");
    const plaintext = d(len, name, "plaintext");
    const ad = withAd ? d(16, name, "ad") : null;
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, ad, null, nonce, key);
    assert.deepEqual(sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, ad, nonce, key), plaintext);
    return { name, key: hex(key), nonce: hex(nonce), ad: ad && hex(ad), plaintext: hex(plaintext), ciphertext: hex(ciphertext) };
  };
  const withAd33 = mk("aead_33_ad", 33, true);
  aead.push(mk("aead_empty_ad", 0, true), withAd33, mk("aead_33_no_ad", 33, false));
  const wrongAd = d(16, "aead_wrong_ad", "ad");
  const { key, nonce, ciphertext } = withAd33;
  fails(() => sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, sodium.from_hex(ciphertext), wrongAd, sodium.from_hex(nonce), sodium.from_hex(key)));
  aead.push({ name: "aead_wrong_ad", key, nonce, ad: hex(wrongAd), ciphertext, fails: true });
}

const boxSeal = [];
{
  const recipient = (name) => sodium.crypto_box_seed_keypair(d(32, name, "seed"));
  const wrong = recipient("box_seal_wrong_recipient");
  for (const [name, len] of [["box_seal_0", 0], ["box_seal_40", 40]]) {
    const kp = recipient("box_seal_recipient");
    const message = d(len, name, "message");
    const eph = sodium.crypto_box_seed_keypair(d(32, name, "ephemeral_seed"));
    // Builds `crypto_box_seal` by its definition, with a fixed ephemeral key so the file is reproducible.
    const nonce = sodium.crypto_generichash(sodium.crypto_box_NONCEBYTES, cat(eph.publicKey, kp.publicKey));
    const sealed = cat(eph.publicKey, sodium.crypto_box_easy(message, nonce, kp.publicKey, eph.privateKey));
    assert.deepEqual(sodium.crypto_box_seal_open(sealed, kp.publicKey, kp.privateKey), message);
    fails(() => sodium.crypto_box_seal_open(sealed, wrong.publicKey, wrong.privateKey));
    boxSeal.push({
      name,
      recipient_seed: hex(d(32, "box_seal_recipient", "seed")),
      recipient_public_key: hex(kp.publicKey),
      wrong_recipient_seed: hex(d(32, "box_seal_wrong_recipient", "seed")),
      plaintext: hex(message),
      sealed: hex(sealed),
    });
  }
}

const sign = [];
for (const [name, len] of [["sign_0", 0], ["sign_64", 64]]) {
  const kp = sodium.crypto_sign_seed_keypair(d(32, "sign_key", "seed"));
  const message = d(len, name, "message");
  const signature = sodium.crypto_sign_detached(message, kp.privateKey);
  assert.ok(sodium.crypto_sign_verify_detached(signature, message, kp.publicKey));
  const flipped = Uint8Array.from(message.length ? message : [0]);
  flipped[0] ^= 1;
  assert.ok(!sodium.crypto_sign_verify_detached(signature, flipped, kp.publicKey));
  sign.push({ name, seed: hex(d(32, "sign_key", "seed")), public_key: hex(kp.publicKey), message: hex(message), signature: hex(signature) });
}

const pwhash = [];
{
  const salt = d(16, "pwhash", "salt");
  const MiB = 1024 * 1024;
  const cases = [
    ["pwhash_ascii_64", "correct horse", 64],
    ["pwhash_umlaut_emoji_64", "Grüezi Turnhalle \u{1F938}", 64],
    ["pwhash_empty_64", "", 64],
    ["pwhash_ascii_32", "correct horse", 32],
  ];
  for (const [name, password, mem] of cases) {
    const hash = sodium.crypto_pwhash(32, password, salt, 3, mem * MiB, sodium.crypto_pwhash_ALG_ARGON2ID13);
    pwhash.push({ name, password, password_utf8: hex(utf8(password)), salt: hex(salt), ops: 3, mem: mem * MiB, hash: hex(hash) });
  }
}

// Spec §4.2: Argon2id gets the UTF-8 bytes of the NFKC form; NFC, NFD and compatibility forms of one password give one root.
const pwhashNfkc = [];
{
  const salt = d(16, "pwhash", "salt");
  const nfkc = "Grüezi Turnhalle \u{1F938}";
  for (const [name, password] of [
    ["nfkc_nfc", nfkc],
    ["nfkc_nfd", "Gru\u0308ezi Turnhalle \u{1F938}"],
    ["nfkc_compat", "Grüezi\u00A0\uFF34\uFF55\uFF52\uFF4E\uFF48\uFF41\uFF4C\uFF4C\uFF45 \u{1F938}"],
  ]) {
    const normalised = utf8(password.normalize("NFKC"));
    assert.deepEqual(normalised, utf8(nfkc));
    const hash = hex(sodium.crypto_pwhash(32, normalised, salt, 3, 64 * 1024 * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13));
    assert.equal(hash, pwhash.find((c) => c.name === "pwhash_umlaut_emoji_64").hash);
    pwhashNfkc.push({ name, password, password_utf8: hex(utf8(password)), normalised_utf8: hex(normalised), salt: hex(salt), ops: 3, mem: 64 * 1024 * 1024, hash });
  }
  // The three inputs differ as bytes and NFC alone does not merge the compatibility case.
  assert.equal(new Set(pwhashNfkc.map((c) => c.password_utf8)).size, 3);
  assert.notEqual(pwhashNfkc[2].password.normalize("NFC"), nfkc);
}

const kdf = [];
{
  const key = d(32, "kdf", "key");
  for (const [name, id, context] of [["kdf_auth", 1, "getuAUTH"], ["kdf_unlock", 2, "getuUNLK"]]) {
    kdf.push({ name, key: hex(key), subkey_id: id, context, subkey: hex(sodium.crypto_kdf_derive_from_key(32, id, context, key)) });
  }
}

const generichash = [];
{
  const key = d(32, "generichash", "key");
  for (const [name, input, k, len] of [
    ["hash_empty", "", null, 32],
    ["hash_abc", "abc", null, 32],
    ["hash_keyed_32", "abc", key, 32],
    ["hash_keyed_16", "abc", key, 16],
  ]) {
    generichash.push({ name, input: hex(utf8(input)), key: k && hex(k), length: len, hash: hex(sodium.crypto_generichash(len, utf8(input), k)) });
  }
}

const pad = [];
{
  for (const len of [0, 31, 32, 33]) {
    const name = `pad_${len}`;
    const input = d(len, name, "input");
    const padded = sodium.pad(input, 32);
    assert.deepEqual(sodium.unpad(padded, 32), input);
    pad.push({ name, block: 32, input: hex(input), padded: hex(padded) });
  }
  const invalid = new Uint8Array(32);
  fails(() => sodium.unpad(invalid, 32));
  pad.push({ name: "pad_invalid", block: 32, padded: hex(invalid), fails: true });
}

const out =
  JSON.stringify(
    {
      suite: 1,
      libsodium: sodium.sodium_version_string(),
      generator: "crypto/vectors/generate.mjs",
      aead_xchacha20poly1305_ietf: aead,
      box_seal: boxSeal,
      sign_ed25519: sign,
      pwhash_argon2id13: pwhash,
      pwhash_nfkc: pwhashNfkc,
      kdf_blake2b: kdf,
      generichash_blake2b: generichash,
      pad_iso7816: pad,
    },
    null,
    2,
  ) + "\n";

const file = new URL("v1/primitives.json", import.meta.url);
if (process.argv.includes("--check")) {
  if (readFileSync(file, "utf8") !== out) {
    console.error("crypto/vectors/v1/primitives.json differs from the generator output; run `pnpm --filter @getu/crypto-vectors generate` and review the diff");
    process.exit(1);
  }
  console.log("primitives.json matches the generator");
} else writeFileSync(file, out);
