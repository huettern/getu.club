// Reference generator for `v1/primitives.json`, `v1/keys.json`, `v1/support.json`, `v1/fields.json` and `v1/fields-map.json`; see `docs/adr/0018-libsodium-spike.md`, run it with `pnpm --filter @getu/crypto-vectors generate` (`--check` compares byte for byte).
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

// ---- keys.json: ADR 0020 (spec §4.1, §4.2, §6.2, §6.3, §7); byte layouts are in README.md.
const id16 = (name) => d(16, name, "id");
const uuid = (b) => { const h = hex(b); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const u32 = (n) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n);
const b2b = (...a) => sodium.crypto_generichash(32, cat(...a.map((x) => (typeof x === "string" ? utf8(x) : x))));
const SUITE = Uint8Array.of(1);
const concat = (...a) => cat(...a.map((x) => (typeof x === "string" ? utf8(x) : x)));
const xKeys = (name) => sodium.crypto_box_seed_keypair(d(32, name, "x_seed"));
const sKeys = (name) => sodium.crypto_sign_seed_keypair(d(32, name, "s_seed"));
const aeadSeal = (key, nonce, pt, ad) => concat(nonce, sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(pt, ad, null, nonce, key));
const aeadOpen = (key, blob, ad) => sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, blob.subarray(24), ad, blob.subarray(0, 24), key);
// `crypto_box_seal` by its definition with a fixed ephemeral key (as in primitives.json).
const sealTo = (name, pk, msg) => {
  const eph = sodium.crypto_box_seed_keypair(d(32, name, "eph_seed"));
  const nonce = sodium.crypto_generichash(sodium.crypto_box_NONCEBYTES, cat(eph.publicKey, pk));
  return cat(eph.publicKey, sodium.crypto_box_easy(msg, nonce, pk, eph.privateKey));
};

// §4.2: three passwords through Argon2id (64 MiB), then both subkeys; the NFD form of the second must give the same keys.
const MiB = 1024 * 1024;
const derivations = [];
const roots = {};
{
  const salt = d(16, "keys_pw", "salt");
  const derive = (name, password) => {
    const root = sodium.crypto_pwhash(32, utf8(password.normalize("NFKC")), salt, 3, 64 * MiB, sodium.crypto_pwhash_ALG_ARGON2ID13);
    const auth_key = sodium.crypto_kdf_derive_from_key(32, 1, "getuAUTH", root);
    const unlock_key = sodium.crypto_kdf_derive_from_key(32, 2, "getuUNLK", root);
    roots[name] = unlock_key;
    return { name, password, password_utf8: hex(utf8(password)), normalised_utf8: hex(utf8(password.normalize("NFKC"))), pw_salt: hex(salt), ops: 3, mem: 64 * MiB, root: hex(root), auth_key: hex(auth_key), unlock_key: hex(unlock_key) };
  };
  derivations.push(derive("pw_ascii", "correct horse battery staple"), derive("pw_umlaut_emoji", "Grüezi Turnhalle \u{1F938}"), derive("pw_long", "x".repeat(120)));
  derivations.push({ ...derive("pw_umlaut_emoji_nfd", "Gru\u0308ezi Turnhalle \u{1F938}"), same_as: "pw_umlaut_emoji" });
  derivations.push({ ...derive("pw_umlaut_emoji_compat", "Grüezi\u00A0\uFF34\uFF55\uFF52\uFF4E\uFF48\uFF41\uFF4C\uFF4C\uFF45 \u{1F938}"), same_as: "pw_umlaut_emoji" });
  assert.equal(derivations[3].unlock_key, derivations[1].unlock_key);
  assert.equal(derivations[4].unlock_key, derivations[1].unlock_key);
}

// §4.1: one account with keys, seal_amk, and one amk wrap per unlock method.
const account_id = id16("account");
const ikx = xKeys("account");
const iks = sKeys("account");
const amk = d(32, "account", "amk");
const seal_amk = [];
const account_key = {};
{
  const secrets = concat(SUITE, ikx.privateKey, iks.privateKey.subarray(0, 32));
  const nonce = d(24, "seal_amk", "nonce");
  const ad = concat("getu/v1/account|", account_id);
  const blob = aeadSeal(amk, nonce, secrets, ad);
  assert.deepEqual(aeadOpen(amk, blob, ad), secrets);
  const wrongAd = concat("getu/v1/account|", id16("other"));
  fails(() => aeadOpen(amk, blob, wrongAd));
  const sig = sodium.crypto_sign_detached(concat("getu/v1/pk|", account_id, ikx.publicKey, iks.publicKey), iks.privateKey);
  Object.assign(account_key, { suite: 1, account_id: hex(account_id), ik_x_sk: hex(ikx.privateKey), ik_x_seed: hex(d(32, "account", "x_seed")), ik_s_seed: hex(d(32, "account", "s_seed")), ik_x_pk: hex(ikx.publicKey), ik_s_pk: hex(iks.publicKey), sig: hex(sig) });
  const base = { amk: hex(amk), account_secrets: hex(secrets), nonce: hex(nonce), ad: hex(ad), seal_amk: hex(blob) };
  seal_amk.push({ name: "seal_amk", ...base }, { name: "seal_amk_wrong_ad", ...base, ad: hex(wrongAd), fails: true });
}
const recoverySecret = d(32, "recovery", "secret");
const unlockWraps = [];
for (const [method, method_id, wrapKey, extra] of [
  ["password", new Uint8Array(0), roots.pw_umlaut_emoji, { password: "pw_umlaut_emoji" }],
  ["passkey", d(32, "passkey", "credential_id"), sodium.crypto_kdf_derive_from_key(32, 1, "getuPRF_", d(32, "passkey", "prf_output")), { prf_output: hex(d(32, "passkey", "prf_output")) }],
  ["recovery", new Uint8Array(0), sodium.crypto_kdf_derive_from_key(32, 1, "getuREC_", recoverySecret), { recovery_secret: hex(recoverySecret) }],
]) {
  const nonce = d(24, `unlock_${method}`, "nonce");
  const ad = concat("getu/v1/amk|", account_id, method, method_id);
  const wrapped = concat(SUITE, aeadSeal(wrapKey, nonce, amk, ad));
  assert.deepEqual(aeadOpen(wrapKey, wrapped.subarray(1), ad), amk);
  fails(() => aeadOpen(wrapKey, wrapped.subarray(1), concat("getu/v1/amk|", account_id, "device", method_id)));
  unlockWraps.push({ name: `unlock_${method}`, method, method_id: hex(method_id), ...extra, wrap_key: hex(wrapKey), nonce: hex(nonce), ad: hex(ad), wrapped: hex(wrapped) });
}
{
  const [pw, , rec] = unlockWraps;
  // The password wrap offered as a recovery wrap: the ad binds the method, so it must not open.
  const adRec = concat("getu/v1/amk|", account_id, "recovery");
  fails(() => aeadOpen(sodium.from_hex(pw.wrap_key), sodium.from_hex(pw.wrapped).subarray(1), adRec));
  unlockWraps.push({ name: "unlock_password_as_recovery", method: "recovery", method_id: "", wrap_key: pw.wrap_key, ad: hex(adRec), wrapped: pw.wrapped, fails: true });
  // Suite byte 0x02 is unknown: refused although the rest is a valid wrap.
  unlockWraps.push({ ...rec, name: "unlock_recovery_suite_2", wrapped: hex(concat(Uint8Array.of(2), sodium.from_hex(rec.wrapped).subarray(1))), fails: true });
}

