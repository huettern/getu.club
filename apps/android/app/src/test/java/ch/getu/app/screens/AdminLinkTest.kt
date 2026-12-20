package ch.getu.app.screens

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import ch.getu.app.GetuApp
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/** «Mehr» → «Admin» opens the web admin (`apps/web/src/admin.tsx`) in the browser; shown for head coach, club admin and J+S (Jugend+Sport) coach only. */
class AdminLinkTest : ScreenTest() {
    private val realOpener = GetuApp.openUrl
    @After fun restoreOpener() { GetuApp.openUrl = realOpener }

    override fun stubs() {
        if (testName == "plainCoachHasNoAdminRow") server.on("GET", "/me", GET_ME.replace("[\"club_admin\",\"head_coach\",\"coach\",\"js_coach\"]", "[\"coach\"]"))
    }

    @Test fun headCoachOpensAdminInTheBrowser() {
        val opened = mutableListOf<String>()
        GetuApp.openUrl = { _, u -> opened += u }
        more("Admin")
        compose.waitUntil(10_000) { opened.isNotEmpty() }
        assertEquals(listOf(server.url + "/admin"), opened)
    }

    @Test fun plainCoachHasNoAdminRow() {
        tab("Mehr")
        waitFor("Elemente")
        compose.onAllNodes(hasText("Admin")).assertCountEquals(0)
    }
}
