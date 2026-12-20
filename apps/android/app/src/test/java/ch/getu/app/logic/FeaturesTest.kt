package ch.getu.app.logic

import ch.getu.app.logic.Feature.attendance
import ch.getu.app.logic.Feature.elements
import ch.getu.app.logic.Feature.lists
import ch.getu.app.logic.Feature.trainingsplan
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Plain cases of the dependency table in `apps/web/src/features.ts`, not a copy of `apps/web/src/features.test.ts`.
class FeaturesTest {
    private val all = listOf(Feature.trainingsplan, Feature.attendance, Feature.elements, Feature.lists)

    @Test fun everythingIsOnWhenAllFourAreSwitchedOn() = all.forEach { assertTrue(it, isOn(all, it)) }

    @Test fun aSwitchedOffFeatureIsOff() {
        assertFalse(isOn(listOf(trainingsplan, attendance, elements), lists))
        assertTrue(isOn(listOf(trainingsplan, attendance, elements), elements))
    }

    @Test fun attendanceNeedsTheTrainingsplan() {
        assertFalse(isOn(listOf(attendance, elements, lists), attendance))
        assertTrue(isOn(listOf(attendance, trainingsplan), attendance))
    }

    @Test fun listsNeedTheElements() {
        assertFalse(isOn(listOf(trainingsplan, lists), lists))
        assertTrue(isOn(listOf(elements, lists), lists))
    }

    @Test fun nothingIsOnWithoutFeatures() = all.forEach { assertFalse(it, isOn(emptyList(), it)) }
}
