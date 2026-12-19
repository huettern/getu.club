import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { VersionLine } from './shell'

const html = (version?: string) => {
  const qc = new QueryClient()
  if (version) qc.setQueryData(['env'], { status: 'ok', env: 'dev', version })
  return renderToStaticMarkup(<QueryClientProvider client={qc}><VersionLine /></QueryClientProvider>)
}

describe('version line', () => {
  it('shows app, server and API', () => expect(html('1.2.3')).toMatch(/App \d+(\.\d+)* · Server 1\.2\.3 · API v2/))
  it('shows a dash while the server version is unknown or the health call failed', () => expect(html()).toMatch(/Server – · API v2/))
})
