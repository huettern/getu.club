package ch.getu.app.logic

import androidx.compose.ui.graphics.toArgb
import ch.getu.app.Tok
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Same cases as apps/web/src/groupColor.test.ts.
class GroupColorTest {
    @Test fun keysGiveTheirTokens() {
        assertEquals(Tok.groupViolet, groupColor("violet"))
        assertEquals(Tok.groupWood, groupColor("wood"))
    }

    @Test fun hexIsUsedAsIs() = assertEquals(0xFF5B3F99.toInt(), groupColor("#5b3f99")!!.toArgb())

    @Test fun anythingElseGivesNoDot() {
        listOf(null, "", "plum", "Violet", "#A1B2C3", "#fff", "#a1b2c3\n", "#a1b2c3\r", " #a1b2c3", "#a1b2c", "#a1b2c3d", "#g1b2c3", "#١٢٣٤٥٦", "red; background:url(x)")
            .forEach { assertNull(it, groupColor(it)) }
    }
}
