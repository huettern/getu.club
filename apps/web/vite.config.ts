import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { integrity } from './integrity'

export default defineConfig({
  plugins: [
    react(),
    integrity(),
    // og:image needs an absolute URL; PUBLIC_URL is the same variable the API reads (compose passes it as build arg)
    { name: 'public-url', transformIndexHtml: (h: string) => h.replaceAll('%PUBLIC_URL%', process.env.PUBLIC_URL || 'http://localhost:8080') },
  ],
  server: { proxy: { '/api': 'http://localhost:3000' } },
})