// §6.2: club key wraps, signed by the admin; the club recovery key gets one over the first 16 bytes of crk.pk in place of account_id (ADR 0023).
const club_id = id16("club");
const admin = { id: id16("admin"), x: xKeys("admin"), s: sKeys("admin") };
const member = { id: id16("member"), x: xKeys("member"), s: sKeys("member") };
const crk = xKeys("crk");
// §7: the signing half of a club recovery key follows from its X25519 secret key.
const crkSign = (x) => { const seed = sodium.crypto_kdf_derive_from_key(32, 1, "getuCRK_", x.privateKey); return { seed, s: sodium.crypto_sign_seed_keypair(seed) }; };
const crkS = crkSign(crk);
const rotated = xKeys("member_rotated");
const second = { id: id16("second"), x: xKeys("second"), s: sKeys("second") };
// `recipientId` null is the club recovery key: its row has no account_id and the signature takes crk.pk[0..16] (`signedId` overrides, for the failing case).
const wrapOf = (name, scope, epoch, recipientId, recipient, recipientSeedName, ck, { signer = admin, suite = 1, signedId = recipientId ?? recipient.publicKey.subarray(0, 16) } = {}) => {
  const wrapped = concat(Uint8Array.of(suite), sealTo(name, recipient.publicKey, ck));
  const sigMsg = concat("getu/v1/wrap|", club_id, Uint8Array.of(scope), u32(epoch), signedId, b2b(wrapped));
  const sig = sodium.crypto_sign_detached(sigMsg, signer.s.privateKey);
  assert.ok(sodium.crypto_sign_verify_detached(sig, sigMsg, signer.s.publicKey));
  return { name, club_id: hex(club_id), scope, epoch, account_id: recipientId && hex(recipientId), signed_id: hex(signedId), recipient_x_seed: hex(d(32, recipientSeedName, "x_seed")), recipient_pk: hex(recipient.publicKey), eph_seed: hex(d(32, name, "eph_seed")), ck: hex(ck), wrapped: hex(wrapped), signer_pk: hex(signer.s.publicKey), sig: hex(sig) };
};
const ckPeople = d(32, "ck_people_1", "key");
const clubKeyWraps = [
  // Sealed to the member's current key (entry 5 of the roster below), not the one of entry 4.
  wrapOf("wrap_member", 0x02, 1, member.id, rotated, "member_rotated", ckPeople),
  wrapOf("wrap_recovery_key", 0x02, 1, null, crk, "crk", ckPeople),
  wrapOf("wrap_bk_js", 0x83, 1, admin.id, admin.x, "admin", d(32, "bk_js_1", "key")),
  wrapOf("wrap_epoch_258", 0x02, 258, member.id, rotated, "member_rotated", d(32, "ck_people_258", "key")),
];
{
  const w = clubKeyWraps[0];
  assert.equal(hex(sodium.crypto_box_seal_open(sodium.from_hex(w.wrapped).subarray(1), rotated.publicKey, rotated.privateKey)), w.ck);
  // Same signature with one signed field changed, a signer that is no admin, and an unknown suite byte: all refused.
  const fail = (name, patch) => clubKeyWraps.push({ ...w, ...patch, name, fails: true });
  fail("wrap_wrong_epoch", { epoch: 2 });
  fail("wrap_wrong_scope", { scope: 0x01 });
  fail("wrap_wrong_account_id", { account_id: hex(id16("other")) });
  clubKeyWraps.push({ ...wrapOf("wrap_signed_by_member", 0x02, 1, member.id, rotated, "member_rotated", ckPeople, { signer: member }), fails: true, note: "valid signature, but the signer is a coach in the roster, not a club_admin" });
  clubKeyWraps.push({ ...wrapOf("wrap_recovery_zero_signed", 0x02, 1, null, crk, "crk", ckPeople, { signedId: new Uint8Array(16) }), fails: true, note: "signed over 16 zero bytes (ADR 0021 form), not crk.pk[0..16]" });
  clubKeyWraps.push({ ...wrapOf("wrap_suite_2", 0x02, 1, member.id, rotated, "member_rotated", ckPeople, { suite: 2 }), fails: true });
}

