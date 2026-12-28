package ch.getu.app

import androidx.compose.runtime.mutableStateMapOf
import androidx.lifecycle.ViewModel
import ch.getu.api.models.Contest
import ch.getu.api.models.PutContestScoreRequest
import ch.getu.api.models.Season
import ch.getu.app.crypto.Field
import ch.getu.app.crypto.Fields
import ch.getu.app.crypto.KeyFlow
import ch.getu.app.crypto.ReadOnlyScope
import ch.getu.app.crypto.UNREADABLE
import ch.getu.app.logic.CContest
import ch.getu.app.logic.CEntry
import ch.getu.app.logic.ContestStatus
import ch.getu.app.logic.DEFAULT_SEASON
import ch.getu.app.logic.SeasonSpan
import ch.getu.app.logic.gradeOfSealed
import ch.getu.app.logic.parseGrade
import ch.getu.app.logic.seasonOf
import ch.getu.app.logic.seasonStarting
import ch.getu.app.logic.today
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.UUID

// Contests (ADR 0019): the sealed values opened where a screen loads them, the grade a coach types sealed where it is saved. The ranking itself is `logic/Contests.kt`.

/** What the contest screens need of the club keys; tests replace it, as they do `GetuApp.openUrl`. */
object ContestCrypto {
    var ready: () -> Boolean = { GetuApp.keys.clubKeys.isNotEmpty() }
    var open: (Field, UUID, String) -> String = { f, r, ct -> GetuApp.keys.open(f, r, ct) }
    var seal: (Field, UUID, String) -> String? = { f, r, v -> GetuApp.keys.seal(f, r, v) }
}

const val KEYS_MISSING = "Die Schlüssel deines Vereins sind noch nicht eingerichtet. Wettkämpfe sind verschlüsselt: Ein Admin richtet die Schlüssel in der Web-App ein, danach meldest du dich hier neu an."
private const val NOT_LOADED = "Die Wettkämpfe konnten nicht geladen werden."
private const val BAD_GRADES = "Einzelne Noten lassen sich nicht lesen und fehlen in der Rangliste."

/** A contest as the server sent it, opened; the second value counts the grades that did not open to a valid value. A name or category that does not open shows as [UNREADABLE]. */
fun openContest(c: Contest): Pair<CContest, Int> {
    var bad = 0
    fun text(f: Field, id: UUID, ct: String) = try { ContestCrypto.open(f, id, ct) } catch (e: Exception) { UNREADABLE }
    val entries = c.propertyEntries.map { e ->
        val scores = HashMap<String, Int>()
        for (s in e.scores) {
            val v = try { gradeOfSealed(ContestCrypto.open(Fields.CONTEST_SCORE, s.id, s.valueCt)) } catch (x: Exception) { null }
            if (v == null) bad++ else scores[s.discipline] = v
        }
        CEntry(e.personId.toString(), text(Fields.CONTEST_CATEGORY, e.id, e.categoryCt), e.disciplines, scores, e.id.toString(), e.scores.associate { it.discipline to it.id.toString() })
    }
    return CContest(c.id.toString(), c.date.toString(), c.status, c.disciplines, entries, text(Fields.CONTEST_NAME, c.id, c.nameCt)) to bad
}

/** The name of a participant and the group shown beside it. */
data class Who(val name: String, val group: String?)

suspend fun loadWho(api: Api, keys: KeyFlow): Map<UUID, Who> {
    val names = peopleNames(api, keys)
    val groups = runCatching { api.call { api.schedule.listGroups() } }.getOrDefault(emptyList()).associate { it.id to keys.shown(it).name }
    return runCatching { api.call { api.participants.listParticipants(archived = true) } }.getOrDefault(emptyList())
        .associate { it.id to Who(names[it.id] ?: it.name, it.groupIds.firstNotNullOfOrNull { g -> groups[g] }) }
}

suspend fun loadSeason(api: Api): Season = try { api.call { api.system.getSeason() } } catch (e: ApiError) { DEFAULT_SEASON }

/** The contests of a date range (the club's season), opened, and how many grades did not open. */
suspend fun loadContests(api: Api, from: String, to: String): Pair<List<CContest>, Int> =
    api.call { api.contests.listContests(from = LocalDate.parse(from), to = LocalDate.parse(to)) }.map(::openContest).let { o -> o.map { it.first } to o.sumOf { it.second } }

