package ch.getu.app.logic

import ch.getu.api.models.FeedbackClient
import ch.getu.api.models.FeedbackKind
import ch.getu.api.models.FeedbackPage
import ch.getu.app.ApiError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// Same cases as apps/web/src/feedback.test.ts (the viewport width is already an Int on Android).
class FeedbackTest {
    private val client = FeedbackClient("dev", "UA", 390)

    @Test fun validPathAcceptsRelativeAppPaths() = assertTrue(validPath("/trainingsplan?woche=48"))

    @Test fun validPathRejects() {
        listOf("//evil.com", "https://x", "/a:b", "/a\\b", "/a\nb", "/a\n", "x", "/" + "a".repeat(500)).forEach { assertFalse(it, validPath(it)) }
    }

    @Test fun capturePageJoinsPathAndQueryAndTidiesTheTitle() =
        assertEquals(FeedbackPage("/anwesenheit?d=1", "Anwesenheit Fr"), capturePage("/anwesenheit", "?d=1", "  Anwesenheit \n Fr "))

    @Test fun capturePageTitleMayBeMissingIsCutAt200() {
        assertEquals(FeedbackPage("/", ""), capturePage("/", "", null))
        assertEquals(200, capturePage("/", "", "x".repeat(300))!!.title.length)
    }

    @Test fun capturePageCutsALongPathAt500AndDropsOneTheApiWouldRefuse() {
        assertEquals(500, capturePage("/", "?" + "a".repeat(600), "")!!.path.length)
        assertNull(capturePage("/", "?u=http://x", ""))
    }

    @Test fun textErrorCountsTheTrimmedText() {
        assertNotEquals("", textError("  abcd  "))
        assertEquals("", textError("  abcde "))
        assertNotEquals("", textError("a".repeat(5001)))
    }

    @Test fun buildBodyTrimsAndAddsThePageOnlyWhenTickedAndAvailable() {
        val page = FeedbackPage("/", "Start")
        val d = FeedbackDraft(text = " Es geht nicht ")
        val b = buildBody(d, page, client)
        assertEquals(FeedbackKind.bug, b.kind)
        assertEquals("Es geht nicht", b.text)
        assertEquals(page, b.page)
        assertEquals(client, b.client)
        assertNull(buildBody(d.copy(withPage = false), page, client).page)
        assertNull(buildBody(d, null, client).page)
    }

    @Test fun sendError429IsCalmAndRoundsUpToMinutes() = assertTrue(sendError(ApiError(429, "rate_limited", 90)).contains("2 Min."))

    @Test fun otherErrorsKeepTheDraft() = assertTrue(sendError(Exception("x")).contains("bleibt erhalten"))
}
