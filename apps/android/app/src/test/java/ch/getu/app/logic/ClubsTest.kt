package ch.getu.app.logic

import ch.getu.api.models.Role
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

// Same cases as apps/web/src/club.test.ts (needsClub and isClubRequired are not ported as functions).
class ClubsTest {
    @Test fun labelsRolesInAFixedOrder() {
        assertEquals("Leitung, Hauptleitung, Vereinsadmin", roleLabels(listOf(Role.club_admin, Role.coach, Role.head_coach)))
        assertEquals("Turner:in", roleLabels(listOf(Role.gymnast)))
        assertEquals("Leitung, Vereinsadmin, J+S-Coach", roleLabels(listOf(Role.js_coach, Role.coach, Role.club_admin)))
    }

    @Test fun makesInitials() {
        assertEquals("TM", clubInitials("TV Musterdorf"))
        assertEquals("B", clubInitials("Beispielberg"))
    }

    @Test fun checksTheLogoFile() {
        assertEquals("", logoProblem("image/png", 1000))
        assertNotEquals("", logoProblem("image/gif", 1000))
        assertNotEquals("", logoProblem("image/svg+xml", 1024 * 1024 + 1))
    }
}
