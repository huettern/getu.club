package ch.getu.app.logic

import ch.getu.api.models.Feedback
import ch.getu.api.models.FeedbackClient
import ch.getu.api.models.FeedbackKind
import java.util.UUID
import ch.getu.api.models.MailStatus
import ch.getu.api.models.MailStatusLastError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.OffsetDateTime

// Same cases as apps/web/src/mail.test.ts.
class MailTest {
    @Test fun linksOnlyPlainRelativePaths() {
        for (p in listOf("/", "/ok?x=1", "/admin/verein")) assertTrue(p, safePath(p))
        for (p in listOf("//evil.example", "javascript:x", "/a:b", "/a\\b", "https://x.ch/", "", null, "/a\nb")) assertFalse(p.toString(), safePath(p))
    }

    @Test fun shortensLongTextOnly() {
        assertEquals("kurz", shorten("kurz", 10))
        assertEquals("abcdefghij", shorten("abcdefghij", 10))
        assertEquals("abcdefghi…", shorten("abcdefghijk", 10))
    }

    private fun fb(s: Feedback.Status) = Feedback(UUID.randomUUID(), OffsetDateTime.parse("2026-01-01T00:00:00Z"), FeedbackKind.bug, "x", FeedbackClient("1", "ua", 360), s, false)

    @Test fun countsNewItems() {
        assertEquals(2, newCount(listOf(fb(Feedback.Status.new), fb(Feedback.Status.done), fb(Feedback.Status.new))))
        assertEquals(0, newCount(emptyList()))
    }

    private val fmt = { d: OffsetDateTime -> "<${d.year}>" }

    @Test fun mailRowsShowDashesWhenNothingIsKnown() {
        assertEquals(
            listOf("Anbieter" to "–", "Absender" to "–", "Heute versendet" to "0 von 300", "Letzter Fehler" to "–"),
            mailRows(MailStatus(MailStatus.State.off, null, null, 0, 300, null), fmt),
        )
    }

    @Test fun mailRowsShowHostAndLastError() {
        val r = mailRows(MailStatus(MailStatus.State.error, "smtp.x", "a@b.ch", 12, 300, MailStatusLastError(OffsetDateTime.parse("2026-01-01T00:00:00Z"), "boom")), fmt)
        assertEquals("SMTP · smtp.x", r[0].second)
        assertEquals("<2026> · boom", r[3].second)
    }
}
