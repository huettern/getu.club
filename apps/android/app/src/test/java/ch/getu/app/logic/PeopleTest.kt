package ch.getu.app.logic

import ch.getu.api.models.CoachFunction
import ch.getu.api.models.Person
import ch.getu.api.models.Role
import ch.getu.api.models.Section
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.UUID

// Same cases as apps/web/src/people.test.ts.
class PeopleTest {
    private fun p(login: Person.LoginState?, has: Boolean) = Person(UUID.nameUUIDFromBytes("p".toByteArray()), "P", listOf(Role.coach), Section.Tu, has, null, null, CoachFunction.leiter, loginState = login)

    @Test fun mapsTheSelectToRolesAndBack() {
        for (r in UiRole.entries) assertEquals(r, uiRole(r.roles))
        assertEquals(listOf(Role.coach, Role.head_coach), UiRole.head_coach.roles)
        assertEquals(UiRole.head_coach, uiRole(listOf(Role.head_coach)))
        assertEquals(UiRole.coach, uiRole(listOf(Role.gymnast)))
    }

    @Test fun keepsTheFlagsNextToTheRoleAndIgnoresJsCoachForTheRole() {
        assertEquals(listOf(Role.coach, Role.js_coach), rolesFor(UiRole.coach, gymnast = false, js = true))
        assertEquals(listOf(Role.coach, Role.head_coach, Role.club_admin, Role.gymnast, Role.js_coach), rolesFor(UiRole.club_admin, gymnast = true, js = true))
        assertEquals(listOf(Role.coach, Role.head_coach), rolesFor(UiRole.head_coach, gymnast = false, js = false))
        assertEquals(UiRole.coach, uiRole(listOf(Role.coach, Role.js_coach)))
        assertEquals(mapOf(CoachFunction.leiter to "Leitung", CoachFunction.hilfsleiter to "Hilfsleitung"), FUNCTION_LABEL)
    }

    @Test fun derivesTheLoginStateFallingBackToHasLogin() {
        assertEquals(Person.LoginState.locked, loginState(p(Person.LoginState.locked, true)))
        assertEquals(Person.LoginState.active, loginState(p(null, true)))
        assertEquals(Person.LoginState.none, loginState(p(null, false)))
    }

    @Test fun roundsLockMinutesUp() {
        assertEquals(1, lockMinutes(1))
        assertEquals(2, lockMinutes(61))
        assertEquals(15, lockMinutes(900))
    }

    @Test fun inviteLineJoinsOnlyTheKnownParts() {
        val f = { s: String -> "<$s>" }
        assertEquals("Gesendet an a@b.ch am <T1> · Link gültig bis <T2>", inviteLine("a@b.ch" to "T1", "T2", f))
        assertEquals("Link gültig bis <T2>", inviteLine(null, "T2", f))
        assertEquals("", inviteLine(null, null, f))
    }
}
