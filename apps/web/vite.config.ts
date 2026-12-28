import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { integrity } from './integrity'

// The browser checks the fetched password list against this digest (src/password.ts).
const commonSri = 'sha384-' + createHash('sha384').update(readFileSync(new URL('../api/src/data/common-passwords.txt', import.meta.url))).digest('base64')

export default defineConfig({
  define: { __COMMON_SRI__: JSON.stringify(commonSri) },
  plugins: [
    react(),
    integrity(),
    // og:image needs an absolute URL; PUBLIC_URL is the same variable the API reads (compose passes it as build arg)
    { name: 'public-url', transformIndexHtml: (h: string) => h.replaceAll('%PUBLIC_URL%', process.env.PUBLIC_URL || 'http://localhost:8080') },
  ],
  server: { proxy: { '/api': 'http://localhost:3000' } },
})
