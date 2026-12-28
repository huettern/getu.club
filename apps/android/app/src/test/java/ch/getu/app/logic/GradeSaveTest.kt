package ch.getu.app.logic

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The cases of `apps/web/src/gradeSave.test.ts`, in its order. */
class GradeSaveTest {
    /** A grade row as read; `ct` stands for its envelope. */
    private fun row(value: Int, ct: String = "ct$value", id: String = "row") = GradeRow(id, value, ct)

    private class Call(val value: Int?, val id: String?, val ct: String?, val expected: String?, val env: GradeEnvelope?) {
        val answer = CompletableDeferred<GradeRow?>()
        fun ok() { answer.complete(env?.let { GradeRow(it.id, it.value, it.ct!!) }) }
        fun fail(e: Exception = java.io.IOException("offline")) { answer.completeExceptionally(e) }
    }

    /** A server whose answers the test gives one by one; with `Unconfined` everything runs as soon as it can, on this thread. */
    private class Setup(var stored: GradeRow?) {
        val calls = mutableListOf<Call>()
        private var sealed = 0
        val saver: GradeSaver = GradeSaver(CoroutineScope(Dispatchers.Unconfined)) {
            GradeIo(stored, { env, base ->
                if (env != null && env.ct == null) env.ct = "sealed${++sealed}"
                val call = Call(env?.value, env?.id ?: base?.id, env?.ct, base?.ct, env)
                calls += call
                call.answer.await()
            })
        }
        fun type(t: String) = saver.type(t, "")
    }

    private fun setup(stored: GradeRow? = null) = Setup(stored)

    @Test fun sendsACorrectionAfterTheSaveInFlightUnderTheSameIdAndKeepsTheNewerText() {
        val s = setup()
        s.type("935"); s.saver.blur()
        s.type("945"); s.saver.blur()
        assertEquals(1, s.calls.size)
        s.calls[0].ok()
        assertEquals("945", s.saver.text)
        assertEquals(945, s.calls[1].value)
        assertEquals(s.calls[0].id, s.calls[1].id)
        s.calls[1].ok()
        assertNull(s.saver.text)
        assertFalse(s.saver.dirty)
    }

    @Test fun keepsAFailedGradeAsADraftAndRetriesWhatWasTypedNeverAnEmptyValue() {
        val s = setup()
        s.type("935"); s.saver.blur()
        s.calls[0].fail()
        assertEquals("935", s.saver.text)
        assertEquals(GradeState.Failed, s.saver.state)
        s.saver.blur()
        assertEquals(1, s.calls.size) // leaving the field again does not resend
        val flushed = s.saver.flush()!!
        s.calls[1].ok()
        assertTrue(kotlinx.coroutines.runBlocking { flushed.await() })
        assertEquals(935, s.calls[1].value)
        assertEquals(s.calls[0].id, s.calls[1].id)
        s.saver.retry()
        assertEquals(2, s.calls.size)
    }

    @Test fun sendsNothingThatWasDiscarded() {
        val s = setup()
        s.type("935"); s.saver.blur()
        s.type("945"); s.saver.blur()
        s.saver.drop()
        s.calls[0].ok()
        assertEquals(1, s.calls.size)
    }

    @Test fun countsAGradeTypedAfterADiscardAsADraftAgain() {
        val s = setup()
        s.type("935"); s.saver.drop()
        s.type("945")
        assertTrue(s.saver.dirty)
        val flushed = s.saver.flush()!!
        s.calls[0].ok()
        assertTrue(kotlinx.coroutines.runBlocking { flushed.await() })
        assertEquals(945, s.calls[0].value)
    }

    @Test fun sendsNothingWhenAnUneditedFieldIsLeftAfterARefreshBroughtANewerGrade() {
        val s = setup(row(900))
        s.saver.focus()
        s.stored = row(950)
        s.saver.blur()
        assertEquals(0, s.calls.size)
        assertNull(s.saver.text)
    }

    @Test fun sendsTheEnvelopeTheUserSawNotOneOfALaterRefreshAndTheSameEnvelopeOnARetry() {
        val s = setup(row(900))
        s.saver.focus()
        s.stored = row(950)
        s.saver.type("8.00", "9.50"); s.saver.blur()
        s.calls[0].fail()
        s.saver.retry()
        assertEquals(listOf("ct900" to "sealed1", "ct900" to "sealed1"), s.calls.map { it.expected to it.ct })
    }

    @Test fun showsANewerGradeAndOverwritesItOnlyWhenTheUserSaysSo() {
        val s = setup(row(900))
        s.type("8.00"); s.saver.blur()
        s.calls[0].fail(GradeConflict(row(950)))
        assertEquals("8.00", s.saver.text)
        assertEquals(GradeState.Failed, s.saver.state)
        assertEquals(950, s.saver.theirs!!.row!!.value)
        s.saver.blur()
        val flushed = s.saver.flush()!!
        s.calls[1].fail(GradeConflict(row(950)))
        assertFalse(kotlinx.coroutines.runBlocking { flushed.await() }) // leaving sends nothing over theirs
        assertEquals("ct900", s.calls[1].expected)
        s.saver.keepMine()
        assertEquals(800, s.calls[2].value)
        assertEquals("ct950", s.calls[2].expected)
        s.calls[2].ok()
        assertNull(s.saver.text)
        s.type("7.00"); s.saver.blur()
        s.calls[3].fail(GradeConflict(null))
        s.saver.keepTheirs()
        assertNull(s.saver.text)
        assertFalse(s.saver.dirty)
    }

    @Test fun takesItsOwnSaveWhoseAnswerWasLostForItsOwn() {
        val s = setup()
        s.type("935"); s.saver.blur()
        s.calls[0].fail()
        s.type("945"); s.saver.blur()
        s.calls[1].fail(GradeConflict(row(935, s.calls[0].ct!!, s.calls[0].id!!)))
        assertEquals(945, s.calls[2].value)
        assertEquals(s.calls[0].ct, s.calls[2].expected)
        s.calls[2].ok()
        assertNull(s.saver.theirs)
    }

    @Test fun clearsAFirstGradeWhoseAnswerWasLostUnderItsOwnEnvelope() {
        val s = setup()
        s.type("935"); s.saver.blur()
        s.calls[0].fail()
        s.type(""); s.saver.blur()
        assertNull(s.calls[1].value)
        assertEquals(s.calls[0].id, s.calls[1].id)
        assertEquals(s.calls[0].ct, s.calls[1].expected)
        s.calls[1].ok()
        assertNull(s.saver.text)
        s.type(""); s.saver.blur()
        assertEquals(2, s.calls.size)
    }

    @Test fun neverOffersToOverwriteAGradeItCannotOpen() {
        val s = setup(GradeRow("row", null, "other"))
        s.type("935"); s.saver.blur()
        assertEquals(0, s.calls.size)
        assertEquals(GRADE_UNREADABLE, s.saver.note)
        val t = setup()
        t.type("935"); t.saver.blur()
        t.calls[0].fail(GradeConflict(GradeRow("row", null, "other")))
        assertNull(t.saver.theirs)
        assertEquals(GRADE_UNREADABLE, t.saver.note)
    }
}
