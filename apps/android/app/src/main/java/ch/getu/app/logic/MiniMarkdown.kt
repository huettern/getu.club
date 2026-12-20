package ch.getu.app.logic

// Port of apps/web/src/miniMarkdown.ts: builds a tree instead of React nodes; the screen draws it.
class Span(val text: String, val bold: Boolean = false, val italic: Boolean = false)

sealed interface Block {
    /** One paragraph; a line break between the lines. */
    class Para(val lines: List<List<Span>>) : Block
    class Bullets(val items: List<List<Span>>) : Block
}

private val INLINE = Regex("\\*\\*(.+?)\\*\\*|\\*(.+?)\\*")

private fun inline(text: String): List<Span> {
    val out = mutableListOf<Span>()
    var last = 0
    for (m in INLINE.findAll(text)) {
        if (m.range.first > last) out.add(Span(text.substring(last, m.range.first)))
        out.add(if (m.groups[1] != null) Span(m.groups[1]!!.value, bold = true) else Span(m.groups[2]!!.value, italic = true))
        last = m.range.last + 1
    }
    if (last < text.length) out.add(Span(text.substring(last)))
    return out
}

/** Coach hints: blank line = block; all lines `- ` or `* ` = list; `**bold**`, `*italic*`; the rest is text (no HTML). */
fun miniMarkdown(src: String): List<Block> =
    src.replace(Regex("\r\n?"), "\n").split(Regex("\n\\s*\n")).map { it.trim() }.filter { it.isNotEmpty() }.map { b ->
        val lines = b.split("\n")
        if (lines.all { Regex("^[-*] ").containsMatchIn(it) }) Block.Bullets(lines.map { inline(it.substring(2)) })
        else Block.Para(lines.map { inline(it) })
    }
