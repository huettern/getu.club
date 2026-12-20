package ch.getu.app

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.shape.RoundedCornerShape

// Generated from brand/tokens.json: change that, run `node brand/scripts/tokens.mjs`, then update Tok here (TokensTest guards drift). No other colours.
object Tok {
    val surface = Color(0xFFF2EDE3)
    val surfaceRaised = Color(0xFFFFFFFF)
    val line = Color(0xFFD6CFC0)
    val ink = Color(0xFF22201C)
    val inkMuted = Color(0xFF5E5A52)
    val petrol = Color(0xFF0D5557)
    val petrolSoft = Color(0xFFD7E6E4)
    val sand = Color(0xFFE6CF9A)
    val petrolLine = Color(0xFF16696B) // decorative line on petrol, never text
    val amber = Color(0xFFA8500A)
    val present = Color(0xFF2B7348)
    val absent = Color(0xFFB3261E)
    val sportGetu = Color(0xFF2E5D8A)
    val sportGetuSoft = Color(0xFFDDE6EF)
    val sportPolysport = Color(0xFF85621A)
    val sportPolysportSoft = Color(0xFFEDE7DD)
    val sportUnihockey = Color(0xFF2F5B46)
    val sportUnihockeySoft = Color(0xFFE0E6E3)
    val groupViolet = Color(0xFF5B3F99)
    val groupOlive = Color(0xFF6F7A10)
    val groupStone = Color(0xFF77726A)
    val groupWood = Color(0xFF7F4C2A)
    val addSoft = Color(0xFFE3F1E7)
    val absentSoft = Color(0xFFFBE9E7)

    val space1 = 4.dp
    val space2 = 8.dp
    val space4 = 16.dp
    val space6 = 24.dp
    val radiusSm = 4.dp
    val radiusMd = 8.dp
    val radiusLg = 16.dp
    val radiusTile = 24.dp
}

// Type scale, size/line height and weight: display 32/36 700 · title 22/28 600 · heading 17/24 600 · body 16/24 400 · label 14/20 500 · caption 12/16 500.
private fun style(size: Int, line: Int, weight: Int) =
    TextStyle(fontFamily = FontFamily.SansSerif, fontSize = size.sp, lineHeight = line.sp, fontWeight = FontWeight(weight))

private val typography = Typography(
    displayLarge = style(32, 36, 700),
    headlineMedium = style(22, 28, 600),
    titleMedium = style(17, 24, 600),
    bodyLarge = style(16, 24, 400),
    bodyMedium = style(16, 24, 400),
    labelLarge = style(14, 20, 500),
    labelMedium = style(14, 20, 500),
    labelSmall = style(12, 16, 500),
)

private val colors = lightColorScheme(
    primary = Tok.petrol, onPrimary = Color.White,
    primaryContainer = Tok.petrolSoft, onPrimaryContainer = Tok.ink,
    secondaryContainer = Tok.ink, onSecondaryContainer = Color.White,
    background = Tok.surface, onBackground = Tok.ink,
    surface = Tok.surface, onSurface = Tok.ink, onSurfaceVariant = Tok.inkMuted,
    surfaceContainerLow = Tok.surfaceRaised, surfaceContainer = Tok.surfaceRaised, surfaceContainerHigh = Tok.surfaceRaised, surfaceContainerHighest = Tok.surfaceRaised,
    outline = Tok.inkMuted, outlineVariant = Tok.line,
    error = Tok.absent, onError = Color.White,
)

@Composable
fun GetuTheme(content: @Composable () -> Unit) = MaterialTheme(
    colorScheme = colors,
    typography = typography,
    shapes = Shapes(small = RoundedCornerShape(Tok.radiusSm), medium = RoundedCornerShape(Tok.radiusMd), large = RoundedCornerShape(Tok.radiusLg)),
    content = content,
)
