package ch.getu.app.screens

import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performTextInput
import org.junit.Assert.assertEquals
import org.junit.Test

class LoginScreenTest : ScreenTest() {
    override fun stubs() {
        server.problem("GET", "/me", 401, "unauthenticated")
        server.on("POST", "/auth/prelogin", """{"salt":"AAECAwQFBgcICQoLDA0ODw","opsLimit":3,"memLimit":67108864}""") // the login is the key login only
    }

    private fun fill() {
        text("E-Mail").performTextInput("lea@example.org")
        text("Passwort").performTextInput("geheim")
    }

    @Test fun rendersAndLogsIn() {
        waitFor("Anmelden")
        shot("login")
        server.on("POST", "/auth/session", GET_ME)
        fill()
        tap("Anmelden")
        waitFor("Start")
        assertEquals(1, server.sent("POST", "/auth/session").size)
    }

    @Test fun eyeTogglesPasswordVisibility() {
        waitFor("Anmelden")
        compose.onNodeWithContentDescription("Passwort verbergen").assertDoesNotExist()
        click("Passwort anzeigen")
        compose.onNodeWithContentDescription("Passwort anzeigen").assertDoesNotExist()
        click("Passwort verbergen")
        compose.onNodeWithContentDescription("Passwort anzeigen").assertExists()
    }

    @Test fun wrongPasswordShowsGermanText() {
        server.problem("POST", "/auth/session", 401, "invalid_credentials")
        waitFor("Anmelden")
        fill()
        tap("Anmelden")
        waitFor("Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht.", substring = true)
    }

    @Test fun rateLimitShowsMinutes() {
        server.on("POST", "/auth/session", """{"type":"about:blank","title":"x","status":429,"code":"login_locked","retryAfter":600}""", 429)
        waitFor("Anmelden")
        fill()
        tap("Anmelden")
        waitFor("Zu viele Fehlversuche", substring = true)
    }
}

val GET_ME: String = object {}.javaClass.classLoader!!.getResource("api/GET_me.json")!!.readText()
