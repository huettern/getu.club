package ch.getu.app.screens

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertCountEquals
import org.junit.Assert.assertEquals
import org.junit.Test

private const val ALL = "\"features\":[\"trainingsplan\",\"attendance\",\"elements\",\"lists\"]"

/** Club features and status as the clients see them. */
class FeaturesTest : ScreenTest() {
    private fun features(json: String) = GET_ME.replace(ALL, "\"features\":$json")

    override fun stubs() {
        when (testName) {
            "listsOffHidesUebungenUndListen" -> server.on("GET", "/me", features("[\"trainingsplan\",\"attendance\",\"elements\"]"))
            "planOffHidesPlanTabsAndStartCards" -> server.on("GET", "/me", features("[\"elements\",\"lists\"]"))
            "staleScreenOfAFeatureThatIsOffShowsTheNotice" -> server.problem("GET", "/element-lists", 403, "feature_off")
            "suspendedClubIsDisabledInTheSelection" -> {
                server.on("GET", "/me", GET_ME.replace(Regex("\"club\":\\{[^}]*\\}"), "\"club\":null"))
                server.on("GET", "/me/clubs", dates(javaClass.classLoader!!.getResource("api/GET_me_clubs.json")!!.readText()).replace("\"id\":\"00000000-0000-4000-8000-0000000000c2\",\"slug\":\"tv-nachbardorf\",\"name\":\"TV Nachbardorf\",\"hasLogo\":false,$ALL,\"status\":\"active\"", "\"id\":\"00000000-0000-4000-8000-0000000000c2\",\"slug\":\"tv-nachbardorf\",\"name\":\"TV Nachbardorf\",\"hasLogo\":false,$ALL,\"status\":\"suspended\""))
            }
            "platformAdminSeesThePointerToTheWebPlatform" -> server.on("GET", "/me", GET_ME.replace("\"platformAdmin\":false", "\"platformAdmin\":true"))
        }
    }

    @Test fun listsOffHidesUebungenUndListen() {
        more("Elemente")
        waitFor("Kippe")
        compose.onAllNodes(hasText("Übungen und Listen")).assertCountEquals(0)
        compose.onAllNodes(hasContentDescription("Zu Übung oder Liste", substring = true)).assertCountEquals(0)
        shot("elemente-listen-aus")
    }

    @Test fun planOffHidesPlanTabsAndStartCards() {
        waitFor("Hoi Lea")
        for (t in listOf("Plan", "Anwesenheit", "Leitung")) compose.onAllNodes(hasText(t) and hasClickAction()).assertCountEquals(0)
        compose.onAllNodes(hasText("NÄCHSTES TRAINING", substring = true)).assertCountEquals(0)
        shot("start-plan-aus")
        tab("Mehr")
        waitFor("Elemente")
        compose.onAllNodes(hasText("Meine Trainings")).assertCountEquals(0)
        assertEquals(0, server.sent("GET", "/plan").size)
    }

    @Test fun staleScreenOfAFeatureThatIsOffShowsTheNotice() {
        more("Elemente")
        waitFor("Kippe")
        tap("Übungen und Listen")
        waitFor("Diese Funktion ist für deinen Verein ausgeschaltet.")
        shot("funktion-aus")
        tap("Zur Startseite")
        waitFor("Hoi Lea")
    }

    @Test fun suspendedClubIsDisabledInTheSelection() {
        waitFor("Gesperrt")
        compose.onNode(hasContentDescription("TV Nachbardorf", substring = true)).assertIsNotEnabled()
        shot("club-select-gesperrt")
    }

    @Test fun platformAdminSeesThePointerToTheWebPlatform() {
        more("Admin")
        tap("Verein")
        waitFor("Sicherungen und Anmelderegeln: GeTu.club Plattform › System (im Web)")
        compose.onAllNodes(hasText("Datensicherung")).assertCountEquals(0)
    }
}
