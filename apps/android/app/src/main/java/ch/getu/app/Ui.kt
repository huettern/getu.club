package ch.getu.app

import androidx.compose.ui.semantics.heading
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.animation.fadeOut
import androidx.compose.animation.core.snap
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.height
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.Role
import ch.getu.api.models.GetLoginPage200Response

private val semibold = FontWeight.SemiBold

/** Primary = petrol fill; otherwise outlined in ink-muted. Disabled is the token "white + line + muted" (the `.btn[disabled]` of the design wireframes in `docs/wireframes`). */
@Composable
fun GButton(text: String, onClick: () -> Unit, primary: Boolean = false, enabled: Boolean = true, pill: Boolean = false, modifier: Modifier = Modifier.fillMaxWidth(), danger: Boolean = false) {
    val colors = ButtonDefaults.buttonColors(
        containerColor = if (danger) Tok.absent else if (primary) Tok.petrol else Tok.surfaceRaised, contentColor = if (primary || danger) Color.White else Tok.ink,
        disabledContainerColor = Tok.surfaceRaised, disabledContentColor = Tok.inkMuted,
    )
    val border = BorderStroke(1.dp, if (!enabled) Tok.line else if (danger) Tok.absent else if (primary) Tok.petrol else Tok.inkMuted)
    Button(onClick, modifier.heightIn(min = 48.dp), enabled, if (pill) RoundedCornerShape(24.dp) else MaterialTheme.shapes.medium, colors, border = border) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontWeight = semibold))
    }
}

@Composable
fun GTextButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, danger: Boolean = false) =
    TextButton(onClick, modifier.heightIn(min = 48.dp), enabled, colors = ButtonDefaults.textButtonColors(contentColor = if (danger) Tok.absent else Tok.petrol, disabledContentColor = Tok.inkMuted)) { Text(text, style = MaterialTheme.typography.labelLarge.copy(fontWeight = semibold)) }

/** Label above the field, optional caption below; `contentType` feeds Android autofill and the password manager. */
@Composable
fun GField(label: String, value: String, onChange: (String) -> Unit, password: Boolean = false, email: Boolean = false, contentType: ContentType? = null, caption: String = "", number: Boolean = false, multiline: Boolean = false, floating: Boolean = false) {
    var shown by remember { mutableStateOf(false) }
    val hint = contentType ?: if (password) ContentType.Password else if (email) ContentType.EmailAddress else null
    Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
        if (!floating) Text(label, Modifier.clearAndSetSemantics { }, color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
        OutlinedTextField(
            value, onChange, Modifier.fillMaxWidth().heightIn(min = 56.dp).semantics { contentDescription = label; if (hint != null) this.contentType = hint },
            label = if (floating) ({ Text(label) }) else null,
            singleLine = !multiline, minLines = if (multiline) 3 else 1,
            visualTransformation = if (password && !shown) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(
                keyboardType = if (password) KeyboardType.Password else if (email) KeyboardType.Email else if (number) KeyboardType.Number else KeyboardType.Text,
                capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
            ),
            trailingIcon = if (password) ({
                IconButton({ shown = !shown }) { Icon(if (shown) Icons.eyeOff else Icons.eye, if (shown) "Passwort verbergen" else "Passwort anzeigen", tint = Tok.inkMuted) }
            }) else null,
            shape = MaterialTheme.shapes.medium,
            colors = OutlinedTextFieldDefaults.colors(
                unfocusedBorderColor = Tok.inkMuted, focusedBorderColor = Tok.petrol,
                unfocusedContainerColor = Tok.surfaceRaised, focusedContainerColor = Tok.surfaceRaised,
            ),
        )
        if (caption.isNotEmpty()) Text(caption, color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
    }
}

/** Error box of the design wireframes: 1.5 dp (density-independent pixels) red border, the first sentence bold in red. */
@Composable
fun ErrorText(text: String) {
    if (text.isEmpty()) return
    val cut = text.indexOf(". ").let { if (it < 0) text.length else it + 1 }
    Text(
        buildAnnotatedString { withStyle(SpanStyle(color = Tok.absent, fontWeight = FontWeight.Bold)) { append(text.substring(0, cut)) }; append(text.substring(cut)) },
        Modifier.fillMaxWidth().border(1.5.dp, Tok.absent, MaterialTheme.shapes.medium).padding(12.dp).semantics { liveRegion = LiveRegionMode.Assertive },
        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal),
    )
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier) = Text(text, modifier, color = Tok.inkMuted, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))

