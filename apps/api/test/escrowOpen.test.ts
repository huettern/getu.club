import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// tools/escrow-open.mjs against the crypto vectors; every key there is test-only.
const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const vectors = JSON.parse(readFileSync(root("crypto/vectors/v1/keys.json"), "utf8"));
const escrow = vectors.escrow[0];
const [sheet, zero] = vectors.recovery_sheet;

const dir = mkdtempSync(join(tmpdir(), "getu-escrow-"));
afterAll(() => rmSync(dir, { recursive: true }));

const run = (args: string[], input = "") => {
  const r = spawnSync(process.execPath, [root("tools/escrow-open.mjs"), ...args], { input, encoding: "utf8" });
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};

describe("tools/escrow-open", async () => {
  const sodium = (await import("libsodium-wrappers-sumo")).default;
  await sodium.ready;
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
  const escrowKp = sodium.crypto_box_seed_keypair(Buffer.from(escrow.test_escrow_x_seed, "hex"));
  const escrowSk = hex(escrowKp.privateKey);
  const crkPk = (sk: string) => hex(sodium.crypto_scalarmult_base(Buffer.from(sk, "hex")));
  const seal = (sk: string) => "01" + hex(sodium.crypto_box_seal(Buffer.from(sk, "hex"), escrowKp.publicKey));

  it("prints the club sheet of the sealed key, the key from a file or stdin", () => {
    const file = join(dir, "escrow.key");
    writeFileSync(file, `${escrowSk}\n`);
    const fromFile = run([`\\x${escrow.sealed_crk}`, crkPk(escrow.crk_sk), file]);
    expect(fromFile).toMatchObject({ status: 0, err: "" });
    expect(fromFile.out).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){13}[0-9A-HJKMNP-TV-Z]{2}$/);
    for (const s of [sheet, zero]) expect(run([seal(s.recovery_secret), crkPk(s.recovery_secret), "-"], escrowSk)).toEqual({ status: 0, out: s.text, err: "" });
  });

  it("takes the escrow key in the sheet form too", () => {
    const asSheet = run([seal(escrowSk), crkPk(escrowSk), "-"], escrowSk).out;
    expect(run([escrow.sealed_crk, crkPk(escrow.crk_sk), "-"], asSheet.toLowerCase()).status).toBe(0);
  });

  it("fails without output on a wrong key, damaged input or another club's public key", () => {
    const pk = crkPk(escrow.crk_sk);
    const last = escrow.sealed_crk.endsWith("00") ? "01" : "00";
    const cases: [string[], string, RegExp][] = [
      [[escrow.sealed_crk, pk, "-"], "11".repeat(32), /does not open/],
      [[escrow.sealed_crk.slice(0, -2) + last, pk, "-"], escrowSk, /does not open/],
      [["02" + escrow.sealed_crk.slice(2), pk, "-"], escrowSk, /suite/],
      [[escrow.sealed_crk.slice(2), pk, "-"], escrowSk, /sealed_crk must be/],
      [[escrow.sealed_crk, crkPk("22".repeat(32)), "-"], escrowSk, /another key/],
      [[escrow.sealed_crk, pk, "-"], sheet.text.slice(0, -1) + "9", /escrow key is neither/],
      [[escrow.sealed_crk, pk, escrowSk], "", /Cannot read/],
      [[escrow.sealed_crk, pk], "", /Usage/],
    ];
    for (const [args, input, message] of cases) {
      const r = run(args, input);
      expect(r, String(message)).toMatchObject({ status: 1, out: "" });
      expect(r.err).toMatch(message);
      expect(r.err).not.toContain(escrowSk);
    }
  });
});
