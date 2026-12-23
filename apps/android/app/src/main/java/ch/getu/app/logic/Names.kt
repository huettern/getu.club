package ch.getu.app.logic

import java.text.Collator
import java.text.Normalizer
import java.util.Locale

// Display names and name order, computed here because the server no longer sees names (ADR 0020 decision 6). Same rule as migration 039, `apps/web/src/names.ts` and the cases of `apps/api/test/names.test.ts`.

class NameParts(val id: java.util.UUID, val firstName: String, val lastName: String)

/** The order of every list by name. */
fun byName(a: String, b: String): Int = Collator.getInstance(Locale.GERMAN).compare(a, b)

private fun cps(s: String) = s.codePoints().toArray().toList()
private fun key(s: String) = Normalizer.normalize(s.trim(), Normalizer.Form.NFKC)
private fun lcp(a: List<Int>, b: List<Int>) =
    a.zip(b).takeWhile { (x, y) -> String(Character.toChars(x)).lowercase() == String(Character.toChars(y)).lowercase() }.size

/** The first name alone, or with the shortest start of the last name that sets it apart from everybody with the same first name («Noa M.»); the whole last name when the start reaches it. */
fun displayNames(people: List<NameParts>): Map<java.util.UUID, String> {
    val rows = people.map { Triple(it, cps(key(it.lastName)), key(it.firstName).lowercase()) }
    val byFirst = rows.groupBy { it.third }
    return rows.associate { (p, l, fk) ->
        val others = byFirst.getValue(fk).filter { it.first.id != p.id }
        val m = others.maxOfOrNull { lcp(l, it.second) } ?: 0
        fun s(n: Int) = l.take(n).let { String(it.toIntArray(), 0, it.size) }
        p.id to when {
            others.isEmpty() || l.isEmpty() -> p.firstName
            m + 1 >= l.size -> "${p.firstName} ${s(l.size)}"
            else -> "${p.firstName} ${s(m + 1)}."
        }
    }
}