/** The contests of the current season for the Start tiles: none without keys, and a failure is no tile. */
suspend fun seasonContests(api: Api): List<CContest> {
    GetuApp.keys.clubLoaded()
    if (!ContestCrypto.ready()) return emptyList()
    val s = seasonOf(loadSeason(api), today())
    return runCatching { loadContests(api, s.from, s.to).first }.getOrDefault(emptyList())
}

/** The list of contests and the Jahresrangliste: both show the contests of one season. */
class ContestsViewModel : ViewModel() {
    data class State(val season: Season = DEFAULT_SEASON, val span: SeasonSpan? = null, val contests: List<CContest>? = null, val who: Map<UUID, Who> = emptyMap(), val notice: String = "", val refreshing: Boolean = false)

    val state = MutableStateFlow(State())

    /** [year] is the year the season starts in; null: the current one. */
    suspend fun load(year: Int? = state.value.span?.year) {
        val api = GetuApp.api
        GetuApp.keys.clubLoaded()
        if (!ContestCrypto.ready()) return state.update { it.copy(contests = null, notice = KEYS_MISSING, refreshing = false) }
        state.update { it.copy(refreshing = true) }
        try {
            val season = loadSeason(api)
            val span = seasonStarting(season, year ?: seasonOf(season, today()).year)
            val (contests, bad) = loadContests(api, span.from, span.to)
            val who = state.value.who.ifEmpty { loadWho(api, GetuApp.keys) }
            state.update { State(season, span, contests, who, if (bad > 0) BAD_GRADES else "") }
        } catch (e: ApiError) {
            state.update { it.copy(notice = NOT_LOADED, refreshing = false) }
        }
    }
}

enum class GradeState { Editing, Invalid, Saving, Failed }

/** A grade being typed or not saved yet; the refresh never replaces it. [id] is the row id of a new grade, kept for a resend. [seq] tells a late answer which draft it belongs to. */
class GradeDraft(val text: String, val state: GradeState, val seq: Int, val id: UUID? = null)

/** Writes run beyond the screen: a grade typed just before «zurück» still goes out. */
private val saves = CoroutineScope(SupervisorJob() + Dispatchers.Main)

/** Refresh interval of a live contest (ADR 0019 decision 6); tests shorten it. */
var contestRefreshMs = 15_000L

/** Clock of «vor N Sekunden»; tests fix it. */
var contestClock: () -> Long = System::currentTimeMillis

/** The contest on screen, or the last one left with unsaved grades, so that a switch of the view (ADR 0025) can send or drop the typed grades. */
var openGrades: ContestViewModel? = null

/** True while the view changes: a grade sent now could be saved under the other identity. */
var gradesHeld = false

/** Sends the typed grades and waits for the saves; false if one is invalid or did not save, which stays in its field. */
suspend fun sendGrades(): Boolean {
    openGrades?.commitAll()
    saves.coroutineContext.job.children.toList().joinAll()
    return openGrades?.drafts?.isNotEmpty() != true
}

/** Drops what is still typed, so that it is never sent as someone else; true if there was something. */
fun dropGrades(): Boolean = openGrades?.drafts?.let { d -> d.isNotEmpty().also { d.clear() } } == true

class ContestViewModel : ViewModel() {
    data class State(val contest: CContest? = null, val who: Map<UUID, Who> = emptyMap(), val notice: String = "", val atMs: Long = 0, val refreshing: Boolean = false)

    val state = MutableStateFlow(State())

    /** GradeDraft per «person|discipline». */
    val drafts = mutableStateMapOf<String, GradeDraft>()
    private var id = UUID(0, 0)
    private var seq = 0
    /** Counts finished saves: an answer that began before one may hold the old grade and is dropped. */
    private var version = 0

    override fun onCleared() { if (openGrades === this) openGrades = null }

    suspend fun load(id: UUID, silent: Boolean = false) {
        this.id = id
        val api = GetuApp.api
        GetuApp.keys.clubLoaded()
        if (!ContestCrypto.ready()) return state.update { it.copy(notice = KEYS_MISSING) }
        val v = version
        if (!silent) state.update { it.copy(refreshing = true) }
        try {
            val (c, bad) = openContest(api.call { api.contests.getContest(id) })
            val who = state.value.who.ifEmpty { loadWho(api, GetuApp.keys) }
            if (v == version) state.update { State(c, who, if (bad > 0) BAD_GRADES else "", contestClock()) }
            else state.update { it.copy(refreshing = false) }
        } catch (e: ApiError) {
            state.update { it.copy(notice = if (silent) it.notice else NOT_LOADED, refreshing = false) }
        }
    }

    fun edit(key: String, text: String) { drafts[key] = GradeDraft(text, GradeState.Editing, ++seq, drafts[key]?.id) }

