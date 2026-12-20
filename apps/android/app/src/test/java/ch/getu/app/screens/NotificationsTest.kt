package ch.getu.app.screens

import android.Manifest
import android.app.Application
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.Shadows.shadowOf

class NotificationsTest : ScreenTest() {
    override fun stubs() {
        server.on("PUT", "/me/preferences", """{"notifyAttendance":true,"notifyHour":20,"notifyEvery":2,"notifyOpenSlots":true,"notifyOpenHour":7}""")
        // The permission prompt belongs to the device; here it is already granted.
        shadowOf(ApplicationProvider.getApplicationContext<Application>()).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
    }

    @Test fun savesTheReminderSetting() {
        more("Benachrichtigungen")
        waitFor("Erinnerung an offene Anwesenheiten")
        shot("benachrichtigungen")
        click("Erinnerung an offene Anwesenheiten")
        waitFor("Alle 2 Tage")
        tap("Alle 2 Tage")
        // Each change saves at once: the switch, then the frequency.
        compose.waitUntil(10_000) { server.sent("PUT", "/me/preferences").lastOrNull()?.let { bodyOf(it)["notifyEvery"].toString() == "2" } == true }
        waitFor("Gespeichert.")
        val b = bodyOf(server.sent("PUT", "/me/preferences").last())
        assertEquals("true", b["notifyAttendance"].toString())
        assertEquals("2", b["notifyEvery"].toString())
    }

    @Test fun openSlotNoticeCanBeSwitchedOff() {
        more("Benachrichtigungen")
        waitFor("Wenn eine Gruppe keine Leitung hat")
        click("Wenn eine Gruppe keine Leitung hat")
        awaitSent("PUT", "/me/preferences")
        assertEquals("false", bodyOf(server.sent("PUT", "/me/preferences").single())["notifyOpenSlots"].toString())
    }
}
