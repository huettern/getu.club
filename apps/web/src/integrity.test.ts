import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import { integrity } from '../integrity'
import { bundleDigest, verifyBuild } from './buildDigest'

async function site() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'getu-integrity-'))
  mkdirSync(join(root, 'src'))
  mkdirSync(join(root, 'public/sub'), { recursive: true })
  writeFileSync(join(root, 'public/sub/x.txt'), 'x')
  writeFileSync(join(root, 'index.html'), '<!doctype html><html><head></head><body><script type="module" src="/src/main.js"></script></body></html>')
  writeFileSync(join(root, 'src/main.js'), 'import "./a.css"\nimport("./lazy.js").then((m) => { document.title = String(m.default) })')
  writeFileSync(join(root, 'src/a.css'), 'body { margin: 0 }')
  writeFileSync(join(root, 'src/lazy.js'), 'export default 42')
  await build({ root, logLevel: 'silent', plugins: [integrity()], build: { modulePreload: false } })
  return join(root, 'dist')
}

const sri = (f: string) => 'sha384-' + createHash('sha384').update(readFileSync(f)).digest('base64')

describe('web build integrity (crypto spec §10)', () => {
  it('puts the file hash as integrity on script, stylesheet and the lazy chunk, and has no inline script', async () => {
    const dist = await site()
    const html = readFileSync(join(dist, 'index.html'), 'utf8')
    const tags = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="\/(assets\/[^"]+)"[^>]*>/g)]
    expect(tags.map((t) => t[1].replace(/-[\w-]+\./, '.')).sort()).toEqual(['assets/a.css', 'assets/index.js', 'assets/lazy.js'].map((x) => x.replace('a.css', 'index.css')).sort())
    for (const [tag, p] of tags) expect(tag).toContain(`integrity="${sri(join(dist, p))}"`)
    expect(html).toMatch(/<link rel="modulepreload" crossorigin href="\/assets\/lazy-/)
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/)
  })

  it('lists every file but build.json, with / paths, and the digest matches what a browser would compute', async () => {
    const dist = await site()
    const m = JSON.parse(readFileSync(join(dist, 'build.json'), 'utf8'))
    expect(Object.keys(m.files).map((f) => f.replace(/-[\w-]+\./, '.')).sort()).toEqual(['assets/index.css', 'assets/index.js', 'assets/lazy.js', 'index.html', 'sub/x.txt'])
    const get = (async (u: string) => (u === '/build.json' ? new Response(JSON.stringify(m)) : new Response(readFileSync(join(dist, u))))) as typeof fetch
    const v = await verifyBuild(get)
    expect(v.bad).toEqual([])
    expect(v.digest).toBe(m.digest)
    expect(await bundleDigest({ ...m.files, 'assets/x.js': 'a' })).not.toBe(m.digest)
  })

  it('marks a file that cannot be fetched as missing and still checks the rest', async () => {
    const m = { version: '', digest: '', files: { 'a.js': 'x', 'b.js': 'y' } }
    const get = (async (u: string) => { if (u === '/build.json') return new Response(JSON.stringify(m)); throw new Error('offline') }) as typeof fetch
    expect((await verifyBuild(get)).bad).toEqual(['a.js', 'b.js'])
  })
})
