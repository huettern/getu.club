#!/usr/bin/env node
// Offline recovery from platform escrow (crypto spec §7): opens one club_escrow.sealed_crk and prints the text of the club's recovery sheet.
// No network, writes no file; the escrow secret key comes from a file or stdin only, so it stays out of the shell history and the process list.
// Use: docs/self-hosting.md, «Recovering a club from escrow».
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const sodium = createRequire(new URL("../apps/api/package.json", import.meta.url))("libsodium-wrappers-sumo");

// The sheet encoding of spec §7, as apps/web/src/crypto/sheet.ts; both are held to crypto/vectors/v1/keys.json.
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const checksum = (secret) => {
  const h = sodium.crypto_generichash(32, Buffer.concat([Buffer.from("getu/v1/recovery-sheet|"), secret]), null);
  const bits = (h[0] << 2) | (h[1] >> 6);
  return ALPHA[bits >> 5] + ALPHA[bits & 31];
};
const sheetText = (secret) => {
  let n = BigInt("0x" + Buffer.from(secret).toString("hex")) << 4n;
  let body = "";
  for (let i = 0; i < 52; i++, n >>= 5n) body = ALPHA[Number(n & 31n)] + body;
  return (body + checksum(secret)).match(/.{1,4}/g).join("-");
};

/** The escrow secret key as 64 hex characters, or in the sheet encoding with its checksum. */
function secretKey(text) {
  const hex = text.trim();
  if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, "hex");
  const t = hex.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  if (/^[0-9A-HJKMNP-TV-Z]{54}$/.test(t)) {
    const n = [...t.slice(0, 52)].reduce((a, c) => (a << 5n) | BigInt(ALPHA.indexOf(c)), 0n);
    const sk = Buffer.from((n >> 4n).toString(16).padStart(64, "0"), "hex");
    if (!(n & 15n) && checksum(sk) === t.slice(52)) return sk;
  }
  throw new Error("The escrow key is neither 64 hex characters nor a sheet with a correct checksum.");
}

/** A column value as psql prints it: hex, with or without the leading `\x` of bytea. */
function column(value, bytes, name) {
  const hex = value.replace(/^\\x/, "");
  if (hex.length !== 2 * bytes || !/^[0-9a-f]+$/i.test(hex)) throw new Error(`${name} must be ${2 * bytes} hex characters.`);
  return Buffer.from(hex, "hex");
}

try {
  if (process.argv.length !== 5) throw new Error("Usage: node tools/escrow-open.mjs <sealed_crk hex> <club recovery public key hex> <escrow key file, or - for stdin>");
  const [sealedHex, pkHex, keyPath] = process.argv.slice(2);
  await sodium.ready;
  const sealed = column(sealedHex, 81, "sealed_crk");
  if (sealed[0] !== 1) throw new Error("sealed_crk has an unknown suite byte.");
  const crkPk = column(pkHex, 32, "The club recovery public key");
  let keyText = "";
  if (keyPath === "-") for await (const chunk of process.stdin) keyText += chunk;
  else {
    // The path is not echoed: it may be a key pasted in the wrong place.
    try { keyText = readFileSync(keyPath, "utf8"); } catch { throw new Error("Cannot read the escrow key file."); }
  }
  const sk = secretKey(keyText);
  let crkSk;
  try { crkSk = sodium.crypto_box_seal_open(sealed.subarray(1), sodium.crypto_scalarmult_base(sk), sk); } catch { throw new Error("The box does not open: wrong escrow key, or sealed_crk is damaged."); }
  if (!crkPk.equals(sodium.crypto_scalarmult_base(crkSk))) throw new Error("The box holds another key than this club recovery public key: the escrow row or the public key is out of date or of another club.");
  console.log(sheetText(crkSk));
} catch (e) {
  console.error(`escrow-open: ${e.message}`);
  process.exitCode = 1;
}
