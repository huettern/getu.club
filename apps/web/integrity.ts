import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin } from 'vite'
import { bundleDigest, sha256Hex } from './src/buildDigest'

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
const sri = (f: string) => 'sha384-' + createHash('sha384').update(readFileSync(f)).digest('base64')

/** SRI on every script and stylesheet in index.html, modulepreload with integrity for chunks it does not name, and `build.json` (crypto spec §10); chunks are preloaded because the CSP forbids the inline import map that would carry integrity for `import()`.
 * shortcut: browsers without modulepreload integrity (Safari < 17) load lazy chunks unchecked, and lazy CSS gets none; when libsodium enters the bundle set `build.rollupOptions.output.inlineDynamicImports: true` or raise `build.target`. */
export function integrity(): Plugin {
  let out = ''
  return {
    name: 'integrity',
    apply: 'build',
    enforce: 'post',
    configResolved: (c) => { out = join(c.root, c.build.outDir) },
    writeBundle: { order: 'post', async handler() {
      const html = join(out, 'index.html')
      const named = new Set<string>()
      let page = readFileSync(html, 'utf8').replace(/<(script|link)\b[^>]*?(?:src|href)="\/(assets\/[^"]+)"[^>]*?>/g, (tag, _t, p: string) => {
        named.add(p)
        return tag.replace(/\s*\/?>$/, (end) => ` integrity="${sri(join(out, p))}"${end}`)
      })
      const lazy = walk(out).map((f) => relative(out, f).split(sep).join('/')).filter((p) => p.startsWith('assets/') && p.endsWith('.js') && !named.has(p))
      page = page.replace('</head>', lazy.map((p) => `    <link rel="modulepreload" crossorigin href="/${p}" integrity="${sri(join(out, p))}" />\n`).join('') + '  </head>')
      writeFileSync(html, page)
      const files: Record<string, string> = {}
      for (const f of walk(out)) files[relative(out, f).split(sep).join('/')] = await sha256Hex(readFileSync(f))
      writeFileSync(join(out, 'build.json'), JSON.stringify({ version: process.env.VITE_APP_VERSION ?? '', digest: await bundleDigest(files), files }, null, 2) + '\n')
    } },
  }
}
