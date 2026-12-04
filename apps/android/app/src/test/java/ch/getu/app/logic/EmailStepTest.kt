package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Same cases as apps/web/src/emailStep.test.ts.
class EmailStepTest {
    private val until = "2026-12-27"
    private fun needs(d: Dismissal?, today: String, verified: Boolean = false, u: String? = until) = needsEmailStep(verified, u, d, today)

    @Test fun neverForAVerifiedEmail() = assertFalse(needs(null, "2026-11-16", verified = true))

    @Test fun asksAnUnverifiedPersonUntilDismissed() {
        assertTrue(needs(null, "2026-11-16"))
        assertFalse(needs(Dismissal.later, "2026-11-16"))
    }

    @Test fun laterEndsWithTheDeadlineAndTheLastDayStillCounts() {
        assertFalse(needs(Dismissal.later, "2026-12-27"))
        assertTrue(needs(Dismissal.later, "2026-12-28"))
        assertTrue(needs(Dismissal.later, "2026-11-16", u = null))
    }

    @Test fun sentAlwaysLetsThePersonOn() = assertFalse(needs(Dismissal.sent, "2027-03-01"))

    @Test fun deadlineOpen() {
        assertFalse(deadlineOpen(null, "2026-11-16"))
        assertTrue(deadlineOpen("2026-11-16", "2026-11-16"))
    }

    @Test fun resendCountsDownAndStopsAtZero() {
        assertEquals(60, resendLeft(0, 0))
        assertEquals(60, resendLeft(0, 1))
        assertEquals(59, resendLeft(0, 1001))
        assertEquals(0, resendLeft(0, 60000))
        assertEquals(0, resendLeft(0, 90000))
        assertEquals(60, resendLeft(5000, 0)) // clock skew never exceeds the cooldown
    }

    @Test fun labels() {
        assertEquals("Erneut senden in 42 s", resendLabel(42))
        assertEquals("Erneut senden", resendLabel(0))
    }

    @Test fun rateLimitText() {
        assertTrue(waitText(30).contains("30 Sekunden"))
        assertTrue(waitText().contains("60 Sekunden"))
    }

    @Test fun bannerNamesTheFirstDayWithoutUsernameLogin() =
        assertEquals("Ab 28.12.2026 ist die Anmeldung nur noch mit E-Mail möglich.", bannerText("2026-12-27", "2026-11-16"))

    @Test fun bannerAfterTheDeadline() =
        assertEquals("Die Anmeldung ist nur noch mit E-Mail möglich.", bannerText("2026-11-01", "2026-11-16"))
}
