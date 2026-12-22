# Review: web client integrity (crypto spec §10), 2026-12-22

Security agent, fresh session, against crypto spec draft 0.2 §10 and threat model T1, T16, T18. Scope: the uncommitted change: `apps/web/integrity.ts`, `integrity.test.ts`, `src/buildDigest.ts`, `src/VerifyBuild.tsx`, `src/App.tsx`, `src/shell.tsx`, `vite.config.ts`, `tsconfig.json`, `Dockerfile`, `Caddyfile`, `.github/workflows/ci.yml`, `docs/self-hosting.md`.

## Verdict

Changes needed: five major, six minor. The build side is sound: SRI, `build.json` and the digest are correct and reproducible on one machine. The wording around the verify page claims more than it delivers, the release job hands its write token to build-time dependency code, and nothing checks that the release digest equals the production image's. Re-check of the fix diff the same day: changes needed, one new major. All eleven findings are fixed as proposed. The Docker (Alpine) and macOS builds gave the same digest (coder-web). `tools/prod-update.sh` in the ops repository compares the served `/build.json` digest with the release asset after the deploy. The CI `index.html` check passes on the real build and fails when `integrity` is stripped. Web tests: 38 files, 319 tests passed. The release job uses only the first-party `actions/download-artifact@v4`, accepted.

- `docs/self-hosting.md` «Verifying the web build», the `for f in $(node -p …)` loop: major (new): the file list comes from the server's `build.json`, the very party being checked. A path such as `../../.zshrc` makes `mkdir -p` and `curl -o` write outside the directory, and the unquoted `$(…)` also splits words and expands globs. Fix: take the list from the release asset (`curl -fsSL https://github.com/<repo>/releases/download/<tag>/build.json -o build.json`), and refuse any path that starts with `/` or contains `..` before fetching. Spec §10 «Verify page» now says the list comes from the release.

Spec §10 now defines the digest, the release channel, the deploy check, the CSP and what the verify page may claim; threat model T1 follows.

## Findings

- `apps/web/src/VerifyBuild.tsx:22`: major: «Nur dieser Vergleich schützt vor einem manipulierten Server» is false. A manipulated server or edge serves this page too, and it can show the published value. Fix: say that the page runs inside the code it checks and only finds partial or accidental changes. Point to the check outside the browser (`docs/self-hosting.md`) and to the native apps (§10 «Verify page»).
- `.github/workflows/ci.yml:108`: major: the release notes tell users to compare with the «Build prüfen» page, which gives the same false assurance. Fix: «Compare with a digest computed outside the browser (docs/self-hosting.md, «Verifying the web build»); the «Build prüfen» page only checks the server against itself.»
- `docs/self-hosting.md:82`: major: «guards … only if you compare against the release» reads as if the page's value compared with the release were enough, and the doc gives no way to compute the digest outside the browser. Fix: add the shell line from §10 «Digest» over files fetched with `curl`. State that it covers only what was served to that request, and that against the operator only a rebuild of the tag holds.
- `.github/workflows/ci.yml:97`, `:99`: major: `GH_TOKEN` with `contents: write` is set for the whole job, and `actions/checkout` keeps the token in `.git/config`. Every dependency that `pnpm install` and the Vite build execute (T16, A7) can therefore push to `main`, move tags or replace release assets. Fix: `web-digest` keeps `contents: read`, checks out with `persist-credentials: false` and uploads `build.json` as an artifact. A separate `release` job (`needs: web-digest`, `contents: write`, no checkout, `GH_TOKEN` on its one step) downloads the artifact and runs `gh release create --repo "$GITHUB_REPOSITORY"`.
- `.github/workflows/ci.yml:101`–`105`, `apps/web/Dockerfile:2`: major: the release digest comes from setup-node 22 on Ubuntu (glibc). Production builds in `node:22-alpine` (musl, other native rollup and esbuild binaries, a floating base image). Nothing checks that the two give the same digest: the double build at `:78`–`84` only checks determinism on one runner. On a mismatch every honest out-of-band check fails. Fix: compute the release digest with `docker build --target build -f apps/web/Dockerfile` and the production build args, then copy `dist/build.json` out. In addition, the production deploy (`tools/prod-update.sh` in the ops repository) compares the served `/build.json` digest with the release digest and stops on a mismatch (§10 «Reproducible», now MUST).
- `.github/workflows/ci.yml:96`: minor: if `vars.PUBLIC_URL` is unset, the job builds with `PUBLIC_URL=''`. `vite.config.ts` keeps the empty string (`??`), so the release silently gets a digest that production never matches. Fix: `test -n "$PUBLIC_URL"` as the first step.
- `.github/workflows/ci.yml:88`: minor: `web-digest` needs no test job, so a tag on a red commit still publishes a release digest. Fix: let it need the `api-web` result for the tag, or document that a tag is set only on a green `main`.
- `.github/workflows/ci.yml:99`–`102`: minor: the one job with a write token pins its actions by tag and restores the pnpm cache that `main` runs write (cache poisoning, T16). Fix: once the write step moves to its own job, that job uses no third-party action. Otherwise pin by commit SHA and drop `cache: pnpm` in the release path.
- `Caddyfile:29`: minor: `object-src` falls back to `default-src 'self'`, and `base-uri` is `'self'`. Fix: add `object-src 'none'` and set `base-uri 'none'` (§10 «CSP»). The other directives are right: `connect-src` and `worker-src` fall back to `'self'`, `frame-ancestors 'none'`, `form-action 'self'`, no inline script, and `'wasm-unsafe-eval'` allows only WebAssembly compilation, not `eval`.
- `apps/web/integrity.ts:14`: minor (latent): browsers without modulepreload integrity load lazy chunks with no check. The Vite default target lets Safari 14 to 16 run the app, and Vite's modulepreload polyfill uses `fetch()`, which does not fill the module map. Today the real build has one JS chunk and one CSS file, so nothing is lazy yet. Fix, when libsodium enters the bundle: `build.rollupOptions.output.inlineDynamicImports: true` (one entry chunk, SRI in every browser, one line). Or set `build.target` to the Chrome 66 / Firefox 115 / Safari 17 floor and refuse to load crypto when `!document.createElement('link').relList.supports('modulepreload')`. Browser enforcement of modulepreload `integrity` is not verified on a device; the test checks only the HTML.
- `apps/web/integrity.test.ts:22`: minor: the no-inline-script and integrity-on-every-script assertions run only on the toy site, not on the real `apps/web` build. A later inline snippet would surface only as a CSP failure in production. Fix: in the `api-web` job, after `pnpm build`, check `apps/web/dist/index.html`: every `<script` has `src` and `integrity`, and no `<script` lacks `src`.