    /** «Nochmals senden»: the same text again, with the same row id. */
    fun retry(key: String) { drafts[key]?.takeIf { it.state == GradeState.Failed }?.let { drafts[key] = GradeDraft(it.text, GradeState.Editing, ++seq, it.id) }; commit(key) }

    /** The typed text goes out (after the field was left); empty clears a stored grade, none or a stored equal one drops the draft. */
    fun commit(key: String) {
        if (gradesHeld) return
        val d = drafts[key]?.takeIf { it.state == GradeState.Editing } ?: return
        val (person, discipline) = key.split('|')
        val old = state.value.contest?.entries?.firstOrNull { it.personId == person }?.scores?.get(discipline)
        val text = d.text.trim()
        val value = parseGrade(text)
        when {
            text.isEmpty() -> if (old == null) drafts.remove(key) else save(key, d, person, discipline, null)
            value == null -> drafts[key] = GradeDraft(d.text, GradeState.Invalid, d.seq, d.id)
            value == old -> drafts.remove(key)
            else -> save(key, d, person, discipline, value)
        }
    }

    fun commitAll() = drafts.keys.toList().forEach(::commit)

    private fun save(key: String, d: GradeDraft, person: String, discipline: String, value: Int?) {
        val mine = GradeDraft(d.text, GradeState.Saving, ++seq, d.id ?: UUID.randomUUID())
        drafts[key] = mine
        val api = GetuApp.api
        saves.launch {
            val rowId = state.value.contest?.entries?.firstOrNull { it.personId == person }?.scoreIds?.get(discipline)?.let(UUID::fromString) ?: mine.id!!
            var failure: Exception? = null
            try {
                if (value == null) api.call { api.contests.clearContestScore(id, UUID.fromString(person), discipline) }
                else {
                    val ct = ContestCrypto.seal(Fields.CONTEST_SCORE, rowId, value.toString()) ?: throw ApiError(409, "key_setup_required")
                    api.call { api.contests.putContestScore(id, UUID.fromString(person), discipline, PutContestScoreRequest(rowId, ct)) }
                }
            } catch (e: Exception) { failure = e }
            if (failure == null) {
                version++
                state.update { s -> s.copy(contest = s.contest?.let { c -> c.copy(entries = c.entries.map { e ->
                    if (e.personId != person) e else e.copy(scores = if (value == null) e.scores - discipline else e.scores + (discipline to value), scoreIds = if (value == null) e.scoreIds - discipline else e.scoreIds + (discipline to rowId.toString()))
                }) }) }
                if (drafts[key]?.seq == mine.seq) drafts.remove(key)
            } else {
                if (drafts[key]?.seq == mine.seq) drafts[key] = GradeDraft(mine.text, GradeState.Failed, mine.seq, mine.id)
                val code = (failure as? ApiError)?.code
                state.update { it.copy(notice = when {
                    failure is ReadOnlyScope -> "Dieses Gerät kann gerade nichts Verschlüsseltes speichern. Das Banner oben sagt, warum."
                    code == "contest_not_live" -> "Der Wettkampf ist nicht mehr live. Dann speichert nur die Hauptleitung Noten."
                    code == "key_setup_required" || code == "key_epoch_stale" -> KEYS_MISSING
                    else -> it.notice
                }) }
                if (code == "contest_not_live" || code == "list_stale") load(id, silent = true)
            }
        }
    }
}

/** One gymnast over all seasons (`GET /contests?personId=`): the contests carry only their entry. */
class GymnastViewModel : ViewModel() {
    data class State(val contests: List<CContest>? = null, val who: Who? = null, val span: SeasonSpan? = null, val notice: String = "", val refreshing: Boolean = false)

    val state = MutableStateFlow(State())

    suspend fun load(personId: UUID) {
        val api = GetuApp.api
        GetuApp.keys.clubLoaded()
        if (!ContestCrypto.ready()) return state.update { it.copy(notice = KEYS_MISSING, refreshing = false) }
        state.update { it.copy(refreshing = true) }
        try {
            val span = seasonOf(loadSeason(api), today())
            val opened = api.call { api.contests.listContests(personId = personId) }.map(::openContest)
            val who = loadWho(api, GetuApp.keys)[personId]
            state.update { State(opened.map { it.first }, who, span, if (opened.any { it.second > 0 }) BAD_GRADES else "") }
        } catch (e: ApiError) {
            state.update { it.copy(notice = NOT_LOADED, refreshing = false) }
        }
    }
}
