import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { miniMarkdown } from './miniMarkdown'

const html = (s: string) => renderToStaticMarkup(miniMarkdown(s))

describe('miniMarkdown', () => {
  it('bold', () => expect(html('a **b** c')).toBe('<p>a <strong>b</strong> c</p>'))
  it('italic', () => expect(html('a *b* c')).toBe('<p>a <em>b</em> c</p>'))
  it('list with - and *', () => {
    expect(html('- eins\n- **zwei**')).toBe('<ul><li>eins</li><li><strong>zwei</strong></li></ul>')
    expect(html('* a\n* b')).toBe('<ul><li>a</li><li>b</li></ul>')
  })
  it('blank line splits blocks, mixed block stays text', () => {
    expect(html('eins\n\nzwei')).toBe('<p>eins</p><p>zwei</p>')
    expect(html('- a\nb')).toBe('<p>- a<br/>b</p>')
  })
  it('keeps HTML as literal text', () => expect(html('<b>x</b>')).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>'))
})
