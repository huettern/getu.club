package ch.getu.app.logic

// Contest rankings (ADR 0019 decision 3 and amendments 1 to 5). Pure functions over opened values; `packets/getu/golden/contest.json` holds the cases the web and iOS tests share.
// Grades are integers in hundredths; ids are strings. Equal values share a rank (1, 1, 3); equal bests keep the earlier contest (date, then id).

/** One gymnast in one contest. [id] and [scoreIds] (discipline to grade id) are the rows to write back; the ranking does not read them. */
data class CEntry(val personId: String, val category: String, val disciplines: List<String>, val scores: Map<String, Int>, val id: String = "", val scoreIds: Map<String, String> = emptyMap()) {
    val count get() = disciplines.size
    val graded get() = disciplines.count { it in scores }
    val total get() = disciplines.sumOf { scores[it] ?: 0 }
    val started get() = graded > 0

    /** total / count rounded half up to hundredths, in integers. */
    val average get() = (2 * total + count) / (2 * count)
}

data class CContest(val id: String, val date: String, val status: String, val disciplines: List<String>, val entries: List<CEntry>, val name: String = "")

object ContestStatus { const val planned = "planned"; const val live = "live"; const val closed = "closed" }

/** Preset order first, codes the preset does not list after it in code order. */
private fun order(preset: List<String>) = compareBy<String>({ preset.indexOf(it).let { i -> if (i < 0) Int.MAX_VALUE else i } }, { it })
fun categoryOrder() = order(Packet.contestCategories)
fun disciplineOrder() = order(Packet.contestDisciplines)

/** The apparatus of a list in preset order. */
fun List<String>.inPresetOrder() = sortedWith(disciplineOrder())

data class RankRow(val rank: Int?, val personId: String, val total: Int, val graded: Int)
data class RankList(val category: String, val count: Int, val rows: List<RankRow>)

private fun <T> ranked(items: List<T>, value: (T) -> Int, id: (T) -> String): List<Pair<Int, T>> {
    val sorted = items.sortedWith(compareByDescending(value).thenBy(id))
    return sorted.map { i -> 1 + sorted.count { value(it) > value(i) } to i }
}

private fun <T> byCategory(entries: List<T>, category: (T) -> String, count: (T) -> Int) =
    entries.groupBy { category(it) to count(it) }.toSortedMap(compareBy<Pair<String, Int>, String>(categoryOrder()) { it.first }.thenBy { it.second })

/** One list per category and count; started entries by total, the others after them without a rank. */
fun contestLists(c: CContest): List<RankList> = byCategory(c.entries, { it.category }, { it.count }).map { (k, es) ->
    val (started, rest) = es.partition { it.started }
    RankList(k.first, k.second,
        ranked(started, { it.total }, { it.personId }).map { (r, e) -> RankRow(r, e.personId, e.total, e.graded) } +
            rest.sortedBy { it.personId }.map { RankRow(null, it.personId, 0, 0) })
}

data class BestRow(val rank: Int, val personId: String, val total: Int, val contestId: String, val starts: Int)
data class ClubRow(val rank: Int, val personId: String, val average: Int, val category: String, val contestId: String, val starts: Int)
data class SeasonList(val category: String, val count: Int, val rows: List<BestRow>)
data class SeasonView(val lists: List<SeasonList>, val club: List<ClubRow>)

/** A started entry of a closed contest. */
private class Start(val c: CContest, val e: CEntry)

private val EARLIER = compareBy<Start>({ it.c.date }, { it.c.id })
private fun closedStarts(contests: List<CContest>) = contests.filter { it.status == ContestStatus.closed }.flatMap { c -> c.entries.filter { it.started }.map { Start(c, it) } }
private fun best(starts: List<Start>, value: (Start) -> Int) = starts.sortedWith(compareByDescending(value).then(EARLIER)).first()

