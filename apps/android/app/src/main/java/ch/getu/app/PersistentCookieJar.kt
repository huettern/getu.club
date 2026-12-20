package ch.getu.app

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

/** Keeps cookies (the `getu_session` one) across app restarts. `read`/`write` are backed by private SharedPreferences. */
class PersistentCookieJar(
    private val read: () -> Map<String, String>,
    private val write: (Map<String, String>) -> Unit,
) : CookieJar {
    // Key "domain|path|name" -> "<request url>\t<Set-Cookie text>"; the url is needed to parse a host-only cookie back.
    private val raw = LinkedHashMap(read())

    private fun parse(v: String): Cookie? = v.split('\t', limit = 2).let { Cookie.parse(it[0].toHttpUrl(), it[1]) }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        cookies.forEach { raw["${it.domain}|${it.path}|${it.name}"] = "$url\t$it" }
        raw.values.removeAll { parse(it)?.let { c -> c.expiresAt <= System.currentTimeMillis() } ?: true }
        write(raw)
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> =
        raw.values.mapNotNull(::parse).filter { it.expiresAt > System.currentTimeMillis() && it.matches(url) }

    fun clear() {
        raw.clear()
        write(raw)
    }
}
