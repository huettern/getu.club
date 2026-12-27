package ch.getu.app.screens

import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import ch.getu.app.GetuApp
import ch.getu.app.Push
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LABEL = "Produktiv-Server (getu.club)"

/** The test app's switch on the login screen; a build without a production URL has none. */
class ServerSwitchTest : ScreenTest() {
    private val prodUrl = GetuApp.prodUrl
    private val restart = GetuApp.restart
    private var restarts = 0

    override fun stubs() {
        server.problem("GET", "/me", 401, "unauthenticated")
        GetuApp.prodUrl = if (testName == "noSwitchWithoutProductionUrl") "" else "https://prod.example.org"
        GetuApp.restart = { restarts++ }
    }

    @After fun reset() { GetuApp.prodUrl = prodUrl; GetuApp.restart = restart }

    @Test fun switchStoresTheChoiceAndRestarts() {
        waitFor("Anmelden")
        waitFor("Verbunden mit ", substring = true)
        GetuApp.prefs.edit().putString(Push.TOKEN, "test-server-token").apply()
        compose.onNodeWithContentDescription(LABEL).performScrollTo().performClick()
        assertTrue(GetuApp.prodServer)
        assertEquals("https://prod.example.org", GetuApp.serverUrl())
        assertEquals(1, restarts)
        assertFalse(GetuApp.prefs.contains(Push.TOKEN))
    }

    @Test fun noSwitchWithoutProductionUrl() {
        waitFor("Anmelden")
        compose.onNodeWithContentDescription(LABEL).assertDoesNotExist()
        text(LABEL).assertDoesNotExist()
    }
}
