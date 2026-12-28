package ch.getu.app.logic

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

// Same rules as `apps/web/src/gradeSave.ts`, with the same test cases.

/** A stored grade as read; [value] is null when this device cannot open it. */
data class GradeRow(val id: String, val value: Int?, val ct: String)

/** What a save writes. [ct] is set by the first send and kept, so a retry sends the same envelope and the server knows its own save again. */
class GradeEnvelope(val id: String, val value: Int, var ct: String? = null)

/** A save refused because somebody else's grade (null: they removed it) is stored there now. */
class GradeConflict(val current: GradeRow?) : Exception("list_stale")

enum class GradeState { Editing, Invalid, Saving, Failed }

const val GRADE_UNREADABLE = "Hier ist schon eine Note gespeichert, die du nicht lesen kannst."

/**
 * [base] is the stored row as last read. [save] writes `env`, or clears the grade when it is null, against the row `base`, and answers with the new row.
 * [why] records a refusal; [answered] is true when the failure is the server's refusal, so nothing can have been stored.
 */
class GradeIo(
    val base: GradeRow?,
    val save: suspend (env: GradeEnvelope?, base: GradeRow?) -> GradeRow?,
    val why: (Exception) -> Unit = {},
    val answered: (Exception) -> Boolean = { false },
)

/** The row a user saw, which may be none: null as a whole means nothing was seen yet. */
private class Seen(val row: GradeRow?)

/** The text and the saves of one grade field. It outlives the field, so a typed or refused grade is still there after the field was hidden. */
class GradeSaver(private val scope: CoroutineScope, var io: () -> GradeIo) {
    /** Null: nothing typed, the field shows what is stored. */
    var text by mutableStateOf<String?>(null)
        private set
    var state by mutableStateOf(GradeState.Editing)
        private set
    /** Set after a conflict until the user says which grade stays. */
    var theirs by mutableStateOf<Conflict?>(null)
        private set
    /** Why it failed, where a resend cannot help. */
    var note by mutableStateOf("")
        private set
    class Conflict(val row: GradeRow?)

    private var edited by mutableStateOf(false)
    /** Unsent or unsaved: what leaving would lose. */
    val dirty get() = text != null && edited

    private var dropped = false
    private var newId: String? = null // Kept over retries: a save whose answer was lost must not come back under a second id.
    private val mutex = Mutex()
    private var pending: Pair<String, Deferred<Boolean>>? = null
    private var sentLast: String? = null
    private var saved: Seen? = null // Newer than the stored grade while saves are queued.
    private var base: Seen? = null // The stored row when editing began: a later refresh must not turn a save into a silent overwrite.
    private var env: GradeEnvelope? = null
    private val sent = HashSet<String>() // Envelopes that may have arrived although the answer did not.
    private var unsure: GradeRow? = null // The last of them: the server may hold it although the cell looks empty.

    private fun clear() { text = null; base = null; edited = false; theirs = null; note = ""; state = GradeState.Editing }

    fun focus() { if (text == null) base = Seen(io().base) }

    fun type(value: String, shown: String) {
        dropped = false
        if (base == null) base = Seen(io().base)
        edited = value != shown || pending != null || unsure != null
        text = value
        theirs = null
        note = ""
        if (state != GradeState.Saving) state = GradeState.Editing
    }

    fun blur() {
        val t = text ?: run { base = null; return }
        // Not edited: after a refresh the text from the focus is an old grade and must not be sent.
        if (!edited) return clear()
        if (!(state == GradeState.Failed && sentLast == t)) commit(t)
    }

    fun retry() { text?.let(::commit) }

    /** Sends what is typed, also a failed one again (never over a newer grade); null when there is nothing to send. */
    fun flush(): Deferred<Boolean>? = text?.takeIf { edited }?.let(::commit)

    /** After a conflict: the typed grade replaces theirs. */
    fun keepMine() {
        val other = theirs ?: return
        val t = text ?: run { base = null; return }
        base = Seen(other.row)
        theirs = null
        state = GradeState.Editing
        commit(t)
    }

    /** After a conflict: theirs stays and the typed one goes. */
    fun keepTheirs() = clear()

    fun drop() { dropped = true; clear() }

    /** One save at a time, in the order asked; leaving the field and a switch of view may ask for the same text at once, which is sent once. */
    private fun commit(value: String): Deferred<Boolean> {
        pending?.let { (t, job) -> if (t == value) return job }
        val job = scope.async(start = CoroutineStart.LAZY) { mutex.withLock { send(value) } }
        pending = value to job
        job.invokeOnCompletion { if (pending?.second === job) { pending = null; saved = null } }
        job.start()
        return job
    }

    private suspend fun send(typed: String): Boolean {
        if (dropped) return false
        val now = io()
        val value = if (typed.isBlank()) null else parseGrade(typed) ?: run { state = GradeState.Invalid; return false }
        // Text typed or queued after this save stays.
        fun done() { state = GradeState.Editing; if (text == typed && pending?.first == typed) clear() }
        var seen = if (base == null) now.base else base!!.row
        // A first grade whose answer was lost is cleared under its own envelope.
        if (value == null && seen == null && unsure != null) seen = unsure
        // Clearing a field the user saw empty clears nothing, whatever somebody else entered meanwhile.
        else if ((value == null && seen == null) || ((seen == null || seen.value != null) && value == (if (saved != null) saved!!.row?.value else now.base?.value))) { done(); return true }
        if (seen != null && seen.value == null) { note = GRADE_UNREADABLE; state = GradeState.Failed; return false }
        val id = seen?.id ?: newId ?: UUID.randomUUID().toString().also { newId = it }
        val mine = value?.let { v -> env?.takeIf { it.value == v && it.id == id } ?: GradeEnvelope(id, v).also { env = it } }
        sentLast = typed
        state = GradeState.Saving
        theirs = null
        note = ""
        try {
            val row = now.save(mine, seen)
            base = Seen(row)
            saved = Seen(row)
            unsure = null
            done()
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Without an answer from the server the envelope may have been stored.
            val ct = mine?.ct
            if (ct != null && e !is GradeConflict && !now.answered(e)) unsure = GradeRow(mine.id, mine.value, ct)
            if (e !is GradeConflict) { state = GradeState.Failed; now.why(e); return false }
            val current = e.current
            // Our own save whose answer was lost, not somebody else's grade.
            if (current != null && current.ct in sent) { base = Seen(current); return send(typed) }
            state = GradeState.Failed
            // A grade this device cannot open is never offered for overwriting.
            if (current != null && current.value == null) note = GRADE_UNREADABLE else theirs = Conflict(current)
            return false
        } finally {
            mine?.ct?.let(sent::add)
        }
    }
}