// §6.3: canonical JSON (sorted keys, no spaces; every value here is ASCII, so JSON.stringify matches), a five-entry chain and a fork.
const canon = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const rosterVec = { entries: [] };
let signerVec;
{
  const mkEntry = (seq, prev_hash, kind, who, roles, at, signer, xpk, spk) => {
    const entry = { seq, prev_hash: hex(prev_hash), kind, account_id: uuid(who), roles, at, x_pk: hex(xpk), ...(spk ? { s_pk: hex(spk) } : {}) };
    const canonical = utf8(canon(entry));
    const sig = sodium.crypto_sign_detached(concat("getu/v1/roster|", club_id, canonical), signer.s.privateKey);
    const hash = sodium.crypto_generichash(32, cat(prev_hash, canonical));
    return { entry, canonical: hex(canonical), sig: hex(sig), signer_pk: hex(signer.s.publicKey), hash: hex(hash) };
  };
  const zero32 = new Uint8Array(32);
  const e = rosterVec.entries;
  const add = (...a) => e.push(mkEntry(e.length + 1, e.length ? sodium.from_hex(e[e.length - 1].hash) : zero32, ...a));
  add("member_added", admin.id, ["club_admin"], "2026-01-01T10:00:00Z", admin, admin.x.publicKey, admin.s.publicKey);
  add("recovery_key", new Uint8Array(16), [], "2026-01-01T10:01:00Z", admin, crk.publicKey, crkS.s.publicKey);
  add("member_added", second.id, ["club_admin"], "2026-01-02T09:00:00Z", admin, second.x.publicKey, second.s.publicKey);
  add("member_added", member.id, ["coach"], "2026-01-03T09:00:00Z", second, member.x.publicKey, member.s.publicKey);
  add("key_changed", member.id, ["coach"], "2026-01-04T09:00:00Z", second, rotated.publicKey, member.s.publicKey);
  assert.equal(e[1].entry.account_id, ZERO_UUID);
  // Fork: a second entry 5 on the same head 4; a client that stored head 5 must refuse it.
  const alt = mkEntry(5, sodium.from_hex(e[3].hash), "role_changed", member.id, ["coach", "js_coach"], "2026-01-04T09:00:00Z", admin, member.x.publicKey, member.s.publicKey);
  assert.notEqual(alt.hash, e[4].hash);
  rosterVec.fork = { ...alt, fails: true };
  // Entry 6 would extend the chain, but its signer is a coach.
  rosterVec.entry_6_by_coach = { ...mkEntry(6, sodium.from_hex(e[4].hash), "member_added", id16("newcomer"), ["coach"], "2026-01-05T09:00:00Z", member, xKeys("newcomer").publicKey, sKeys("newcomer").publicKey), fails: true };
  for (const x of e) assert.ok(sodium.crypto_sign_verify_detached(sodium.from_hex(x.sig), concat("getu/v1/roster|", club_id, sodium.from_hex(x.canonical)), sodium.from_hex(x.signer_pk)));
  // Own-key cases, each its own chain from a founder: `own` lists keys a device may hold and whether the replayed roster lists them for the account now.
  const fresh = (...a) => { const l = []; const add = (...b) => l.push(mkEntry(l.length + 1, l.length ? sodium.from_hex(l[l.length - 1].hash) : zero32, ...b)); a.forEach((x) => add(...x)); return l; };
  const own = (who, k, is) => ({ account_id: uuid(who), x_pk: hex(k.x), s_pk: hex(k.s), own: is });
  const mNew = { x: xKeys("member_new").publicKey, s: sKeys("member_new").publicKey };
  const mOld = { x: member.x.publicKey, s: member.s.publicKey }, aKeys = { x: admin.x.publicKey, s: admin.s.publicKey };
  const two = fresh(["member_added", admin.id, ["club_admin", "coach"], "2026-01-01T10:00:00Z", admin, aKeys.x, aKeys.s]);
  const rc = fresh(["member_added", admin.id, ["club_admin"], "2026-01-01T10:00:00Z", admin, aKeys.x, aKeys.s], ["member_added", member.id, ["coach"], "2026-01-02T09:00:00Z", admin, mOld.x, mOld.s], ["role_changed", member.id, ["coach", "js_coach"], "2026-01-03T09:00:00Z", admin, mNew.x, mNew.s]);
  // ADR 0021 decision 1: wrap signers on a chain of their own: founder, a second admin, a coach; then the second admin loses club_admin and changes key.
  const sNew = { s: sKeys("second_new") };
  const sg = fresh(
    ["member_added", admin.id, ["club_admin"], "2026-01-01T10:00:00Z", admin, aKeys.x, aKeys.s],
    ["member_added", second.id, ["club_admin"], "2026-01-02T09:00:00Z", admin, second.x.publicKey, second.s.publicKey],
    ["member_added", member.id, ["coach"], "2026-01-03T09:00:00Z", admin, mOld.x, mOld.s],
    ["role_changed", second.id, ["coach"], "2026-01-04T09:00:00Z", admin, second.x.publicKey, second.s.publicKey],
    ["key_changed", second.id, ["coach"], "2026-01-05T09:00:00Z", admin, xKeys("second_new").publicKey, sNew.s.publicKey],
  );
  // The rule: the current epoch needs a current club admin signing with the current key; an older epoch or scope 131 needs any s_pk an entry listing club_admin gave the signer.
  const adminKeys = (who) => sg.filter((x) => x.entry.account_id === uuid(who) && x.entry.roles.includes("club_admin")).map((x) => x.entry.s_pk);
  const latest = new Map(sg.map((x) => [x.entry.account_id, x.entry]));
  const isAdminNow = (who, spk) => { const l = latest.get(uuid(who)); return l?.kind !== "member_removed" && l?.roles.includes("club_admin") && l.s_pk === spk; };
  // Spec §6.2: scopes 1 to 3 below the current epoch and 131 take the second rule; at or above the current epoch (current_epoch 0: the scope is not listed) the first; any other scope is refused.
  const first = (who, spk) => !!isAdminNow(who, spk);
  const second_ = (who, spk) => adminKeys(who).includes(spk);
  const opens = (who, spk, scope, epoch, cur) => scope === 131 ? second_(who, spk) : ![1, 2, 3].includes(scope) ? false : epoch < cur ? second_(who, spk) : first(who, spk);
  const skip = (who, spk, scope, epoch, cur) => [1, 2, 3].includes(scope) && cur > 0 && epoch === cur && !first(who, spk) && second_(who, spk);
  const sc = (name, signerId, signer, scope, epoch, cur = 2) => {
    const w = wrapOf(`signer_${name}`, scope, epoch, member.id, member.x, "member", d(32, `ck_signer_${name}`, "key"), { signer });
    const o = !!opens(signerId, w.signer_pk, scope, epoch, cur);
    return { ...w, signer_account_id: uuid(signerId), current_epoch: cur, opens: o, skip_warning: skip(signerId, w.signer_pk, scope, epoch, cur), ...(o ? {} : { fails: true }) };
  };
  signerVec = {
    club_id: hex(club_id), entries: sg, head: sg[4].hash,
    cases: [
      sc("founder_current_epoch", admin.id, admin, 0x02, 2),
      sc("former_admin_older_epoch", second.id, second, 0x02, 1),
      sc("former_admin_bk_js", second.id, second, 0x83, 1, 1),
      sc("former_admin_current_epoch", second.id, second, 0x02, 2),
      sc("former_admin_above_current", second.id, second, 0x02, 3),
      sc("former_admin_new_key_older_epoch", second.id, sNew, 0x02, 1),
      sc("former_admin_new_key_bk_js", second.id, sNew, 0x83, 1, 1),
      sc("founder_above_current", admin.id, admin, 0x02, 3),
      sc("founder_scope_not_listed", admin.id, admin, 0x03, 1, 0),
      sc("founder_scope_4", admin.id, admin, 0x04, 1, 1),
      sc("coach_older_epoch", member.id, member, 0x02, 1),
    ],
  };
  assert.deepEqual(signerVec.cases.map((c) => c.skip_warning), signerVec.cases.map((c) => c.name === "signer_former_admin_current_epoch"));
  assert.deepEqual(signerVec.cases.map((c) => c.opens), [true, true, true, false, false, false, false, true, true, false, false]);
  rosterVec.cases = [
    { name: "founder_two_roles", entries: two, head: two[0].hash, own: [own(admin.id, aKeys, true)] },
    { name: "role_changed_new_keys", entries: rc, head: rc[2].hash, own: [own(member.id, mOld, false), own(member.id, mNew, true), own(admin.id, aKeys, true)] },
  ];
  // Spec §6.3, release with the club sheet (ADR 0028): the one entry `crk_s` may sign, and chains whose last entry must be refused.
  const founder = ["member_added", admin.id, ["club_admin"], "2026-01-01T10:00:00Z", admin, aKeys.x, aKeys.s];
  const recovery = (signer, xk, spk) => ["recovery_key", new Uint8Array(16), [], "2026-01-01T10:01:00Z", signer, xk, spk];
  const base = [
    founder,
    recovery(admin, crk.publicKey, crkS.s.publicKey),
    ["member_added", member.id, ["coach"], "2026-01-02T09:00:00Z", admin, mOld.x, mOld.s],
    ["member_added", second.id, ["club_admin"], "2026-01-03T09:00:00Z", admin, second.x.publicKey, second.s.publicKey],
  ];
  const founderNew = { x: xKeys("admin_new"), s: sKeys("admin_new") };
  const fNew = { x: founderNew.x.publicKey, s: founderNew.s.publicKey };
  const at = "2026-01-05T09:00:00Z";
  const release = (who, roles, k, signer = crkS) => ["key_changed", who, roles, at, signer, k.x, k.s];
  const newcomer = { x: xKeys("newcomer").publicKey, s: sKeys("newcomer").publicKey };
  const added = (signer) => ["member_added", id16("newcomer"), ["coach"], "2026-01-06T09:00:00Z", signer, newcomer.x, newcomer.s];
  const rel = fresh(...base, release(admin.id, ["club_admin"], fNew), added(founderNew));
  rosterVec.cases.push({ name: "sheet_release", entries: rel, head: rel.at(-1).hash, own: [own(admin.id, aKeys, false), own(admin.id, fNew, true)] });
  const refuse = (name, ...list) => ({ name, entries: fresh(...list), fails: true });
  const secondNew = { x: xKeys("second_new").publicKey, s: sKeys("second_new").publicKey };
  const memberKeys = { x: xKeys("member_new").publicKey, s: sKeys("member_new").publicKey };
  const crk2 = xKeys("crk_replaced");
  // Stored clubs have `recovery_key` entries without `s_pk`: valid, but nothing is released while the latest one has none.
  const oldRecovery = recovery(admin, crk2.publicKey);
  const old = fresh(founder, oldRecovery, recovery(admin, crk.publicKey, crkS.s.publicKey), release(admin.id, ["club_admin"], fNew));
  rosterVec.cases.push({ name: "old_recovery_key", entries: old, head: old.at(-1).hash, own: [own(admin.id, aKeys, false), own(admin.id, fNew, true)] });
  rosterVec.refused = [
    refuse("member_added_by_crk", ...base, added(crkS)),
    refuse("role_changed_by_crk", ...base, ["role_changed", member.id, ["coach", "js_coach"], at, crkS, mOld.x, mOld.s]),
    refuse("member_removed_by_crk", ...base, ["member_removed", member.id, [], at, crkS, mOld.x, mOld.s]),
    refuse("recovery_key_by_crk", ...base, recovery(crkS, crk2.publicKey, crkSign(crk2).s.publicKey)),
    refuse("key_changed_coach_by_crk", ...base, release(member.id, ["coach"], memberKeys)),
    // The removal keeps the role here, so only the removal can refuse the release.
    refuse("key_changed_removed_admin_by_crk", ...base, ["member_removed", second.id, ["club_admin"], at, admin, second.x.publicKey, second.s.publicKey], release(second.id, ["club_admin"], secondNew)),
    refuse("key_changed_demoted_admin_by_crk", ...base, ["role_changed", second.id, ["coach"], at, admin, second.x.publicKey, second.s.publicKey], release(second.id, ["coach"], secondNew)),
    refuse("key_changed_changed_roles_by_crk", ...base, release(admin.id, ["club_admin", "js_coach"], fNew)),
    refuse("key_changed_by_replaced_crk", ...base, recovery(admin, crk2.publicKey, crkSign(crk2).s.publicKey), release(admin.id, ["club_admin"], fNew)),
    refuse("release_after_old_recovery_key", founder, recovery(admin, crk.publicKey), release(admin.id, ["club_admin"], fNew)),
    refuse("release_by_crk_before_old_recovery_key", founder, recovery(admin, crk.publicKey, crkS.s.publicKey), oldRecovery, release(admin.id, ["club_admin"], fNew)),
  ];
  Object.assign(rosterVec, { club_id: hex(club_id), first_prev_hash: hex(zero32), head: e[4].hash, signers: { admin: hex(admin.s.publicKey), second: hex(second.s.publicKey) } });
}

