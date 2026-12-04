package ch.getu.app.logic

import ch.getu.api.models.Feature
import ch.getu.api.models.Feature.attendance
import ch.getu.api.models.Feature.elements
import ch.getu.api.models.Feature.lists
import ch.getu.api.models.Feature.trainingsplan
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// apps/web/src/features.ts was not available when this was written: these are the plain cases of the dependency table, not a copy of the web's.
class FeaturesTest {
    private val all = Feature.entries

    @Test fun everythingIsOnWhenAllFourAreSwitchedOn() = all.forEach { assertTrue(it.name, isOn(all, it)) }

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

    @Test fun nothingIsOnWithoutFeatures() = all.forEach { assertFalse(it.name, isOn(emptyList(), it)) }
}
