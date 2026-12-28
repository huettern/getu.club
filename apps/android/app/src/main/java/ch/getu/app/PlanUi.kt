package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ch.getu.api.models.GroupSession
import ch.getu.app.logic.LEGEND_NOTE
import ch.getu.app.logic.Packet
import ch.getu.app.logic.apparatusName
import ch.getu.app.logic.groupColor
import java.util.UUID

// Bits the Start and the Trainingsplan screens share.

/** White card with a hairline border, as the `.card` of the design wireframes (`docs/wireframes`). */
@Composable
fun GCard(modifier: Modifier = Modifier, color: Color = Tok.surfaceRaised, edge: Color = Tok.line, edgeWidth: Dp = 1.dp, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(color).border(edgeWidth, edge, MaterialTheme.shapes.large), content = content)

/** The group's round dot with a hairline ring (ADR 0017, `docs/adr/0017-group-colour.md`); nothing for no or an unknown colour. Always next to the name, so decorative. */
@Composable
fun GroupDot(color: String?) {
    val c = groupColor(color) ?: return
    Box(Modifier.size(10.dp).testTag("group-dot").background(c, CircleShape).border(1.dp, Tok.line, CircleShape))
}

/** The two-capital apparatus code with its icon; the full name is the spoken description. */
@Composable
fun Apparatus(code: String, modifier: Modifier = Modifier, style: TextStyle = MaterialTheme.typography.labelSmall, color: Color = Color.Unspecified) {
    val name = apparatusName(code)
    androidx.compose.foundation.layout.Row(modifier.semantics(mergeDescendants = true) { name?.let { contentDescription = it } }, verticalAlignment = Alignment.CenterVertically) {
        Icons.apparatus(code)?.let { androidx.compose.material3.Icon(it, null, Modifier.size(14.dp), tint = if (color == Color.Unspecified) Tok.inkMuted else color) }
        androidx.compose.material3.Text(code.uppercase(), color = color, style = style, softWrap = false)
    }
}

/** Always-visible legend of the apparatus codes, near the first use on the Trainingsplan. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ApparatusLegend() {
    FlowRow(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space4), Arrangement.spacedBy(Tok.space1)) {
        Packet.codes.forEach { c -> Row(verticalAlignment = Alignment.CenterVertically) { Apparatus(c); androidx.compose.material3.Text(" ${apparatusName(c)}", style = MaterialTheme.typography.labelSmall) } }
        androidx.compose.material3.Text(LEGEND_NOTE, style = MaterialTheme.typography.labelSmall)
    }
}

/** A title with the group's apparatus icons after it, as the Trainingsplan rows. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WithDisc(g: GroupSession, color: Color = Color.Unspecified, title: @Composable () -> Unit) = FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2), itemVerticalAlignment = Alignment.CenterVertically) { title(); g.resources.forEach { Apparatus(it, color = color) } }

fun disc(g: GroupSession) = g.resources.joinToString(" · ")

/** "Leitung: Anna, Du" / "Leitung offen": the coach line of `apps/web/src/Start.tsx`. */
fun coachNames(g: GroupSession, me: UUID): String {
    val names = g.slots.mapNotNull { x -> x.person?.let { if (it.id == me) "Du" else it.name } }
    return if (names.isEmpty()) "Leitung offen" else "Leitung: " + names.joinToString(", ") + if (g.slots.size > names.size) ", offen" else ""
}

/** The phone plan's coach line: names (yours bold with "(Du)"), one amber "Offen" per open slot; a group without any coach shows one "Offen". */
fun coachesLine(g: GroupSession, me: UUID): AnnotatedString {
    val named = g.slots.filter { it.person != null }
    val open = if (named.isNotEmpty()) g.slots.size - named.size else minOf(1, g.slots.size)
    val parts = named.map { x -> val p = x.person!!; if (p.id == me) "${p.name} (Du)" to true else p.name to false } + List(open) { "Offen" to null }
    return buildAnnotatedString {
        parts.forEachIndexed { i, (t, kind) ->
            if (i > 0) append(", ")
            when (kind) {
                true -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(t) }
                null -> withStyle(SpanStyle(color = Tok.amber, fontWeight = FontWeight.SemiBold)) { append(t) }
                false -> append(t)
            }
        }
    }
}
