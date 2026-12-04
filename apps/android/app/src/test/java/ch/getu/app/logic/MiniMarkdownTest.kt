package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Test

// Same cases as apps/web/src/miniMarkdown.test.ts; `html` renders the tree to the markup React produced.
class MiniMarkdownTest {
    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    private fun spans(l: List<Span>) = l.joinToString("") { if (it.bold) "<strong>${esc(it.text)}</strong>" else if (it.italic) "<em>${esc(it.text)}</em>" else esc(it.text) }
    private fun html(s: String) = miniMarkdown(s).joinToString("") {
        when (it) {
            is Block.Bullets -> "<ul>" + it.items.joinToString("") { i -> "<li>${spans(i)}</li>" } + "</ul>"
            is Block.Para -> "<p>" + it.lines.joinToString("<br/>") { l -> spans(l) } + "</p>"
        }
    }

    @Test fun bold() = assertEquals("<p>a <strong>b</strong> c</p>", html("a **b** c"))
    @Test fun italic() = assertEquals("<p>a <em>b</em> c</p>", html("a *b* c"))

    @Test fun listWithDashAndStar() {
        assertEquals("<ul><li>eins</li><li><strong>zwei</strong></li></ul>", html("- eins\n- **zwei**"))
        assertEquals("<ul><li>a</li><li>b</li></ul>", html("* a\n* b"))
    }

    @Test fun blankLineSplitsBlocksMixedBlockStaysText() {
        assertEquals("<p>eins</p><p>zwei</p>", html("eins\n\nzwei"))
        assertEquals("<p>- a<br/>b</p>", html("- a\nb"))
    }

    @Test fun keepsHtmlAsLiteralText() = assertEquals("<p>&lt;b&gt;x&lt;/b&gt;</p>", html("<b>x</b>"))
}
