package ch.getu.app.screens

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import org.junit.Assert.assertEquals
import org.junit.Test

/** «Mehr» offers a lower role (ADR 0022); while acting a bar says so and «Zurück» clears it. */
class ActingRoleTest : ScreenTest() {
    private val acting = GET_ME.replace("[\"club_admin\",\"head_coach\",\"coach\",\"js_coach\"]", "[\"coach\"],\"actingRole\":\"coach\"")

    override fun stubs() {
        if (testName == "barOffersTheWayBack") {
            server.on("GET", "/me", acting)
            server.on("DELETE", "/me/acting-role", GET_ME)
        } else server.on("PUT", "/me/acting-role", acting)
    }

    @Test fun rowSwitchesToTheLowerRole() {
        more("Als Leitung ansehen")
        waitFor("Du siehst GeTu als Leitung.")
        assertEquals("""{"role":"coach"}""", server.sent("PUT", "/me/acting-role").single().body!!.utf8())
        tab("Mehr")
        waitFor("Elemente")
        compose.onAllNodes(hasText("Als Leitung ansehen")).assertCountEquals(0)
    }

    @Test fun barOffersTheWayBack() {
        waitFor("Du siehst GeTu als Leitung.")
        tab("Zurück")
        compose.waitUntil(10_000) { server.sent("DELETE", "/me/acting-role").isNotEmpty() }
        waitFor("Start", true)
        compose.waitUntil(10_000) { compose.onAllNodes(hasText("Du siehst GeTu als Leitung.")).fetchSemanticsNodes().isEmpty() }
    }
}
