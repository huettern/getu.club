import { existsSync, readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Help, HelpLink, helpHref, helpNext, TopicId, TOPICS, WithHelp } from './Help'

const ids = Object.keys(TOPICS) as TopicId[]

describe('help badge', () => {
  it('opens on hover and click, stays when pinned and closes', () => {
    expect(helpNext('', 'enter')).toBe('hover')
    expect(helpNext('hover', 'leave')).toBe('')
    expect(helpNext('hover', 'click')).toBe('pinned')
    expect(helpNext('pinned', 'leave')).toBe('pinned')
    expect(helpNext('pinned', 'click')).toBe('')
    expect(helpNext('pinned', 'close')).toBe('') // Escape, outside tap, focus leaving
  })

  it('is a closed button beside the heading', () => {
    const h = renderToStaticMarkup(<WithHelp id="vereinsschluessel"><h2>Vereinsschlüssel</h2></WithHelp>)
    expect(h).toContain('<h2>Vereinsschlüssel</h2><span')
    expect(h).toContain('aria-label="Hilfe: Vereinsschlüssel" aria-expanded="false"')
    expect(renderToStaticMarkup(<Help id="saison" />)).not.toContain('<a ')
  })

  it('links to the help page in a new tab and says so', () => {
    const h = renderToStaticMarkup(<HelpLink id="rotation" />)
    expect(h).toContain('href="/hilfe/admin-trainingsplan/#rotation" target="_blank" rel="noopener"')
    expect(h).toContain('(öffnet in neuem Tab)')
    expect(helpHref('entsperren')).toBe('/hilfe/schluessel/#entsperren')
    expect(helpHref('kalender')).toBe('/hilfe/admin-kalender/') // a whole page
  })

  it.each(ids)('topic %s has a page and Swiss German text', (id) => {
    const { page, name, text } = TOPICS[id]
    expect(id && page && name && text).toBeTruthy()
    expect(name + text).not.toContain('ß')
  })

  it('every anchor exists on its help page', () => {
    const missing = ids.filter((id) => {
      const file = new URL(`../../../help/docs/${TOPICS[id].page}.md`, import.meta.url)
      return !existsSync(file) || (helpHref(id).includes('#') && !readFileSync(file, 'utf8').includes(`{#${id}}`))
    })
    expect(missing).toEqual([])
  })
})
