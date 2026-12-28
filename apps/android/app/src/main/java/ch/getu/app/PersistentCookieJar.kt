package ch.getu.app

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

/** Keeps cookies (the `getu_session` one) across app restarts, each value encrypted by [vault]. `read`/`write` are backed by private SharedPreferences. */
class PersistentCookieJar(
    private val read: () -> Map<String, String>,
    private val write: (Map<String, String>) -> Unit,
    private val vault: Vault,
) : CookieJar {
    // Key "domain|path|name" -> "<request url>\t<Set-Cookie text>"; the url is needed to parse a host-only cookie back.
    private val raw = LinkedHashMap<String, String>()

    // Stored entries the vault could not open this time: written back as they are, so a later start still has them.
    private val unopened = LinkedHashMap<String, String>()

    init {
        var plain = false
        // Earlier builds stored the value as it is, which the tab gives away: it is taken over and encrypted, so the login survives the update.
        read().forEach { (k, v) ->
            if ('\t' in v) { raw[k] = v; plain = true }
            else vault.open(v).let { if (it != null) raw[k] = it else unopened[k] = v }
        }
        if (plain) save()
    }

    // All or nothing: writing without a value that could not be encrypted would log the person out.
    private fun save() {
        val sealed = raw.mapValues { vault.seal(it.value) ?: return }
        write(unopened + sealed)
    }

    private fun parse(v: String): Cookie? = v.split('\t', limit = 2).let { Cookie.parse(it[0].toHttpUrl(), it[1]) }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        cookies.forEach { val k = "${it.domain}|${it.path}|${it.name}"; unopened.remove(k); raw[k] = "$url\t$it" }
        raw.values.removeAll { parse(it)?.let { c -> c.expiresAt <= System.currentTimeMillis() } ?: true }
        save()
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> =
        raw.values.mapNotNull(::parse).filter { it.expiresAt > System.currentTimeMillis() && it.matches(url) }

    fun clear() {
        raw.clear()
        unopened.clear()
        write(emptyMap())
    }
}
