package ch.getu.app.logic

import ch.getu.api.models.Group
import ch.getu.api.models.Gymnast
import ch.getu.api.models.Role
import ch.getu.api.models.Training
import ch.getu.api.models.TrainingColor
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.UUID

// Same cases as apps/web/src/gymnasts.test.ts.
class GymnastsTest {
    private fun u(s: String) = UUID.nameUUIDFromBytes(s.toByteArray())
    private fun g(id: String, groupId: String?, archived: Boolean = false, roles: List<Role> = listOf(Role.gymnast)) = Gymnast(u(id), id, roles, groupId?.let(::u), archived, false, null)

    @Test fun visibleFiltersByGroupAndArchived() {
        val l = listOf(g("a", "x"), g("b", "y"), g("c", "x", true))
        assertEquals(listOf(u("a")), visible(l, u("x"), false).map { it.id })
        assertEquals(listOf(u("a"), u("c")), visible(l, u("x"), true).map { it.id })
        assertEquals(listOf(u("a"), u("b")), visible(l, null, false).map { it.id })
    }

    @Test fun labels() {
        assertEquals("Tu 1 · Rookies – K1", groupLabel("Tu 1", "Rookies – K1"))
        assertEquals("Tu 1", groupLabel("Tu 1", ""))
        assertEquals("", also(g("a", "x")))
        assertEquals("Leitung · Login", also(g("a", "x", false, listOf(Role.coach, Role.gymnast))))
        assertEquals("Pascal nach Tu 2 verschoben", movedText("Pascal", "Tu 2"))
    }

    @Test fun groupRefsSkipsArchivedTrainingsAndGroups() {
        fun grp(id: String, archived: Boolean = false) = Group(u(id), u("t"), id, "", 1, emptyList(), 0, 0, archived, 0, emptyList())
        fun t(id: String, archived: Boolean, groups: List<Group>) = Training(u(id), "T$id", TrainingColor.petrol, 0, archived, emptyList(), groups)
        val r = groupRefs(listOf(t("1", false, listOf(grp("a"), grp("b", true))), t("2", true, listOf(grp("c"))))) { "Mo" }
        assertEquals(listOf(GroupRef(u("a"), "a", "", "T1 · Mo")), r)
    }

    @Test fun initialFilterKeepsRememberedGroupThatStillExists() {
        assertEquals("all", initialFilter(null, listOf("a")))
        assertEquals("a", initialFilter("a", listOf("a", "b")))
        assertEquals("all", initialFilter("gone", listOf("a")))
        assertEquals("all", initialFilter("all", listOf("a")))
    }

    @Test fun generateLabelCountsDates() {
        assertEquals("42 Termine erzeugen", generateLabel(42))
        assertEquals("1 Termin erzeugen", generateLabel(1))
    }
}
