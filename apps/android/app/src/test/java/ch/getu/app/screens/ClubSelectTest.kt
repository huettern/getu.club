package ch.getu.app.screens

import org.junit.Assert.assertEquals
import org.junit.Test

class ClubSelectTest : ScreenTest() {
    override fun stubs() {
        server.on("GET", "/me", GET_ME.replace(Regex("\"club\":\\{[^}]*\\}"), "\"club\":null"))
        if (testName == "platformAdminWithoutMembershipSeesTheWebHint") {
            server.on("GET", "/me", GET_ME.replace(Regex("\"club\":\\{[^}]*\\}"), "\"club\":null").replace("\"platformAdmin\":false", "\"platformAdmin\":true"))
            server.on("GET", "/me/clubs", "[]")
        }
        if (testName == "failedChoiceShowsGermanText") server.problem("PUT", "/me/club", 500, "internal")
        else server.on("PUT", "/me/club", GET_ME)
    }

    @Test fun listsClubsAndChoosesOne() {
        waitFor("Hoi Lea, wähle deinen Verein")
        waitFor("TV Nachbardorf")
        shot("club-select")
        click("TV Nachbardorf")
        waitFor("Hoi Lea")
        val body = bodyOf(server.sent("PUT", "/me/club").single())
        assertEquals("00000000-0000-4000-8000-0000000000c2", body["clubId"]!!.toString().trim('"'))
    }

    @Test fun platformAdminWithoutMembershipSeesTheWebHint() {
        waitFor("Die Plattform verwaltest du im Web auf getu.club.")
        waitFor("Abmelden")
        shot("club-select-plattform")
    }

    @Test fun failedChoiceShowsGermanText() {
        waitFor("TV Nachbardorf")
        click("TV Nachbardorf")
        waitFor("Das hat nicht geklappt. Versuche es nochmals.")
    }
}
