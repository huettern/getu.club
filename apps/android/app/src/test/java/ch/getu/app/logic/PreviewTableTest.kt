package ch.getu.app.logic

import ch.getu.api.models.CoachName
import ch.getu.api.models.DisciplineCode
import ch.getu.api.models.HallRef
import ch.getu.api.models.PlanItem
import ch.getu.api.models.PlanItemGroupsInner
import ch.getu.api.models.PlanItemGroupsInnerBefore
import ch.getu.api.models.PlanPreview
import ch.getu.api.models.PlanPreviewSkippedInner
import ch.getu.api.models.PlanSummary
import ch.getu.api.models.TrainingColor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.util.UUID

// Same cases as apps/web/src/previewTable.test.ts.
class PreviewTableTest {
    private val Bo = DisciplineCode.Bo
    private val SR = DisciplineCode.SR
    private val Sp = DisciplineCode.Sp
    private fun item(date: String, training: String, start: String, groups: List<PlanItemGroupsInner>) =
        PlanItem(PlanItem.Action.update, LocalDate.parse(date), training, TrainingColor.petrol, start, "20:00", HallRef(UUID.randomUUID(), "H"), groups)
    private fun grp(group: String, action: PlanItemGroupsInner.Action, d: List<DisciplineCode>, before: List<DisciplineCode>? = null) =
        PlanItemGroupsInner(group, action, d, listOf(CoachName(null)), before?.let { PlanItemGroupsInnerBefore(it, listOf(CoachName("Anna"))) })
    private val p = PlanPreview(
        listOf(PlanPreviewSkippedInner(LocalDate.parse("2026-11-17"), null, "Ferien"), PlanPreviewSkippedInner(LocalDate.parse("2026-11-18"), "B", "Hallenfest")),
        emptyList(), "t", PlanSummary(0, 0, 0, 0, 0, 0, 0),
        listOf(item("2026-11-16", "B", "18:00", listOf(grp("B1", PlanItemGroupsInner.Action.create, listOf(Bo)))), item("2026-11-16", "A", "17:15", listOf(grp("A1", PlanItemGroupsInner.Action.update, listOf(SR), listOf(Bo))))),
    )

    @Test fun buildPreviewColumnsByStartTimeOneRowPerDateSkippedDays() {
        val t = buildPreview(p, "2026-11-16", "2026-11-18")
        assertEquals(listOf("A", "B"), t.columns.map { it.name })
        assertEquals(listOf("2026-11-16", "2026-11-17", "2026-11-18"), t.rows.map { it.date })
        assertEquals(listOf("2026-11-16", "2026-11-17", "2026-11-18"), buildPreview(p, "2026-11-15", "2026-11-19").rows.map { it.date }) // idle dates hidden
        assertEquals(PCell(PlanItemGroupsInner.Action.update, listOf(SR), listOf(Bo)), t.rows[0].cells["A|A1"])
        assertTrue(t.rows[1].closed); assertEquals(listOf("Ferien"), t.rows[1].labels)
        assertFalse(t.rows[2].closed); assertEquals(listOf("Hallenfest"), t.rows[2].labels) // limited to one training
    }

    @Test fun subCellsChangedDisciplineCarriesTheOldOneRemoveShowsOldOnly() {
        assertEquals(listOf(Sub(SR, Bo), Sub(Sp, null)), subCells(PCell(PlanItemGroupsInner.Action.update, listOf(SR, Sp), listOf(Bo, Sp))))
        assertEquals(listOf(Sub(null, Bo)), subCells(PCell(PlanItemGroupsInner.Action.remove, emptyList(), listOf(Bo))))
        assertEquals(listOf(Sub(Bo)), subCells(PCell(PlanItemGroupsInner.Action.create, listOf(Bo), null)))
    }
}
