// Fails when a production npm dependency has a licence not known to be compatible with AGPL-3.0.
// shortcut: covers the pnpm workspace only; Gradle and Swift packages are pinned and reviewed by hand, add a scanner when they grow.
import { execSync } from "node:child_process";
const ALLOWED = new Set(["MIT", "MIT-0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Apache-2.0", "BlueOak-1.0.0", "CC0-1.0", "Unlicense", "MPL-2.0", "LGPL-3.0-or-later", "AGPL-3.0-only", "AGPL-3.0-or-later", "GPL-3.0-or-later", "Python-2.0", "CC-BY-4.0"]);
const byLicence = JSON.parse(execSync("pnpm licenses list --prod --json", { encoding: "utf8" }));
const bad = Object.entries(byLicence).filter(([l]) => !ALLOWED.has(l));
for (const [l, pkgs] of bad) console.error(`licence ${l}: ${pkgs.map((p) => p.name).join(", ")}`);
console.log(bad.length ? "licences: not allowed (see above)" : `licences: ${Object.keys(byLicence).join(", ")} all allowed`);
process.exit(bad.length ? 1 : 0);
