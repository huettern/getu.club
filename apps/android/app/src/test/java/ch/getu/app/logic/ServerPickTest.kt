package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Mirrors `apps/ios/GeTuTests/Logic/ServerPickTests.swift`. */
class ServerPickTest {
    @Test fun pick() {
        assertEquals("https://p", pickServer("https://t", "https://p", true))
        assertEquals("https://t", pickServer("https://t", "https://p", false))
        assertEquals("https://t", pickServer("https://t", "", true))
        assertTrue(onProd("https://p", true))
        assertFalse(onProd("https://p", false))
        assertFalse(onProd("", true))
        assertEquals("p", pickFeedbackKey("t", "p", "https://p", true))
        assertEquals("t", pickFeedbackKey("t", "p", "https://p", false))
        assertEquals("", pickFeedbackKey("t", "", "https://p", true))
    }
}
