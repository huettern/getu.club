package ch.getu.app

import ch.getu.api.models.Element
import ch.getu.api.models.ElementList
import ch.getu.api.models.ElementListItemsInner
import ch.getu.api.models.PersonRef
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.OffsetDateTime
import java.util.UUID

class HandoutTest {
    @Test fun everyTextIsEscapedAndEachAssigneeGetsAPage() {
        val x = "<img src=x onerror=\"a('&')\">"
        val who = PersonRef(UUID(0, 1), x)
        val e = Element(1002, "Kippe -- $x", listOf(x), emptyList(), listOf(x), false, "re", x, "abc")
        val l = ElementList(UUID(0, 2), "routine", x, listOf(ElementListItemsInner(e, x)), listOf(who), listOf(who), OffsetDateTime.parse("2026-01-01T00:00:00Z"), who, category = "K5")
        val html = handoutHtml(l, x, x, x, mapOf("abc" to "data:image/png;base64,AA=="))
        assertFalse(html.contains("<img src=x"))
        assertTrue(html.contains("&lt;img src=x onerror=&quot;a(&#39;&amp;&#39;)&quot;&gt;"))
        assertTrue(html.contains("<img alt=\"\" src=\"data:image/png;base64,AA==\">"))
        assertEquals(2, html.split("<article").size - 1)
    }

    @Test fun aScriptInATitleOrNoteStaysText() {
        val s = "<script>alert(1)</script>"
        val e = Element(1002, "Kippe", emptyList(), emptyList(), emptyList(), false)
        val by = PersonRef(UUID(0, 1), "Lea")
        val html = handoutHtml(ElementList(UUID(0, 2), "list", s, listOf(ElementListItemsInner(e, s)), emptyList(), emptyList(), OffsetDateTime.parse("2026-01-01T00:00:00Z"), by), "", "", "", emptyMap())
        assertFalse(html.contains("<script"))
        assertTrue(html.contains("<span class=\"ph-note\">&lt;script&gt;alert(1)&lt;/script&gt;</span>"))
        assertTrue(html.contains("<h1>&lt;script&gt;"))
    }
}
