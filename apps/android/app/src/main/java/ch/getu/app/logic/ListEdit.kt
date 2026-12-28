package ch.getu.app.logic

import ch.getu.api.models.Element
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

// Port of apps/web/src/listEdit.ts.

const val MAX_ITEMS = 60

/** `key` identifies a row while it is dragged (the same element may appear twice). */
data class ListItem(val element: Element, val note: String = "", val key: Int = 0, val id: java.util.UUID? = null)

/** Moves item `i` by `d` (-1 up, +1 down); out of range returns the same list. */
fun <T> move(a: List<T>, i: Int, d: Int): List<T> {
    val j = i + d
    if (j < 0 || j >= a.size) return a
    return a.toMutableList().also { val t = it[i]; it[i] = it[j]; it[j] = t }
}

/** Indexes of items whose element already appeared earlier in the list. */
fun duplicates(items: List<ListItem>): Set<Int> {
    val seen = mutableSetOf<Int>()
    return items.withIndex().filter { !seen.add(it.value.element.id) }.map { it.index }.toSet()
}

/** German message for the first problem the API would reject, or null. */
fun validate(kind: String, name: String, apparatus: String?, itemCount: Int): String? = when {
    name.isBlank() -> "Gib einen Namen ein."
    kind == "routine" && apparatus == null -> "Eine Übung braucht ein Gerät."
    itemCount > MAX_ITEMS -> "Höchstens $MAX_ITEMS Elemente."
    else -> null
}

private val ZURICH = ZoneId.of("Europe/Zurich")
private val HM = DateTimeFormatter.ofPattern("HH:mm")
private val DMY = DateTimeFormatter.ofPattern("dd.MM.yyyy")

/** «heute 19:12», «gestern 08:05» or «03.11.2026 19:12». */
fun whenText(t: OffsetDateTime, now: ZonedDateTime = ZonedDateTime.now(ZURICH)): String {
    val z = t.atZoneSameInstant(ZURICH)
    val hm = z.format(HM)
    return when (ChronoUnit.DAYS.between(z.toLocalDate(), now.withZoneSameInstant(ZURICH).toLocalDate())) {
        0L -> "heute $hm"
        1L -> "gestern $hm"
        else -> "${z.format(DMY)} $hm"
    }
}

val CAT_LABEL = mapOf("K1" to "K1", "K2" to "K2", "K3" to "K3", "K4" to "K4", "K5" to "K5", "K6" to "K6", "K7" to "K7", "DH" to "K D/H")
