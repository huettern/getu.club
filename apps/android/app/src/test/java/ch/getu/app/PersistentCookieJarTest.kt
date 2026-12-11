package ch.getu.app

import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PersistentCookieJarTest {
    private val url = "http://10.0.2.2:8080/api/v2/me".toHttpUrl()
    private val store = HashMap<String, String>()
    private fun jar() = PersistentCookieJar({ store.toMap() }, { store.clear(); store.putAll(it) })
    private fun session(maxAge: Long) = Cookie.Builder().name("getu_session").value("abc").hostOnlyDomain("10.0.2.2").path("/").httpOnly().expiresAt(System.currentTimeMillis() + maxAge).build()

    @Test fun cookieSurvivesARestart() {
        jar().saveFromResponse(url, listOf(session(60_000)))
        val loaded = jar().loadForRequest(url) // a new jar over the same storage = app restart
        assertEquals(listOf("abc"), loaded.map { it.value })
        assertTrue(jar().loadForRequest("http://example.org/".toHttpUrl()).isEmpty())
    }

    @Test fun anExpiredCookieIsDroppedAndRemovesTheOldOne() {
        val j = jar()
        j.saveFromResponse(url, listOf(session(60_000)))
        j.saveFromResponse(url, listOf(session(-1_000))) // what the server sends on logout
        assertTrue(jar().loadForRequest(url).isEmpty())
        assertTrue(store.isEmpty())
    }
}
