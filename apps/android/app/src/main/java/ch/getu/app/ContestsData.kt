package ch.getu.app

import androidx.compose.runtime.mutableStateMapOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.getu.api.models.Contest
import ch.getu.api.models.Season
import ch.getu.app.crypto.Field
import ch.getu.app.crypto.Fields
import ch.getu.app.crypto.KeyFlow
import ch.getu.app.crypto.KeysLocked
import ch.getu.app.crypto.NotReleased
import ch.getu.app.crypto.ScoreSave
import ch.getu.api.infrastructure.Serializer
import ch.getu.api.models.ContestScore
import ch.getu.app.logic.GradeConflict
import ch.getu.app.logic.GradeIo
import ch.getu.app.logic.GradeRow
import ch.getu.app.logic.GradeSaver
import ch.getu.app.logic.GradeState
import ch.getu.app.logic.formatGrade
import kotlinx.serialization.json.JsonNull
import ch.getu.app.crypto.ReadOnlyScope
import ch.getu.app.crypto.UNREADABLE
import ch.getu.app.logic.CContest
import ch.getu.app.logic.CEntry
import ch.getu.app.logic.ContestStatus
import ch.getu.app.logic.DEFAULT_SEASON
import ch.getu.app.logic.SeasonSpan
import ch.getu.app.logic.gradeOfSealed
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

private fun gradeRow(s: ContestScore) = GradeRow(s.id.toString(), try { gradeOfSealed(ContestCrypto.open(Fields.CONTEST_SCORE, s.id, s.valueCt)) } catch (x: Exception) { null }, s.valueCt)

/** A refused grade save: the newer grade where the server names it, else the failure as it is. */
private fun conflictOf(e: ApiError): Exception {
    val current = e.current ?: return e
    if (e.code != "list_stale") return e
    return GradeConflict(if (current is JsonNull) null else gradeRow(Serializer.kotlinxSerializationJson.decodeFromJsonElement(ContestScore.serializer(), current)))
}

