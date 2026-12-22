/** Release digest of the web bundle (crypto spec §10), shared by the build (`integrity.ts`) and the «Build prüfen» page. */
export type BuildManifest = { version: string; digest: string; files: Record<string, string> }

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

export const sha256Hex = async (data: BufferSource) => hex(await crypto.subtle.digest('SHA-256', data))

/** sha256 over the lines `<file sha256>  <path>\n`, sorted by path. `build.json` is not part of its own digest. */
export const bundleDigest = (files: Record<string, string>) =>
  sha256Hex(new TextEncoder().encode(Object.keys(files).sort().map((p) => `${files[p]}  ${p}\n`).join('')))

/** Fetches every listed file as served and hashes it. `bad` lists files that differ from `build.json`; `digest` is of what was served. */
export async function verifyBuild(get: typeof fetch = (u, i) => fetch(u, i)) {
  const res = await get('/build.json', { cache: 'no-store' })
  const manifest = (await res.json()) as BuildManifest
  const served: Record<string, string> = {}
  await Promise.all(Object.keys(manifest.files).map(async (p) => {
    // a file that cannot be fetched counts as missing; the rest is still checked
    served[p] = await get('/' + p, { cache: 'no-store' }).then(async (r) => (r.ok ? sha256Hex(await r.arrayBuffer()) : 'fehlt'), () => 'fehlt')
  }))
  const bad = Object.keys(manifest.files).filter((p) => served[p] !== manifest.files[p])
  return { manifest, digest: await bundleDigest(served), listDigest: await bundleDigest(manifest.files), bad }
}