@Composable
fun Title(text: String) = Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)

/** Top app bar of the design wireframes: 64 dp, white, title left, back arrow when `onBack` is set, icon `actions` right. */
@Composable
fun AppBar(title: String, onBack: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().height(64.dp).background(Tok.surfaceRaised).padding(horizontal = Tok.space1), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton(onBack) { Icon(Icons.back, "Zurück") }
        Text(title, Modifier.weight(1f).padding(start = if (onBack == null) 12.dp else 0.dp).semantics { heading() }, style = MaterialTheme.typography.headlineMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        actions()
    }
    HorizontalDivider(color = Tok.line)
}

/** Light pill snackbar (replaces the `toast` of `apps/web/src/act.tsx`): fits its content, centered, separated from the page by a shadow. */
@Composable
fun GSnackbarHost(state: SnackbarHostState, modifier: Modifier = Modifier) = SnackbarHost(state, modifier.fillMaxWidth().padding(horizontal = 12.dp), snackbar = {
    Box(Modifier.fillMaxWidth(), Alignment.Center) {
        // No `Modifier.shadow`: `Snackbar` casts its own, and it pads the modifier by 12 dp, so ours drew a ring around the pill.
        Snackbar(it, shape = CircleShape, containerColor = Tok.surfaceRaised, contentColor = Tok.ink, actionColor = Tok.petrol)
    }
})

/** Navigation transition of both NavHosts: the leaving screen vanishes at once (it has no own background, so a lingering one would show through). */
val exitNow = fadeOut(snap())

/** Petrol login header: white lockup, rings decoration, headline. No club here. */
@Composable
private fun BrandHeader() {
    val shape = RoundedCornerShape(bottomStart = 28.dp, bottomEnd = 28.dp)
    // At least 236 dp: a large text size makes the headline taller.
    Box(Modifier.fillMaxWidth().clip(shape).background(Tok.petrol)) {
        // Rings on their straps, the geometry of the 96-unit brand symbol, scaled to 300 dp.
        Box(Modifier.matchParentSize()) { Canvas(Modifier.align(Alignment.TopEnd).wrapContentSize(Alignment.TopEnd, unbounded = true).offset(86.dp, (-70).dp).size(300.dp)) {
            val u = size.width / 96f
            val strap = Stroke(3.6f * u, cap = StrokeCap.Round)
            drawLine(Tok.petrolLine, Offset(29f * u, 0f), Offset(29f * u, 44f * u), strap.width, StrokeCap.Round)
            drawLine(Tok.petrolLine, Offset(67f * u, 0f), Offset(67f * u, 44f * u), strap.width, StrokeCap.Round)
            drawCircle(Tok.petrolLine, 13f * u, Offset(29f * u, 60f * u), style = Stroke(4.6f * u))
            drawCircle(Tok.petrolLine, 13f * u, Offset(67f * u, 60f * u), style = Stroke(4.6f * u))
        } }
        Column(Modifier.fillMaxWidth().heightIn(min = 236.dp).statusBarsPadding().padding(start = 24.dp, end = 24.dp, top = 16.dp, bottom = 28.dp), Arrangement.SpaceBetween) {
            Image(painterResource(R.drawable.brand_lockup_white), "GeTu.club", Modifier.height(40.dp))
            Text("Der Trainingsalltag deines Turnvereins.", Modifier.widthIn(max = 270.dp), color = Tok.surface, style = MaterialTheme.typography.displayLarge.copy(fontSize = 26.sp, lineHeight = 30.sp))
        }
    }
}

