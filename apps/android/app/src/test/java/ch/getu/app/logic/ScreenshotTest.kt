package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Test

// Same cases as apps/web/src/screenshot.test.ts.
class ScreenshotTest {
    @Test fun fitsLongestSide() = assertEquals(1600 to 1200, fitSize(4000, 3000))
    @Test fun smallImageUnchanged() = assertEquals(1000 to 500, fitSize(1000, 500))
    @Test fun portraitFitsHeight() = assertEquals(480 to 1600, fitSize(1200, 4000))
    @Test fun exactlyMaxUnchanged() = assertEquals(1600 to 1600, fitSize(1600, 1600))
}