// §7: recovery sheet = 52 Crockford base32 characters of the 32 bytes (4 zero pad bits) + 2 checksum characters (first 10 bits of BLAKE2b-256("getu/v1/recovery-sheet|" || secret)).
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const b32 = (bits) => { let s = ""; for (let i = 0; i < bits.length; i += 5) s += CROCKFORD[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)]; return s; };
const bitsOf = (b) => [...b].map((x) => x.toString(2).padStart(8, "0")).join("");
const sheetOf = (secret) => {
  const body = b32(bitsOf(secret));
  const check = b32(bitsOf(b2b("getu/v1/recovery-sheet|", secret)).slice(0, 10));
  assert.equal(body.length, 52);
  return { body, check, text: `${body.match(/.{4}/g).join("-")}-${check}` };
};
const sheets = [];
for (const [name, secret] of [["sheet_random", recoverySecret], ["sheet_zero", new Uint8Array(32)]]) {
  const s = sheetOf(secret);
  sheets.push({ name, recovery_secret: hex(secret), body: s.body, checksum: s.check, text: s.text });
}
// Decoding accepts lower case and I, L, O as 1, 1, 0 (the first 1 is typed as i), ignores hyphens and spaces; a wrong checksum is rejected.
assert.ok(sheets[0].text.includes("1"));
sheets.push({ name: "sheet_typed", text: sheets[0].text.toLowerCase().replaceAll("-", " ").replace("1", "i").replace(/1/g, "l").replace(/0/g, "o"), normalised: sheets[0].text, recovery_secret: sheets[0].recovery_secret });
sheets.push({ name: "sheet_bad_checksum", text: sheets[0].text.slice(0, -1) + CROCKFORD[(CROCKFORD.indexOf(sheets[0].text.at(-1)) + 1) % 32], fails: true });
{
  // The last body character holds 1 data bit and 4 pad bits; a sheet with a pad bit set is refused although its checksum is that of the secret.
  const body = sheets[0].body;
  const bad = body.slice(0, -1) + CROCKFORD[CROCKFORD.indexOf(body.at(-1)) | 1];
  assert.notEqual(bad, body);
  sheets.push({ name: "sheet_nonzero_pad", text: `${bad.match(/.{4}/g).join("-")}-${sheets[0].checksum}`, fails: true });
}