/** Page chrome of the public screens: with `bar` an app bar (sub-screens), else the brand header (login). No card, 16 dp gaps. */
@Composable
fun AuthShell(page: GetLoginPage200Response?, bar: String? = null, onBack: (() -> Unit)? = null, footer: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    val uri = LocalUriHandler.current
    Column(Modifier.fillMaxSize().imePadding().navigationBarsPadding()) {
        if (bar != null) AppBar(bar, onBack)
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
            if (bar == null) BrandHeader()
            Box(Modifier.fillMaxWidth(), Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 440.dp).padding(if (bar == null) PaddingValues(start = Tok.space6, end = Tok.space6, top = 32.dp, bottom = Tok.space6) else PaddingValues(Tok.space4)), Arrangement.spacedBy(if (bar == null) 20.dp else Tok.space4)) {
                    content()
                    if (footer && page != null && page.privacyUrl.isNotEmpty()) GTextButton("Datenschutzerklärung", { uri.openUri(page.privacyUrl) }, Modifier.align(Alignment.CenterHorizontally))
                    if (bar == null) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
                        Image(painterResource(R.drawable.brand_symbol), null, Modifier.size(18.dp))
                        Text("läuft auf GeTu.club", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall.copy(fontSize = 13.sp, lineHeight = 18.sp))
                    }
                }
            }
        }
    }
}

@Composable
fun ColorSquare() = Box(Modifier.size(10.dp).background(Tok.sportGetu, RoundedCornerShape(2.dp)))

/** 2 to 3 options as one segmented control (the `.seg` of the design wireframes), 48 dp high. */
@Composable
fun GSegmented(options: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) =
    SingleChoiceSegmentedButtonRow(modifier.fillMaxWidth()) {
        options.forEachIndexed { i, o ->
            SegmentedButton(
                i == selected, { onSelect(i) }, SegmentedButtonDefaults.itemShape(i, options.size, MaterialTheme.shapes.medium), Modifier.heightIn(min = 48.dp), enabled,
                colors = SegmentedButtonDefaults.colors(
                    activeContainerColor = Tok.petrolSoft, activeContentColor = Tok.ink, activeBorderColor = Tok.inkMuted,
                    inactiveContainerColor = Tok.surfaceRaised, inactiveContentColor = Tok.ink, inactiveBorderColor = Tok.inkMuted,
                ),
                icon = {}, contentPadding = PaddingValues(horizontal = 4.dp),
            ) { Text(o, maxLines = 2, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge.copy(fontWeight = if (i == selected) semibold else FontWeight.Medium)) }
        }
    }

class Opt(val value: String, val label: String, val dot: Boolean = false, val sub: String? = null, val enabled: Boolean = true)

/** More than 3 options: a bottom-sheet list, with a search field above 10 options or for people. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PickerSheet(title: String, options: List<Opt>, selected: String, onPick: (String) -> Unit, onDismiss: () -> Unit, search: Boolean = options.size > 10) =
    ModalBottomSheet(onDismiss) {
        var q by remember { mutableStateOf("") }
        Text(title, Modifier.padding(horizontal = Tok.space4), style = MaterialTheme.typography.titleMedium)
        if (search) Box(Modifier.padding(Tok.space4)) { GField("Suchen", q, { q = it }) }
        LazyColumn(Modifier.padding(bottom = Tok.space6)) {
            items(options.filter { q.isBlank() || it.label.contains(q.trim(), ignoreCase = true) }) { o ->
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).selectable(o.value == selected, enabled = o.enabled || o.value == selected, onClick = { onPick(o.value) }, role = Role.RadioButton).padding(horizontal = Tok.space4), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    if (o.dot) ColorSquare()
                    Column(Modifier.weight(1f).padding(vertical = Tok.space2)) {
                        Text(o.label, color = if (o.enabled || o.value == selected) Color.Unspecified else Tok.inkMuted, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (o.value == selected) semibold else FontWeight.Normal))
                        if (o.sub != null) Muted(o.sub)
                    }
                    if (o.value == selected) Icon(Icons.check, "Ausgewählt", tint = Tok.petrol)
                }
            }
        }
    }

/** The `.in` of the design wireframes: label above, bordered 56 dp field showing the value, chevron; opens a picker. */
@Composable
fun PickerField(label: String, value: String, onClick: () -> Unit) =
    Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
        Text(label, Modifier.clearAndSetSemantics { }, color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).border(1.dp, Tok.inkMuted, MaterialTheme.shapes.medium).background(Tok.surfaceRaised, MaterialTheme.shapes.medium)
                .clickable(role = Role.Button, onClick = onClick).semantics { contentDescription = "$label: $value" }.padding(start = Tok.space4, end = Tok.space2),
            Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically,
        ) {
            Text(value, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.expand, null, Modifier.size(24.dp), tint = Tok.inkMuted)
        }
    }
