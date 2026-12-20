package ch.getu.app.logic

import java.text.Collator
import java.text.Normalizer
import java.util.Locale

// Port of apps/web/src/search.ts.
open class Item(val id: String, val name: String, val sub: String)

private val COMBINING = Regex("[̀-ͯ]")
private val de: Collator = Collator.getInstance(Locale.GERMAN)

/** Same as `localeCompare(b, 'de')` in `apps/web/src/elementSearch.ts`. */
fun deCompare(a: String, b: String): Int = de.compare(a, b)

fun norm(s: String): String = Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(COMBINING, "").replace("ß", "ss")
private fun words(s: String) = norm(s).split(Regex("[^a-z0-9+]+")).filter { it.isNotEmpty() }

/** Damerau-Levenshtein distance (swapped neighbours count as one edit). */
private fun lev(a: String, b: String): Int {
    val d = Array(a.length + 1) { i -> IntArray(b.length + 1).also { it[0] = i } }
    for (j in 0..b.length) d[0][j] = j
    for (i in 1..a.length) for (j in 1..b.length) {
        d[i][j] = minOf(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
        if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) d[i][j] = minOf(d[i][j], d[i - 2][j - 2] + 1)
    }
    return d[a.length][b.length]
}

/** True when the characters of `t` appear in `w` in the same order, not necessarily next to each other. */
private fun subseq(t: String, w: String): Boolean {
    var i = 0
    for (c in w) if (i < t.length && c == t[i] && ++i == t.length) return true
    return false
}

private fun wordScore(t: String, ws: List<String>): Double {
    var best = 0.0
    for (w in ws) {
        val k = w.indexOf(t)
        val s = when {
            k == 0 -> 100.0 - (w.length - t.length)
            k > 0 -> 60.0
            t.length >= 3 && lev(t, w.take(t.length)) <= 1 -> 50.0
            t.length >= 4 && lev(t, w) <= 2 -> 45.0
            t.length >= 3 && subseq(t, w) -> 25.0
            else -> 0.0
        }
        best = maxOf(best, s)
    }
    return best
}

private fun score(i: Item, tokens: List<String>): Double {
    val nw = words(i.name)
    val sw = words(i.sub)
    val compact = norm(i.name + i.sub).replace(Regex("[^a-z0-9+]"), "")
    var total = 0.0
    for (t in tokens) {
        var s = maxOf(wordScore(t, nw), wordScore(t, sw) * 0.6)
        if (s == 0.0 && compact.contains(t)) s = 50.0
        if (s == 0.0) return 0.0
        total += s
    }
    return total
}

/** Items matching every word of the query, best first, ties by name. An empty query returns all items unchanged. */
fun <T : Item> search(items: List<T>, query: String): List<T> {
    val tokens = words(query)
    if (tokens.isEmpty()) return items
    return items.map { it to score(it, tokens) }.filter { it.second > 0 }
        .sortedWith { a, b -> b.second.compareTo(a.second).takeIf { it != 0 } ?: deCompare(a.first.name, b.first.name) }
        .map { it.first }
}

/** [before, match, after] for the first substring hit of a query word (longest word first). */
fun highlight(name: String, query: String): Triple<String, String, String> {
    val nn = norm(name)
    for (t in words(query).sortedByDescending { it.length }) {
        val k = nn.indexOf(t)
        if (k >= 0) return Triple(name.substring(0, k), name.substring(k, k + t.length), name.substring(k + t.length))
    }
    return Triple(name, "", "")
}