/** A contest as the server sent it, opened; the second value counts the grades that did not open to a valid value. A name or category that does not open shows as [UNREADABLE]. */
fun openContest(c: Contest): Pair<CContest, Int> {
    var bad = 0
    fun text(f: Field, id: UUID, ct: String) = try { ContestCrypto.open(f, id, ct) } catch (e: Exception) { UNREADABLE }
    val entries = c.propertyEntries.map { e ->
        val rows = e.scores.associate { it.discipline to gradeRow(it) }
        bad += rows.values.count { it.value == null }
        val scores = rows.mapNotNull { (d, r) -> r.value?.let { d to it } }.toMap()
        CEntry(e.personId.toString(), text(Fields.CONTEST_CATEGORY, e.id, e.categoryCt), e.disciplines, scores, e.id.toString(), rows)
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

/** Writes run beyond the screen: a grade typed just before «zurück» still goes out. */
private val saves = CoroutineScope(SupervisorJob() + Dispatchers.Main)

/** Refresh interval of a live contest (ADR 0019 decision 6); tests shorten it. */
var contestRefreshMs = 15_000L

/** Clock of «vor N Sekunden»; tests fix it. */
var contestClock: () -> Long = System::currentTimeMillis

/** The contest on screen and those left with unsaved grades, so that a switch of the view (ADR 0025), a logout or a club change can send, drop or ask. */
val openGrades = mutableSetOf<ContestViewModel>()

/** The identity [openGrades] were typed as. */
var gradesOwner: String? = null

fun unsavedGrades() = openGrades.any { it.drafts.isNotEmpty() }

/** True while the view changes: a grade sent now could be saved under the other identity. */
var gradesHeld = false

/** Sends the typed grades and waits for the saves; false if one is invalid or did not save, which stays in its field. */
suspend fun sendGrades(): Boolean {
    openGrades.toList().forEach { it.commitAll() }
    saves.coroutineContext.job.children.toList().joinAll()
    return !unsavedGrades()
}

/** Drops what is still typed, so that it is never sent as someone else; true if there was something. */
fun dropGrades(): Boolean = unsavedGrades().also { openGrades.forEach { it.dropAll() } }

class ContestViewModel : ViewModel() {
    data class State(val contest: CContest? = null, val who: Map<UUID, Who> = emptyMap(), val notice: String = "", val atMs: Long = 0, val refreshing: Boolean = false)

    val state = MutableStateFlow(State())

    /** One saver per «person|discipline» that was focused or typed in. */
    private val savers = mutableStateMapOf<String, GradeSaver>()
    private var id = UUID(0, 0)

    /** The fields with something unsent or unsaved. */
    val drafts: Map<String, GradeSaver> get() = savers.filterValues { it.dirty }

    fun saver(key: String): GradeSaver? = savers[key]

    private fun saverOf(key: String) = savers.getOrPut(key) { GradeSaver(saves) { io(key) } }

    /** Takes over what an earlier visit of the same contest could not save; a save still on its way stays where its answer lands. */
    fun adopt(contest: UUID) = openGrades.filter { it !== this && it.id == contest }.forEach { old ->
        old.drafts.filterValues { it.state != GradeState.Saving }.forEach { (k, v) -> old.savers.remove(k); savers[k] = v.also { it.io = { io(k) } } }
        if (old.drafts.isEmpty()) openGrades -= old
    }

    // A grade that did not save outlives its screen, for the question at logout and club change.
    override fun onCleared() { if (drafts.isEmpty()) openGrades -= this }

    /** Counts finished saves: an answer that began before one may hold the old grade and is dropped. */
    private var version = 0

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

    private fun entry(person: String) = state.value.contest?.entries?.firstOrNull { it.personId == person }

    /** The field was entered: a later save is checked against the grade shown now. */
    fun focus(key: String) = saverOf(key).focus()

    fun edit(key: String, text: String) {
        val (person, discipline) = key.split('|')
        saverOf(key).type(text, entry(person)?.scores?.get(discipline)?.let(::formatGrade).orEmpty())
    }

    /** The field was left: what was typed goes out; empty clears the grade that was seen. */
    fun commit(key: String) { if (!gradesHeld) savers[key]?.blur() }

    fun retry(key: String) { if (!gradesHeld) savers[key]?.retry() }

    fun keepMine(key: String) { if (!gradesHeld) savers[key]?.keepMine() }

    fun keepTheirs(key: String) { savers[key]?.keepTheirs() }

    fun commitAll() { if (!gradesHeld) savers.values.toList().forEach { it.flush() } }

    /** Drops what is typed, so that it is never sent. */
    fun dropAll() = savers.values.forEach { it.drop() }

    /** The row of one place in the contest on screen. */
    private fun put(person: String, discipline: String, row: GradeRow?) {
        version++
        state.update { s -> s.copy(contest = s.contest?.let { c -> c.copy(entries = c.entries.map { e ->
            if (e.personId != person) e else e.copy(
                scores = row?.value?.let { e.scores + (discipline to it) } ?: (e.scores - discipline),
                rows = if (row == null) e.rows - discipline else e.rows + (discipline to row),
            )
        }) }) }
    }

    private fun io(key: String): GradeIo {
        val (person, discipline) = key.split('|')
        val api = GetuApp.api
        return GradeIo(
            entry(person)?.rows?.get(discipline),
            save = { env, base ->
                try {
                    if (env == null) {
                        api.call { api.later.clearContestScore(id, UUID.fromString(person), discipline, base?.ct) }
                        null.also { put(person, discipline, null) }
                    } else {
                        val ct = env.ct ?: ContestCrypto.seal(Fields.CONTEST_SCORE, UUID.fromString(env.id), env.value.toString())?.also { env.ct = it } ?: throw ApiError(409, "key_setup_required")
                        api.call { api.later.putContestScore(id, UUID.fromString(person), discipline, ScoreSave(env.id, ct, base?.ct)) }
                        GradeRow(env.id, env.value, ct).also { put(person, discipline, it) }
                    }
                } catch (e: ApiError) {
                    if (e.code == "key_epoch_stale") env?.ct = null
                    throw conflictOf(e).also { if (it is GradeConflict) put(person, discipline, it.current) } // The field shows the newer grade beside the typed one.
                }
            },
            why = { failure ->
                val code = (failure as? ApiError)?.code
                state.update { it.copy(notice = when {
                    failure is NotReleased || failure is KeysLocked -> (failure as ReadOnlyScope).text
                    failure is ReadOnlyScope -> "Dieses Gerät kann gerade nichts Verschlüsseltes speichern. Das Banner oben sagt, warum."
                    code == "contest_not_live" -> "Der Wettkampf ist nicht mehr live. Dann speichert nur die Hauptleitung Noten."
                    code == "key_setup_required" || code == "key_epoch_stale" -> KEYS_MISSING
                    else -> it.notice
                }) }
                if (code == "contest_not_live" || code == "list_stale") viewModelScope.launch { load(id, silent = true) }
            },
            answered = { it is ApiError && it.status in 1..499 },
        )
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
