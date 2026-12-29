package ch.getu.app.screens

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import ch.getu.app.GetuApp
import org.junit.Assert.assertEquals
import org.junit.Test

private const val PRELOGIN = """{"salt":"AAECAwQFBgcICQoLDA0ODw","opsLimit":3,"memLimit":67108864}"""
private const val CLUB = "00000000-0000-4000-8000-0000000000c1"

/** The agreement screen (ADR 0026 §7): any 403 `privacy_acceptance_required` leads there. */
class PrivacyScreenTest : ScreenTest() {
    override fun stubs() {
        if (testName == "loginFinishesTheKeySetupAfterAccepting") {
            server.problem("GET", "/me", 401, "unauthenticated")
            server.on("POST", "/auth/prelogin", PRELOGIN)
            server.on("POST", "/auth/session", GET_ME)
            server.problem("GET", "/account/key", 403, "privacy_acceptance_required")
        } else server.problem("GET", "/me/clubs", 403, "privacy_acceptance_required")
        server.on("GET", "/me/privacy", """{"current":"1.0","accepted":null}""", delayMs = 500) // late on purpose: a tick set before this answer must not be lost
        server.on("PUT", "/me/privacy", "", 204)
    }

    private fun agree() {
        waitFor("Ich stimme der Datenschutzvereinbarung zu.")
        tap("Ich stimme der Datenschutzvereinbarung zu.")
    }

    @Test fun acceptsTheCurrentVersionAndGoesOn() {
        var opened = ""
        val open = GetuApp.openUrl
        GetuApp.openUrl = { _, u -> opened = u }
        try {
            tap("Ganze Vereinbarung lesen")
            assertEquals(server.url + "/hilfe/rechtliches/datenschutzvereinbarung/", opened)
        } finally { GetuApp.openUrl = open }
        waitFor("Abmelden")
        waitFor("Konto löschen")
        shot("privacy")
        agree()
        server.on("GET", "/me/clubs", "[]")
        tap("Einverstanden")
        waitFor("Start")
        assertEquals("1.0", bodyOf(server.sent("PUT", "/me/privacy").single())["version"]!!.toString().trim('"'))
    }

    @Test fun changedVersionAsksAgain() {
        server.problem("PUT", "/me/privacy", 409, "privacy_version_stale")
        agree()
        tap("Einverstanden")
        waitFor("Der Text wurde gerade geändert.", substring = true)
        compose.waitUntil(10_000) { server.sent("GET", "/me/privacy").size == 2 }
    }

    @Test fun loginFinishesTheKeySetupAfterAccepting() {
        waitFor("Anmelden")
        text("E-Mail").performTextInput("lea@example.org")
        text("Passwort").performTextInput("geheim")
        tap("Anmelden")
        agree()
        server.problem("GET", "/account/key", 404, "key_missing")
        tap("Einverstanden")
        // The key setup runs again without asking for the password; its PUT finds no fixture, hence the warning.
        waitFor("Die Verschlüsselung deines Kontos ist nicht bereit.", substring = true)
        assertEquals(1, server.sent("PUT", "/account/key").size)
    }
}

/** «Konto löschen» (ADR 0027 §6). */
class DeleteAccountScreenTest : ScreenTest() {
    override fun stubs() {
        if (testName == "hiddenWhileActingAsAPerson") server.on("GET", "/me", GET_ME.trim().dropLast(1) + ""","actingBy":{"id":"$CLUB","name":"Kim"}}""")
        server.on("POST", "/auth/prelogin", PRELOGIN)
    }

    private fun open() {
        option("Konto löschen")
        waitFor("Das bleibt beim Verein")
    }

    private fun send() {
        type("Passwort", "geheim")
        tap("Konto endgültig löschen")
    }

    @Test fun deletesAndShowsTheLoginScreen() {
        server.on("POST", "/account/deletion", "", 204)
        open()
        shot("account-delete")
        send()
        waitFor("Dein Konto ist gelöscht")
        val body = bodyOf(server.sent("POST", "/account/deletion").single())
        assertEquals(setOf("currentAuthKey"), body.keys)
    }

    @Test fun lastAdminNamesTheClubToDeleteWithTheAccount() {
        server.on("POST", "/account/deletion", """{"type":"about:blank","title":"x","status":409,"code":"last_admin","clubs":[{"id":"$CLUB","name":"TV Musterdorf"}]}""", 409)
        open()
        send()
        waitFor("«TV Musterdorf» mitlöschen")
        server.on("POST", "/account/deletion", "", 204)
        tap("«TV Musterdorf» mitlöschen")
        tap("Konto endgültig löschen")
        waitFor("Dein Konto ist gelöscht")
        assertEquals("""["$CLUB"]""", bodyOf(server.sent("POST", "/account/deletion").last())["deleteClubs"].toString())
    }

    @Test fun changedClubsAskAgain() {
        server.on("POST", "/account/deletion", """{"type":"about:blank","title":"x","status":409,"code":"last_admin","clubs":[{"id":"$CLUB","name":"TV Musterdorf"}]}""", 409)
        open()
        send()
        waitFor("«TV Musterdorf» mitlöschen")
        server.problem("POST", "/account/deletion", 400, "validation")
        tap("«TV Musterdorf» mitlöschen")
        tap("Konto endgültig löschen")
        waitFor("Bei deinen Vereinen hat sich etwas geändert.", substring = true)
        compose.onNode(hasText("«TV Musterdorf» mitlöschen")).assertDoesNotExist()
    }

    @Test fun wrongPasswordStaysOnTheScreen() {
        server.problem("POST", "/account/deletion", 401, "invalid_credentials")
        open()
        send()
        waitFor("Das Passwort stimmt nicht.")
        compose.onNodeWithText("Das bleibt beim Verein").performScrollTo()
    }

    @Test fun hiddenWhileActingAsAPerson() {
        more("Optionen")
        waitFor("App ${ch.getu.app.BuildConfig.VERSION_NAME}", substring = true)
        compose.onNode(hasText("Konto löschen")).assertDoesNotExist()
    }
}
