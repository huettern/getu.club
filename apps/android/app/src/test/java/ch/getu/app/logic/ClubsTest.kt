package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Test

// Same cases as apps/web/src/club.test.ts (needsClub and isClubRequired are not ported as functions).
class ClubsTest {
    @Test fun labelsRolesInAFixedOrder() {
        assertEquals("Leitung, Hauptleitung, Vereinsadmin", roleLabels(listOf(Role.club_admin, Role.coach, Role.head_coach)))
        assertEquals("Turner:in", roleLabels(listOf(Role.participant)))
        assertEquals("Leitung, Vereinsadmin, J+S-Coach", roleLabels(listOf(Role.js_coach, Role.coach, Role.club_admin)))
    }

    @Test fun makesInitials() {
        assertEquals("TM", clubInitials("TV Musterdorf"))
        assertEquals("B", clubInitials("Beispielberg"))
    }
}

class LowerRolesTest {
    @Test fun offersTheRolesBelowTheHighest() {
        assertEquals(listOf(Role.head_coach, Role.coach), lowerRoles(listOf(Role.coach, Role.club_admin)))
        assertEquals(listOf(Role.coach), lowerRoles(listOf(Role.head_coach)))
        assertEquals(emptyList<String>(), lowerRoles(listOf(Role.coach, Role.js_coach)))
        assertEquals(emptyList<String>(), lowerRoles(emptyList()))
    }
}