fun seasonView(contests: List<CContest>, from: String, to: String): SeasonView {
    val starts = closedStarts(contests.filter { it.date in from..to })
    val lists = byCategory(starts, { it.e.category }, { it.e.count }).map { (k, ss) ->
        val bests = ss.groupBy { it.e.personId }.map { (p, mine) -> best(mine) { it.e.total }.let { b -> BestRow(0, p, b.e.total, b.c.id, mine.size) } }
        SeasonList(k.first, k.second, ranked(bests, { it.total }, { it.personId }).map { (r, b) -> b.copy(rank = r) })
    }
    val club = starts.groupBy { it.e.personId }.map { (p, mine) -> best(mine) { it.e.average }.let { b -> ClubRow(0, p, b.e.average, b.e.category, b.c.id, mine.size) } }
    return SeasonView(lists, ranked(club, { it.average }, { it.personId }).map { (r, b) -> b.copy(rank = r) })
}

data class BestTotal(val total: Int, val contestId: String)
data class BestGrade(val value: Int, val contestId: String)
data class TotalBest(val category: String, val count: Int, val personal: BestTotal, val season: BestTotal?)
data class GradeBest(val category: String, val discipline: String, val personal: BestGrade, val season: BestGrade?)
data class GymnastView(val bests: List<TotalBest>, val disciplines: List<GradeBest>)

/** The contests of one gymnast (all seasons): bests per category and count by total, and per category and apparatus by grade; the season best is null without a start in [from]..[to]. */
fun gymnastView(contests: List<CContest>, from: String, to: String, personId: String): GymnastView {
    val all = closedStarts(contests).filter { it.e.personId == personId }
    fun inSeason(ss: List<Start>) = ss.filter { it.c.date in from..to }
    val bests = byCategory(all, { it.e.category }, { it.e.count }).map { (k, ss) ->
        fun of(l: List<Start>) = l.takeIf { it.isNotEmpty() }?.let { b -> best(b) { it.e.total }.let { BestTotal(it.e.total, it.c.id) } }
        TotalBest(k.first, k.second, of(ss)!!, of(inSeason(ss)))
    }
    val disciplines = all.flatMap { s -> s.e.scores.filterKeys { it in s.e.disciplines }.map { (d, v) -> Triple(s, d, v) } }
        .groupBy { it.first.e.category to it.second }.toSortedMap(compareBy<Pair<String, String>, String>(categoryOrder()) { it.first }.thenBy(disciplineOrder()) { it.second })
        .map { (k, gs) ->
            fun of(l: List<Triple<Start, String, Int>>) = l.sortedWith(compareByDescending<Triple<Start, String, Int>> { it.third }.thenBy { it.first.c.date }.thenBy { it.first.c.id }).firstOrNull()?.let { BestGrade(it.third, it.first.c.id) }
            GradeBest(k.first, k.second, of(gs)!!, of(gs.filter { it.first.c.date in from..to }))
        }
    return GymnastView(bests, disciplines)
}

/** «25 von 44 Noten»: grades given and grades expected, counting each entry's own apparatus (amendment 2). */
fun progress(c: CContest) = c.entries.sumOf { it.graded } to c.entries.sumOf { it.count }

/** 935 as «9.35». */
fun formatGrade(n: Int) = "${n / 100}.${"%02d".format(n % 100)}"

/**
 * A typed grade in hundredths, or null when it is none: «9.35» and «9,35» are 9.35; digits alone are hundredths from three digits on («935»),
 * one or two digits are whole points («9» is 9.00, «11» is over the maximum). Same rule as the web parse; 0.00 to the preset's maximum. The caller handles an empty text.
 */
fun parseGrade(text: String): Int? {
    val t = text.trim()
    val sep = Regex("(\\d{1,2})[.,](\\d{0,2})").matchEntire(t)
    val n = when {
        sep != null -> sep.groupValues[1].toInt() * 100 + sep.groupValues[2].padEnd(2, '0').toInt()
        Regex("\\d{1,2}").matches(t) -> t.toInt() * 100
        Regex("\\d{3,4}").matches(t) -> t.toInt()
        else -> return null
    }
    return n.takeIf { it <= Packet.scoreMax }
}

/** The stored form of a grade (crypto spec §5, `contest_score|value`): decimal digits, no sign, no leading zero; null where [text] is none. */
fun gradeOfSealed(text: String): Int? = if (Regex("0|[1-9]\\d{0,5}").matches(text)) text.toInt().takeIf { it <= Packet.scoreMax } else null