// §7 + spec change 4: platform escrow of crk.sk and its signature by the club admin.
const escrow = [];
{
  const escrowKp = sodium.crypto_box_seed_keypair(d(32, "escrow", "x_seed"));
  const sealed = concat(SUITE, sealTo("escrow", escrowKp.publicKey, crk.privateKey));
  const msg = (club) => concat("getu/v1/escrow|", club, b2b(sealed));
  const sig = sodium.crypto_sign_detached(msg(club_id), admin.s.privateKey);
  assert.equal(hex(sodium.crypto_box_seal_open(sealed.subarray(1), escrowKp.publicKey, escrowKp.privateKey)), hex(crk.privateKey));
  assert.ok(sodium.crypto_sign_verify_detached(sig, msg(club_id), admin.s.publicKey));
  const other = id16("other_club");
  assert.ok(!sodium.crypto_sign_verify_detached(sig, msg(other), admin.s.publicKey));
  const c = { name: "escrow", club_id: hex(club_id), test_escrow_x_seed: hex(d(32, "escrow", "x_seed")), test_escrow_pk: hex(escrowKp.publicKey), crk_seed: hex(d(32, "crk", "x_seed")), crk_sk: hex(crk.privateKey), eph_seed: hex(d(32, "escrow", "eph_seed")), sealed_crk: hex(sealed), signer_pk: hex(admin.s.publicKey), sig: hex(sig) };
  escrow.push(c, { ...c, name: "escrow_wrong_club", club_id: hex(other), fails: true });
}

// ---- fields.json + fields-map.json: ADR 0020 (spec §5, §5.1, §12; decision 4 «fixed names»).
// Scope 1 club, 2 people, 3 js; the value kinds are `text`, `id_list`, `assignees` and `text_bidx` (text plus a blind index).
const fieldMap = [
  [1, "training", "name", "text"], [1, "training_group", "name", "text"], [1, "training_group", "level", "text"], [1, "facility", "name", "text"],
  [1, "calendar_entry", "label", "text"], [1, "packet_getu_element_hint", "body", "text"], [1, "packet_getu_element_list", "name", "text"], [1, "packet_getu_element_list_item", "note", "text"],
  [1, "contest", "name", "text"],
  [2, "person", "first_name", "text"], [2, "person", "last_name", "text"], [2, "person", "coach_function", "text"], [2, "attendance_group", "present", "id_list"],
  [2, "attendance_leader", "function", "text"], [2, "js_course_function", "function", "text"], [2, "packet_getu_element_list", "assignees", "assignees"],
  [2, "contest_entry", "category", "text"], [2, "contest_score", "value", "text"],
  [3, "person", "js_number", "text_bidx"], [3, "js_course", "name", "text"], [3, "js_course", "nds_number", "text"], [3, "js_course", "place", "text"], [3, "setting", "value", "text"],
].map(([scope, table, column, value]) => ({ scope, table, column, sealed_column: `${column}_ct`, value, ...(value === "text_bidx" ? { bidx_column: `${column}_bidx` } : {}), ...(table === "setting" ? { only_key: "payRates" } : {}) }));

const fieldAd = (club, table, row, column, scope, epoch) => concat("getu/v1/field|", club, table, "|", row, "|", column, "|", Uint8Array.of(scope), u32(epoch));
const fieldCase = (name, { scope, table, column, epoch = 1, value, club = "club", row = name, adTable = table, adColumn = column, adClub = club, adRow = row, adScope = scope, adEpoch = epoch, sealedAs = name, fails = false, ...extra }) => {
  const key = d(32, `field_key_${scope}_${epoch}`, "key");
  const nonce = d(24, sealedAs, "nonce");
  const rowId = id16(`row_${row}`);
  const clubId = id16(`club_${club}`);
  // §5: block 64 for any value over 200 UTF-8 bytes; the reader picks it from the padded length (over 224 bytes: 64).
  const block = utf8(value).length > 200 ? 64 : 32;
  const pt = sodium.pad(utf8(value), block);
  assert.equal(block, pt.length > 224 ? 64 : 32);
  const goodAd = fieldAd(clubId, table, rowId, column, scope, epoch);
  const envelope = concat(Uint8Array.of(1, scope), u32(epoch), aeadSeal(key, nonce, pt, goodAd));
  assert.equal(envelope.length, 30 + pt.length + 16);
  assert.deepEqual(sodium.unpad(aeadOpen(key, envelope.subarray(6), goodAd), block), utf8(value));
  const ad = fieldAd(id16(`club_${adClub}`), adTable, id16(`row_${adRow}`), adColumn, adScope, adEpoch);
  if (fails) fails_(() => aeadOpen(key, envelope.subarray(6), ad));
  else assert.deepEqual(ad, goodAd);
  return { name, scope, epoch, club_id: hex(id16(`club_${adClub}`)), table: adTable, row_id: hex(id16(`row_${adRow}`)), column: adColumn, ad_scope: adScope, ad_epoch: adEpoch, value, value_utf8: hex(utf8(value)), block, key: hex(key), nonce: hex(nonce), ad: hex(ad), envelope: hex(envelope), ...(fails ? { fails: true } : {}), ...extra };
};
const fails_ = fails;
const ascii = (n, c = "a") => c.repeat(n);
const envelopes = [];
// Padding edges (spec §5): 0, 31, 32, 33 bytes at block 32; 200 bytes is the last at block 32, 201 the first at block 64.
for (const len of [0, 31, 32, 33]) envelopes.push(fieldCase(`env_club_${len}`, { scope: 1, table: "training", column: "name", value: ascii(len) }));
envelopes.push(fieldCase("env_club_200_block32", { scope: 1, table: "packet_getu_element_hint", column: "body", value: ascii(200) }));
envelopes.push(fieldCase("env_club_201_block64", { scope: 1, table: "packet_getu_element_hint", column: "body", value: ascii(201) }));
envelopes.push(fieldCase("env_people_utf8", { scope: 2, table: "person", column: "first_name", value: "Zoë Müller \u{1F938}" }));
envelopes.push(fieldCase("env_people_epoch_258", { scope: 2, table: "person", column: "last_name", epoch: 258, value: "Meier" }));
envelopes.push(fieldCase("env_js_32", { scope: 3, table: "js_course", column: "name", value: ascii(32, "j") }));
envelopes.push(fieldCase("env_js_33", { scope: 3, table: "js_course", column: "place", epoch: 2, value: ascii(33, "j") }));
// Wrong ad: the ciphertext is moved to another row, column, table, club, scope or epoch.
const base = { scope: 2, table: "person", column: "first_name", value: "Lea", row: "env_move" };
envelopes.push(fieldCase("env_ad_ok", base));
for (const [name, patch] of [["wrong_row", { adRow: "other" }], ["wrong_column", { adColumn: "last_name" }], ["wrong_table", { adTable: "attendance_leader" }], ["wrong_club", { adClub: "other" }], ["wrong_scope", { adScope: 3 }], ["wrong_epoch", { adEpoch: 2 }]]) {
  envelopes.push(fieldCase(`env_ad_${name}`, { ...base, ...patch, sealedAs: "env_ad_ok", fails: true }));
}
// A rename after first sealing: the ad keeps the fixed names, so the envelope opens; the live names would not (spec §5, `table` and `column`).
const rename = [
  fieldCase("rename_fixed_names", { scope: 1, table: "training", column: "name", value: "Montagstraining", row: "rename", live_table: "session", live_column: "title" }),
  fieldCase("rename_live_names", { scope: 1, table: "training", column: "name", value: "Montagstraining", row: "rename", adTable: "session", adColumn: "title", sealedAs: "rename_fixed_names", fails: true, live_table: "session", live_column: "title" }),
];