## Answers to the author's questions

- Modulepreload instead of an import map: right. An import map needs an inline script or a CSP hash, and import-map `integrity` needs Chrome 127, Safari 18 and Firefox 138, a higher floor. The module map is keyed by URL, so `import()` reuses the verified fetch, and a failed integrity check makes the import fail. The browser floor (Chrome 66, Firefox 115, Safari 17.0, iOS 17) matches my knowledge of modulepreload support. I have not verified it on devices.
- Lazy CSS without integrity: acceptable. §10 requires SRI on scripts, and CSS cannot run script.
- Release digest in GitHub release notes: acceptable as «published in the public repository» if the attached `build.json` is the authority and the repository uses immutable releases (§10 «Published»). It is out of band against A9 and A10, and not against A5. Against A5 and A7 only a rebuild of the public tag holds.
- Injection from tag names: none. `github.ref_name` reaches the shell only through `env` and quoted `$GITHUB_REF_NAME`. Vite defines `VITE_APP_VERSION` as a JSON string.

## Checked without finding

- Digest: `bundleDigest` matches an independent shell computation (`LC_ALL=C sort`; JS `.sort()` orders by UTF-16 code units, the same as byte order for the ASCII paths the build emits). `build.json` excludes itself and covers every file in `dist/`, including `public/`.
- SRI: the regex adds sha384 to every `<script>` and `<link>` under `/assets/` in `index.html`. Every unnamed `.js` under `assets/` gets a modulepreload with integrity. The real build shows integrity on the entry script and the stylesheet and no inline script.
- Same-origin load of libsodium: it is bundled into a hashed chunk, with its version pinned in the lockfile.
- Verify page: public route outside the layout. It fetches `build.json` with `no-store`, hashes with WebCrypto, flags missing files as `fehlt`, and compares the served digest and the list digest. It handles no secrets and writes nothing to logs.

## Runs

```
$ pnpm --filter @getu/web test
 ✓ integrity.test.ts (2 tests) 132ms
 ✓ src/crypto/vectors.test.ts (65 tests) 599ms
 Test Files  38 passed (38)
      Tests  318 passed (318)

$ VITE_APP_ENV=prod VITE_APP_VERSION=2027.1.0 PUBLIC_URL=https://example.org pnpm --filter @getu/web build   # twice
dist/index.html                   1.14 kB
dist/assets/index-1p4Q7so_.css   73.74 kB
dist/assets/index-BRyrUMPA.js   578.72 kB
✓ built in 630ms
digest (both builds, and shell recompute): e17acea84870ca1dd9ba58afa99d2b4ef5eca8be2ed3e2549a3a7e14147d1838
```

Only web is touched; the crypto vectors (web) pass. Android, iOS and the API are unchanged.
