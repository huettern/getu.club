package ch.getu.app.screens

import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.hasContentDescription
import org.junit.Assert.assertEquals
import org.junit.Test
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performScrollToNode

private const val LIST = "/packets/getu/element-lists/00000000-0000-4000-8000-000000000300"

class UebungenTest : ScreenTest() {
    override fun stubs() {
        when (testName) {
            "listErrorShowsGermanText" -> server.problem("GET", "/packets/getu/element-lists", 500, "internal")
            "staleSaveShowsGermanText" -> server.problem("PUT", LIST, 409, "list_stale")
            else -> server.onFixture("PUT", LIST, "GET_packets_getu_element-lists_00000000-0000-4000-8000-000000000300")
        }
    }

    private fun open() { more("Elemente"); waitFor("Kippe"); tap("Übungen und Listen"); waitFor("Aufwärmen K3"); text("Aufwärmen K3").performClick(); waitFor("Geändert von Marcel Beispiel", substring = true) }

    @Test fun listsAndEditorRenderAndSaveSendsTheList() {
        more("Elemente"); waitFor("Kippe"); tap("Übungen und Listen")
        waitFor("Aufwärmen K3"); waitFor("Kür Jasmin")
        shot("uebungen")
        text("Aufwärmen K3").performClick()
        waitFor("Geändert von Marcel Beispiel", substring = true)
        shot("uebung")
        type("Name", " neu")
        tap("Speichern")
        awaitSent("PUT", LIST)
        val b = bodyOf(server.sent("PUT", LIST).single())
        assertEquals("\"neuAufwärmen K3\"", b["name"].toString())
    }

    @Test fun staleSaveShowsGermanText() {
        open()
        type("Name", "x")
        tap("Speichern")
        // The message exists only once the save has answered, and below the fold only once scrolled to: retry the scroll.
        val message = androidx.compose.ui.test.hasText("Jemand anderes", substring = true)
        compose.waitUntil(10_000) { runCatching { compose.onAllNodes(androidx.compose.ui.test.hasScrollAction()).onFirst().performScrollToNode(message) }.isSuccess }
        waitFor("Jemand anderes hat diese Übung inzwischen geändert. Neu laden?", substring = true)
    }

    @Test fun listErrorShowsGermanText() {
        more("Elemente"); waitFor("Kippe"); tap("Übungen und Listen")
        waitFor("Das hat nicht geklappt.", substring = true)
    }

    @Test fun backWithUnsavedChangesAsksFirst() {
        open()
        type("Name", "x")
        compose.onNode(hasContentDescription("Zurück")).performClick()
        waitFor("Ungespeicherte Änderungen")
        tap("Verwerfen")
        waitFor("Kür Jasmin")
        assertEquals(0, server.sent("PUT", LIST).size)
    }

    @Test fun aRetriedCreateKeepsItsIdAndAcceptsThatItArrived() {
        val vm = ch.getu.app.UebungenViewModel()
        server.problem("POST", "/packets/getu/element-lists", 500, "internal")
        kotlinx.coroutines.runBlocking { vm.create(null) }
        server.problem("POST", "/packets/getu/element-lists", 409, "id_taken")
        val id = kotlinx.coroutines.runBlocking { vm.create(null) }
        val sent = server.sent("POST", "/packets/getu/element-lists").map { bodyOf(it)["id"].toString() }
        assertEquals(listOf("\"$id\"", "\"$id\""), sent)
    }
}