// §5.1: BLAKE2b-256(key = bk_js, digits), digits = NFKC, then ASCII 0-9 only, leading zeros kept; empty is refused.
const bkJs = d(32, "bk_js_1", "key");
const digits = (v) => v.normalize("NFKC").replace(/[^0-9]/g, "");
const blind = [];
for (const [name, input] of [
  ["bidx_plain", "123456"], ["bidx_spaces_dashes", "12 34-56"], ["bidx_fullwidth", "\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16"], ["bidx_superscript", "1\u00B22\u00B3"],
  ["bidx_leading_zeros", "000123"], ["bidx_no_zeros", "123"], ["bidx_arabic_indic_dropped", "\u0661\u0662\u0663456"], ["bidx_letters_dropped", "J+S 12\u00A034"],
]) {
  const normalised = utf8(digits(input));
  assert.ok(normalised.length > 0);
  blind.push({ name, bk_js: hex(bkJs), input, input_utf8: hex(utf8(input)), normalised: hex(normalised), bidx: hex(sodium.crypto_generichash(32, normalised, bkJs)) });
}
const bidx = (n) => blind.find((c) => c.name === n).bidx;
assert.equal(bidx("bidx_plain"), bidx("bidx_spaces_dashes"));
assert.equal(bidx("bidx_plain"), bidx("bidx_fullwidth"));
assert.notEqual(bidx("bidx_leading_zeros"), bidx("bidx_no_zeros"));
assert.equal(blind.find((c) => c.name === "bidx_arabic_indic_dropped").normalised, hex(utf8("456")));
// Empty after normalisation: no index, the client refuses the value.
for (const [name, input] of [["bidx_empty", ""], ["bidx_no_digits", "abc \u0663"]]) {
  assert.equal(digits(input), "");
  blind.push({ name, bk_js: hex(bkJs), input, input_utf8: hex(utf8(input)), fails: true });
}

// §5 list fields: canonical JSON of lowercase hyphenated uuids, sorted, no duplicates; a client refuses anything else after opening and never writes it.
const ids = [1, 2, 3].map((i) => uuid(id16(`person_${i}`))).sort();
const groups = [1, 2].map((i) => uuid(id16(`group_${i}`))).sort();
const lists = [];
const listCase = (name, scope, table, column, plaintext, extra = {}) => lists.push({ ...fieldCase(`list_${name}`, { scope, table, column, value: plaintext }), canonical: plaintext, ...extra });
listCase("present", 2, "attendance_group", "present", JSON.stringify(ids));
listCase("present_empty", 2, "attendance_group", "present", "[]");
listCase("assignees", 2, "packet_getu_element_list", "assignees", JSON.stringify({ groups, people: ids }));
for (const [name, plaintext] of [
  ["unsorted", JSON.stringify([...ids].reverse())],
  ["duplicate", JSON.stringify([ids[0], ids[0], ids[1]])],
  ["uppercase", JSON.stringify(ids.map((x) => x.toUpperCase()))],
  ["no_hyphens", JSON.stringify(ids.map((x) => x.replaceAll("-", "")))],
  ["whitespace", JSON.stringify(ids).replaceAll(",", ", ")],
  ["assignees_key_order", `{"people":${JSON.stringify(ids)},"groups":${JSON.stringify(groups)}}`],
]) {
  const assignees = name === "assignees_key_order";
  const l = fieldCase(`list_bad_${name}`, assignees ? { scope: 2, table: "packet_getu_element_list", column: "assignees", value: plaintext } : { scope: 2, table: "attendance_group", column: "present", value: plaintext });
  lists.push({ ...l, fails: true, fails_after_open: true });
}

// Refused by every client (spec §5, opening): an unknown suite or a header scope other than the field's before opening; a plaintext sodium_unpad rejects after opening.
const okCase = envelopes.find((c) => c.name === "env_ad_ok");
const header = (name, i, b) => { const e = sodium.from_hex(okCase.envelope); e[i] = b; return { ...okCase, name, envelope: hex(e), fails: true, refuse_before_open: true }; };
const refuse = [header("refuse_suite_2", 0, 2), header("refuse_scope_not_field", 1, 3)];
{
  const key = d(32, "field_key_2_1", "key");
  const nonce = d(24, "refuse_no_padding", "nonce");
  const clubId = id16("club_club");
  const rowId = id16("row_refuse_no_padding");
  const ad = fieldAd(clubId, "person", rowId, "first_name", 2, 1);
  const raw = utf8(ascii(32));
  const envelope = concat(Uint8Array.of(1, 2), u32(1), aeadSeal(key, nonce, raw, ad));
  fails_(() => sodium.unpad(aeadOpen(key, envelope.subarray(6), ad), 32));
  refuse.push({ name: "refuse_no_padding", scope: 2, epoch: 1, club_id: hex(clubId), table: "person", row_id: hex(rowId), column: "first_name", ad_scope: 2, ad_epoch: 1, plaintext: hex(raw), block: 32, key: hex(key), nonce: hex(nonce), ad: hex(ad), envelope: hex(envelope), fails: true, fails_after_open: true });
}
// No (key, nonce) pair seals two different plaintexts: under one key and nonce the ciphertext without its tag differs exactly when the plaintext does.
{
  const seen = new Map();
  for (const c of [...envelopes, ...rename, ...lists, ...refuse]) {
    const body = c.envelope.slice(60, -32);
    assert.equal(seen.get(c.key + c.nonce) ?? body, body, c.name);
    seen.set(c.key + c.nonce, body);
  }
}

