package ch.getu.app.screens

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.ViewModelProvider
import ch.getu.app.AppViewModel
import ch.getu.app.DeepLink
import ch.getu.app.GetuApp
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionTest : ScreenTest() {
    override fun stubs() {
        if (testName == "noAnswerAtStartOffersARetryInsteadOfTheLogin") server.problem("GET", "/me", 503, "unavailable")
        if (testName == "anEndedSessionSaysSoAndGivesTheUnsavedDayBack") server.problem("PUT", "/attendance/${dates("__TODAY__")}", 401, "unauthenticated")
    }

    @Test fun noAnswerAtStartOffersARetryInsteadOfTheLogin() {
        waitFor("Keine Verbindung")
        server.onFixture("GET", "/me", "GET_me")
        tap("Nochmals versuchen")
        waitFor("Hoi Lea")
    }

    @Test fun anEndedSessionSaysSoAndGivesTheUnsavedDayBack() {
        tab("Anwesenheit")
        waitFor("Jasmin Probe")
        compose.onNode(hasText("Jasmin Probe")).performScrollTo().performClick()
        tap("Speichern")
        waitFor("Deine Sitzung ist abgelaufen. Melde dich nochmals an.")
        // Signs in again as the same person (the key login itself is KeysScreenTest's).
        val me = runBlocking { GetuApp.api.call { GetuApp.api.auth.getMe() } }
        compose.runOnUiThread { ViewModelProvider(compose.activity)[AppViewModel::class.java].setMe(me) }
        tab("Anwesenheit")
        waitFor("noch nicht gespeichert", substring = true)
    }

    /** Push tokens end with the login session that registered them. */
    @Test fun everyNewSessionRegistersThePushTokenAgain() {
        val firebase = ch.getu.app.Push.token
        ch.getu.app.Push.token = { "push-token" }
        org.robolectric.Shadows.shadowOf(compose.activity.application).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        try {
            val me = runBlocking { GetuApp.api.call { GetuApp.api.auth.getMe() } }
            val app = { ViewModelProvider(compose.activity)[AppViewModel::class.java] }
            waitFor("Hoi Lea")
            repeat(2) {
                val before = server.sent("POST", "/me/devices").size
                compose.runOnUiThread { app().setMe(null) }
                waitFor("Anmelden")
                compose.runOnUiThread { app().setMe(me) }
                compose.waitUntil(10_000) { compose.waitForIdle(); server.sent("POST", "/me/devices").size > before }
            }
        } finally { ch.getu.app.Push.token = firebase }
    }

    @Test fun aRecreatedActivityDoesNotFollowTheNotificationAgain() {
        waitFor("Hoi Lea")
        compose.activityRule.scenario.onActivity { it.intent.putExtra("kind", "attendance_gap").putExtra("date", dates("__TODAY__")) }
        compose.activityRule.scenario.recreate()
        waitFor("Hoi Lea")
        compose.waitForIdle()
        assertTrue(server.sent("GET", "/attendance").isEmpty())
    }

    @Test fun aNotificationOfAnotherClubSaysWhichOneInsteadOfOpening() {
        waitFor("Hoi Lea")
        compose.runOnUiThread { DeepLink.clubId = "00000000-0000-4000-8000-0000000000ff"; DeepLink.pending.value = "anwesend?date=${dates("__TODAY__")}" }
        waitFor("Diese Benachrichtigung ist von", substring = true)
        assertTrue(server.sent("GET", "/attendance").isEmpty())
    }
}
