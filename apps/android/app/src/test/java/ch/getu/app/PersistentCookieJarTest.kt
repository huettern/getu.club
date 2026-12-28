package ch.getu.app

import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PersistentCookieJarTest {
    private val url = "http://10.0.2.2:8080/api/v2/me".toHttpUrl()
    private val store = HashMap<String, String>()
    private var keystore = true
    private var failSeal = 0
    private var failOpen = 0
    private val vault = object : Vault {
        // No tab in the output, like the Base64 of the real one.
        override fun seal(plain: String) = if (keystore && failSeal-- <= 0) "sealed:" + java.util.Base64.getEncoder().encodeToString(plain.toByteArray()) else null
        override fun open(sealed: String) = if (failOpen-- <= 0 && sealed.startsWith("sealed:")) String(java.util.Base64.getDecoder().decode(sealed.removePrefix("sealed:"))) else null
    }
    private fun jar() = PersistentCookieJar({ store.toMap() }, { store.clear(); store.putAll(it) }, vault)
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

    /** What an earlier build stored: the value as it is. */
    private fun plain() = store.put("10.0.2.2|/|getu_session", "$url\t${session(60_000)}")

    @Test fun aLoginOfAnEarlierBuildSurvivesAndIsEncrypted() {
        plain()
        assertEquals(listOf("abc"), jar().loadForRequest(url).map { it.value })
        assertTrue(store.values.single().startsWith("sealed:"))
        assertTrue(store.values.none { "getu_session" in it })
        assertEquals(listOf("abc"), jar().loadForRequest(url).map { it.value })
    }

    @Test fun withoutAKeystoreTheOldLoginStaysAsItIs() {
        plain()
        keystore = false
        assertEquals(listOf("abc"), jar().loadForRequest(url).map { it.value })
        assertTrue('\t' in store.values.single())
    }

    @Test fun aValueThatDoesNotOpenIsNoLogin() {
        store["10.0.2.2|/|getu_session"] = "garbage"
        assertTrue(jar().loadForRequest(url).isEmpty())
    }

    private fun other() = Cookie.Builder().name("other").value("x").hostOnlyDomain("10.0.2.2").path("/").expiresAt(System.currentTimeMillis() + 60_000).build()

    @Test fun oneFailedSealLeavesTheStoredLogin() {
        jar().saveFromResponse(url, listOf(session(60_000)))
        val before = store.toMap()
        val j = jar()
        failSeal = 1
        j.saveFromResponse(url, listOf(other()))
        assertEquals(before, store)
    }

    @Test fun oneFailedOpenKeepsTheValueWhenAnotherCookieIsSaved() {
        jar().saveFromResponse(url, listOf(session(60_000)))
        failOpen = 1
        jar().saveFromResponse(url, listOf(other()))
        assertEquals(setOf("abc", "x"), jar().loadForRequest(url).map { it.value }.toSet())
        failOpen = 1
        jar().clear() // A logout drops what could not be opened too.
        assertTrue(store.isEmpty())
    }
}