const fieldFiles = {
  "v1/fields.json": { suite: 1, libsodium: sodium.sodium_version_string(), generator: "crypto/vectors/generate.mjs", envelope: envelopes, rename, blind_index: blind, list: lists, refuse },
  "v1/fields-map.json": { fields: fieldMap },
};

// ---- support.json: ADR 0024 (spec §9): grant, grant wraps, grant and access log chains, pruning anchor, sealed feedback.
const support = {};
{
  // Canonical JSON with sorted keys at every depth (a grant is nested inside its log entry); values are strings, integers, arrays and null.
  const canonDeep = (o) => (Array.isArray(o) ? `[${o.map(canonDeep).join(",")}]` : o && typeof o === "object" ? `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonDeep(o[k])}`).join(",")}}` : JSON.stringify(o));
  const sup = xKeys("support");
  const grantOf = (name, scopes, until, reason) => ({ grant_id: uuid(id16(name)), scopes, until, reason, support_pk: hex(sup.publicKey) });
  const signGrant = (g, signer = admin) => hex(sodium.crypto_sign_detached(concat("getu/v1/grant|", club_id, canonDeep(g)), signer.s.privateKey));
  const verifyGrant = (g, sig, pk) => sodium.crypto_sign_verify_detached(sodium.from_hex(sig), concat("getu/v1/grant|", club_id, canonDeep(g)), pk);
  const g1 = grantOf("grant_1", [1, 2], "2026-03-02T10:00:00Z", "Anleitung für die Mitgliederliste");
  const sig1 = signGrant(g1);
  assert.ok(verifyGrant(g1, sig1, admin.s.publicKey));
  const grant = { name: "grant", club_id: hex(club_id), signer_pk: hex(admin.s.publicKey), grant: g1, canonical: hex(utf8(canonDeep(g1))), sig: sig1 };
  support.grant = [
    grant,
    // Same signature, one signed field changed, or a signer that is another key: refused.
    ...[["grant_wrong_reason", { ...g1, reason: "Anderer Grund" }], ["grant_wrong_until", { ...g1, until: "2026-03-09T10:00:00Z" }]].map(([name, g]) => {
      assert.ok(!verifyGrant(g, sig1, admin.s.publicKey));
      return { ...grant, name, grant: g, canonical: hex(utf8(canonDeep(g))), fails: true };
    }),
    (() => { assert.ok(!verifyGrant(g1, sig1, member.s.publicKey)); return { ...grant, name: "grant_wrong_signer", signer_pk: hex(member.s.publicKey), fails: true }; })(),
  ];

  // Wraps to the support key (§9): one per scope at its current epoch, own context string; scope 131 is never wrapped.
  const wrapSig = (gid, scope, epoch, wrapped, signer = admin) => sodium.crypto_sign_detached(concat("getu/v1/grant-wrap|", club_id, gid, Uint8Array.of(scope), u32(epoch), b2b(wrapped)), signer.s.privateKey);
  const gid1 = id16("grant_1");
  const wrapCase = (name, scope, epoch, ck) => {
    const wrapped = concat(SUITE, sealTo(name, sup.publicKey, ck));
    assert.equal(wrapped.length, 81);
    assert.deepEqual(sodium.crypto_box_seal_open(wrapped.subarray(1), sup.publicKey, sup.privateKey), ck);
    const sig = wrapSig(gid1, scope, epoch, wrapped);
    return { name, club_id: hex(club_id), grant_id: uuid(gid1), scope, epoch, support_x_pk: hex(sup.publicKey), support_x_sk: hex(sup.privateKey), eph_seed: hex(d(32, name, "eph_seed")), ck: hex(ck), wrapped: hex(wrapped), signer_pk: hex(admin.s.publicKey), sig: hex(sig) };
  };
  const w1 = wrapCase("grant_wrap_scope_1", 1, 1, d(32, "ck_club_1", "key"));
  const w2 = wrapCase("grant_wrap_scope_2", 2, 258, d(32, "ck_people_258", "key"));
  const wFail = (name, base, patch, note) => ({ ...base, ...patch, name, fails: true, note });
  // A grant wrap's signature must not pass as a member wrap (§6.2 context), and scope 131 must be refused although its signature verifies.
  const asMember = concat("getu/v1/wrap|", club_id, Uint8Array.of(2), u32(258), gid1, b2b(sodium.from_hex(w2.wrapped)));
  assert.ok(!sodium.crypto_sign_verify_detached(sodium.from_hex(w2.sig), asMember, admin.s.publicKey));
  const w131 = wrapCase("grant_wrap_scope_131_refused", 131, 1, d(32, "bk_js_1", "key"));
  support.grant_wrap = [
    w1, w2,
    wFail("grant_wrap_wrong_epoch", w2, { epoch: 259 }, "epoch changed under the same sig"),
    wFail("grant_wrap_wrong_scope", w2, { scope: 1 }, "scope changed under the same sig"),
    wFail("grant_wrap_wrong_grant", w2, { grant_id: uuid(id16("grant_2")) }, "grant_id changed under the same sig"),
    wFail("grant_wrap_as_member_wrap", w2, { member_context_message: hex(asMember) }, "valid grant-wrap signature, offered as a member wrap (context getu/v1/wrap|, signed_id = grant_id): the sig does not verify over member_context_message"),
    { ...w131, fails: true, note: "scope 131 (bk_js) is never wrapped to support; the signature verifies, the client refuses the scope" },
  ];

  // §9 / ADR 0024 decision 3: hash chain per club and log, hash = BLAKE2b-256(prev_hash || canonical entry), first prev_hash 32 zero bytes.
  const chain = (specs) => {
    const rows = [];
    for (const spec of specs) {
      const prev = rows.length ? sodium.from_hex(rows[rows.length - 1].hash) : new Uint8Array(32);
      const entry = { seq: rows.length + 1, prev_hash: hex(prev), ...spec };
      const canonical = utf8(canonDeep(entry));
      rows.push({ entry, canonical: hex(canonical), hash: hex(sodium.crypto_generichash(32, cat(prev, canonical))) });
    }
    return rows;
  };
  const g2 = grantOf("grant_2", [3], "2026-03-04T12:00:00Z", "J+S-Export prüfen");
  const g3 = grantOf("grant_3", [1], "2026-03-08T09:00:00Z", "Plan prüfen");
  const sigs = { g1: sig1, g2: signGrant(g2, second), g3: signGrant(g3) };
  const A = uuid(admin.id), B = uuid(second.id);
  const grantLog = chain([
    { kind: "grant", grant_id: g1.grant_id, account_id: A, at: "2026-03-01T10:00:00Z", grant: g1, sig: sigs.g1 },
    { kind: "grant", grant_id: g2.grant_id, account_id: B, at: "2026-03-01T12:00:00Z", grant: g2, sig: sigs.g2 },
    { kind: "end", grant_id: g1.grant_id, account_id: A, at: "2026-03-01T15:00:00Z" },
    { kind: "end", grant_id: g2.grant_id, account_id: null, at: "2026-03-04T12:00:00Z" },
    { kind: "grant", grant_id: g3.grant_id, account_id: A, at: "2026-03-07T09:00:00Z", grant: g3, sig: sigs.g3 },
  ]);
  // A grant row's nested object is the signed text: canonical(grant) verifies under the granting admin's key.
  assert.ok(verifyGrant(g2, sigs.g2, second.s.publicKey) && verifyGrant(g3, sigs.g3, admin.s.publicKey));
  const personId = uuid(id16("person_1"));
  const rowOf = (at, method, route, params, query, status, rows) => ({ grant_id: g1.grant_id, account_id: uuid(id16("support_person")), account_name: "Support Eins", at, method, route, params, query, status, rows });
  const accessLog = chain([
    rowOf("2026-03-01T10:05:00.123Z", "GET", "/persons", {}, ["limit", "offset"], 200, 25),
    rowOf("2026-03-01T10:05:07.004Z", "GET", "/persons/:personId", { personId }, [], 200, 1),
    rowOf("2026-03-01T10:06:00.000Z", "POST", "/persons", {}, [], 403, 0),
    rowOf("2026-03-01T10:07:30.999Z", "GET", "/persons/:personId/notes", { personId }, ["limit"], 200, 0),
    rowOf("2026-03-01T10:08:00.500Z", "GET", "/trainings/:trainingId", { trainingId: uuid(id16("training_1")) }, [], 404, 0),
  ]);
  // After pruning entries 1 and 2 the anchor holds seq and hash of entry 2; entry 3's prev_hash must equal it. `anchor_wrong_hash` (another hash) fails.
  const prune = (rows) => {
    const anchor = { seq: 2, hash: rows[1].hash };
    const rest = rows.slice(2);
    assert.equal(rest[0].entry.prev_hash, anchor.hash);
    return { anchor, entries: rest, anchor_wrong_hash: { ...anchor, hash: hex(b2b("forged")), fails: true } };
  };
  // Fork: a second entry 4 on head 3 with other content; a client that stored head 4 refuses it.
  const fork = (rows, alt) => ({ ...chain([...rows.slice(0, 3).map((r) => { const { seq, prev_hash, ...spec } = r.entry; return spec; }), alt])[3], fails: true });
  support.grant_log = { entries: grantLog, pruned: prune(grantLog), fork: fork(grantLog, { kind: "end", grant_id: g1.grant_id, account_id: B, at: "2026-03-01T15:00:00Z" }) };
  support.access_log = { entries: accessLog, pruned: prune(accessLog), fork: fork(accessLog, rowOf("2026-03-01T10:07:31.000Z", "GET", "/groups", {}, [], 200, 3)) };
  for (const log of [support.grant_log, support.access_log]) assert.notEqual(log.fork.hash, log.entries[3].hash);

  // ADR 0024 decision 5: feedback sealed to its own key pair; `0x01 || crypto_box_seal(utf8(text), feedback_pk)`, 49 bytes overhead.
  const fb = xKeys("feedback");
  const sealCase = (name, msg, extra) => {
    const sealed = concat(SUITE, sealTo(name, fb.publicKey, msg));
    assert.equal(sealed.length, msg.length + 49);
    assert.deepEqual(sodium.crypto_box_seal_open(sealed.subarray(1), fb.publicKey, fb.privateKey), msg);
    return { name, feedback_x_pk: hex(fb.publicKey), feedback_x_sk: hex(fb.privateKey), eph_seed: hex(d(32, name, "eph_seed")), ...extra, plaintext: hex(msg), sealed: hex(sealed) };
  };
  const wrongFb = xKeys("feedback_wrong");
  const text = sealCase("feedback_text", utf8("Der Plan zeigt Montag zweimal. Grüsse \u{1F44B}"), { text: "Der Plan zeigt Montag zweimal. Grüsse \u{1F44B}" });
  fails(() => sodium.crypto_box_seal_open(sodium.from_hex(text.sealed).subarray(1), wrongFb.publicKey, wrongFb.privateKey));
  support.feedback = [
    text,
    sealCase("feedback_screenshot", cat(...[0, 1, 2, 3, 4].map((i) => d(60, "feedback_screenshot", `image${i}`))), { type: "image/png" }),
    { ...text, name: "feedback_wrong_key", feedback_x_pk: hex(wrongFb.publicKey), feedback_x_sk: hex(wrongFb.privateKey), fails: true },
  ];
}

const files = {
  "v1/primitives.json": {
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
  "v1/support.json": { suite: 1, libsodium: sodium.sodium_version_string(), generator: "crypto/vectors/generate.mjs", ...support },
  "v1/keys.json": {
    suite: 1,
    libsodium: sodium.sodium_version_string(),
    generator: "crypto/vectors/generate.mjs",
    password_derivation: derivations,
    account_key: account_key,
    seal_amk: seal_amk,
    account_unlock: unlockWraps,
    club_key_wrap: clubKeyWraps,
    crk_s: { crk_sk: hex(crk.privateKey), seed: hex(crkS.seed), s_pk: hex(crkS.s.publicKey) },
    club_roster: rosterVec,
    club_key_wrap_signer: signerVec,
    recovery_sheet: sheets,
    escrow,
  },
};
let bad = false;
for (const [path, value] of Object.entries({ ...files, ...fieldFiles })) {
  const out = JSON.stringify(value, null, 2) + "\n";
  const file = new URL(path, import.meta.url);
  if (process.argv.includes("--check")) {
    if (readFileSync(file, "utf8") !== out) {
      console.error(`crypto/vectors/${path} differs from the generator output; run \`pnpm --filter @getu/crypto-vectors generate\` and review the diff`);
      bad = true;
    } else console.log(`${path} matches the generator`);
  } else writeFileSync(file, out);
}
if (bad) process.exit(1);
