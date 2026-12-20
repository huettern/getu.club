package ch.getu.app

import androidx.compose.ui.graphics.toArgb
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

class TokensTest {
    private val ported = mapOf(
        "surface" to Tok.surface, "surfaceRaised" to Tok.surfaceRaised, "line" to Tok.line, "ink" to Tok.ink, "inkMuted" to Tok.inkMuted,
        "petrol" to Tok.petrol, "petrolSoft" to Tok.petrolSoft, "sand" to Tok.sand, "petrolLine" to Tok.petrolLine, "amber" to Tok.amber,
        "present" to Tok.present, "absent" to Tok.absent, "sportGetu" to Tok.sportGetu, "sportGetuSoft" to Tok.sportGetuSoft,
        "sportPolysport" to Tok.sportPolysport, "sportPolysportSoft" to Tok.sportPolysportSoft, "sportUnihockey" to Tok.sportUnihockey,
        "sportUnihockeySoft" to Tok.sportUnihockeySoft, "addSoft" to Tok.addSoft,
        "groupViolet" to Tok.groupViolet, "groupOlive" to Tok.groupOlive,
        "groupStone" to Tok.groupStone, "groupWood" to Tok.groupWood, "absentSoft" to Tok.absentSoft,
    )

    @Test fun coloursMatchCss() {
        val css = File("../../web/src/tokens.css").readText() // Gradle runs unit tests in apps/android/app, so `../../` leads to apps/
        val found = Regex("--([a-z-]+):\\s*#([0-9a-fA-F]{6})").findAll(css).associate { m ->
            m.groupValues[1].replace(Regex("-([a-z])")) { it.groupValues[1].uppercase() } to m.groupValues[2].toInt(16)
        }
        assertEquals("every CSS colour is ported", ported.keys, found.keys)
        ported.forEach { (name, c) -> assertEquals(name, found.getValue(name), c.toArgb() and 0xFFFFFF) }
    }
}
