import { createElement as h, Fragment, ReactNode } from 'react'

const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*/g

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(text.slice(last, m.index))
    out.push(m[1] !== undefined ? h('strong', { key: m.index }, m[1]) : h('em', { key: m.index }, m[2]))
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** Coach hints. A blank line ends a block. A block whose lines all start with `- ` or `* ` is a list. `**bold**` and `*italic*` are styled, and the rest is text. React escapes it, so no HTML is rendered. */
export function miniMarkdown(src: string): ReactNode {
  const blocks = src.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)
  return h(Fragment, null, blocks.map((b, i) => {
    const lines = b.split('\n')
    if (lines.every((l) => /^[-*] /.test(l))) return h('ul', { key: i }, lines.map((l, j) => h('li', { key: j }, inline(l.slice(2)))))
    return h('p', { key: i }, lines.flatMap((l, j) => (j ? [h('br', { key: 'b' + j }), ...inline(l)] : inline(l))))
  }))
}
