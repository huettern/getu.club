package ch.getu.app.logic

import androidx.compose.ui.graphics.Color
import ch.getu.app.Tok

private val named = mapOf("violet" to Tok.groupViolet, "olive" to Tok.groupOlive, "stone" to Tok.groupStone, "wood" to Tok.groupWood)
private val hex = Regex("^#[0-9a-f]{6}$")

/** ADR 0017 (`docs/adr/0017-group-colour.md`): a key gives its token, `#rrggbb` is used as is; anything else gives no dot. The soft tint comes with the first chip. */
fun groupColor(v: String?): Color? {
    if (v == null) return null
    named[v]?.let { return it }
    return if (hex.matches(v)) Color(0xFF000000.toInt() or v.substring(1).toInt(16)) else null
}
