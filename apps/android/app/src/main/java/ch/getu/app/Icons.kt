package ch.getu.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

// The bottom-bar icons from `apps/web/src/App.tsx` (ICONS): the same 24 px stroke paths, with circles and rectangles written as paths.
private fun icon(name: String, vararg d: String) = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
    d.forEach {
        addPath(PathParser().parsePathString(it).toNodes(), stroke = SolidColor(Color.Black), strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
    }
}.build()

private fun circle(cx: Int, cy: Int, r: Int) = "M${cx - r} ${cy}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0"

object Icons {
    val home = icon("home", "M4 11l8-7 8 7v9H4z")
    val plan = icon("plan", "M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 10h16M8 3v4M16 3v4")
    val att = icon("att", "M7 4h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 12l2 2 4-4M9 4V3h6v1")
    val board = icon("board", circle(9, 8, 3), "M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M17 5v6M14 8h6")
    val back = icon("back", "M20 12H5M11 6l-6 6 6 6")
    val chevron = icon("chevron", "M9 6l6 6-6 6")
    val gymnast = icon("gymnast", circle(12, 5, 2), "M12 7v7M7 9l5 2 5-2M12 14l-4 6M12 14l4 6")
    val person = icon("person", circle(12, 8, 4), "M5 20c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5")
    val chat = icon("chat", "M4 5h16v11H10l-5 4v-4H4zM9 10h6")
    val logout = icon("logout", "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10")
    val today = icon("today", "M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 10h16M8 3v4M16 3v4", circle(12, 15, 1))
    val check = icon("check", "M5 12l5 5 9-10")
    val warn = icon("warn", "M12 4l9 16H3zM12 10v4M12 17v.5")
    val expand = icon("expand", "M6 9l6 6 6-6")
    val collapse = icon("collapse", "M6 15l6-6 6 6")
    val search = icon("search", circle(11, 11, 6), "M16 16l4.5 4.5")
    val close = icon("close", "M6 6l12 12M18 6L6 18")
    val add = icon("add", "M12 5v14M5 12h14")
    val print = icon("print", "M7 8V4h10v4M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M7 14h10v6H7z")
    val moreVert = icon("moreVert", "M12 6v.01M12 12v.01M12 18v.01")
    val drag = icon("drag", "M5 9h14M5 15h14")
    val help = icon("help", "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 .9-1 1.7M12 17h.01", circle(12, 12, 9))
    val eye = icon("eye", "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", circle(12, 12, 3))
    val swap = icon("swap", "M4 8h14M14 4l4 4-4 4", "M20 16H6M10 12l-4 4 4 4")
    val eyeOff = icon("eyeOff", "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", circle(12, 12, 3), "M4 4l16 16")
    val admin = icon("admin", "M4 6h9M17 6h3M4 12h2M10 12h10M4 18h7M15 18h5", circle(15, 6, 2), circle(8, 12, 2), circle(13, 18, 2))
    val trophy = icon("trophy", "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8 20h8M9 17h6")
    val more = icon("more", "M4 7h16M4 12h16M4 17h16")
    // Apparatus icons from `apps/web/src/icons.tsx`, keyed by the two-capital code (for example BA).
    private val apparatusIcons = mapOf(
        "BA" to icon("barren", "M2 20h20", "M3 10h14M7 7h14", "M5 10v10M15 10v10M9 7v3M19 7v13"),
        "RE" to icon("reck", "M4 5h16", "M6 5v15M18 5v15M3.5 20h5M15.5 20h5"),
        "BO" to icon("boden", "M3 17.5l4-5h14l-4 5z"),
        "SSB" to icon("stufenbarren", "M2 20h20", "M3 13h11M9 5h12", "M5 13v7M12 13v7M11 5v8M19 5v15"),
        "SR" to icon("ringe", "M7.5 3v8M16.5 3v8", "M4 15a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0", "M13 15a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0"),
        "SP" to icon("sprung", "M3 16l18-7", "M6 14.9V20M17 10.6V20M4.5 20h3M15.5 20h3", "M6 17.5l11-4.3"),
    )
    fun apparatus(code: String): ImageVector? = apparatusIcons[code.uppercase()]
}
