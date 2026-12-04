package ch.getu.app

import android.app.TimePickerDialog
import android.content.Context
import android.content.Intent
import android.content.ContentValues
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.getu.api.models.DisciplineCode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import okhttp3.ResponseBody
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

// Pieces several Admin screens share.

/** Sheet with text fields: fully expanded, lifted above the keyboard (the `FeedbackSheet` pattern). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormSheet(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) =
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Text(title, style = MaterialTheme.typography.headlineMedium)
            content()
        }
    }

/** System date picker of the Kalender dialog, for one date `initial` (YYYY-MM-DD). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GDatePicker(initial: String, onPick: (String) -> Unit, onClose: () -> Unit) {
    val state = rememberDatePickerState(LocalDate.parse(initial).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
    DatePickerDialog(
        onClose,
        { GTextButton("OK", { state.selectedDateMillis?.let { onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }; onClose() }) },
        dismissButton = { GTextButton("Abbrechen", onClose) },
    ) { DatePicker(state) }
}

/** The system time picker (24 h) as a field; `HH:mm` in and out. */
@Composable
fun TimeField(label: String, value: String, onPick: (String) -> Unit) {
    val ctx = LocalContext.current
    PickerField(label, value) {
        val (h, m) = value.split(":").map { it.toInt() }
        TimePickerDialog(ctx, { _, hh, mm -> onPick("%02d:%02d".format(hh, mm)) }, h, m, true).show()
    }
}

/** Label, switch; optional muted line. */
@Composable
fun SwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit, sub: String = "") =
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            if (sub.isNotEmpty()) Muted(sub)
        }
        Switch(checked, onChange, Modifier.semantics { contentDescription = label }, colors = SwitchDefaults.colors(checkedTrackColor = Tok.petrol, checkedThumbColor = Color.White))
    }

/** `−  3  +` for small counts (devices per training, coaches needed, hall devices). */
@Composable
fun Stepper(label: String, value: Int, min: Int, max: Int, onChange: (Int) -> Unit, sub: String = "") =
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            if (sub.isNotEmpty()) Muted(sub)
        }
        IconButton({ onChange(value - 1) }, enabled = value > min) { Text("−", style = MaterialTheme.typography.headlineMedium, color = if (value > min) Tok.ink else Tok.inkMuted) }
        Text(value.toString(), Modifier.semantics { contentDescription = "$label: $value" }, style = MaterialTheme.typography.titleMedium)
        IconButton({ onChange(value + 1) }, enabled = value < max) { Text("+", style = MaterialTheme.typography.headlineMedium, color = if (value < max) Tok.ink else Tok.inkMuted) }
    }

/** A word on a soft background: status of a login, a preview cell, an import. Colour never carries the meaning alone. */
@Composable
fun Pill(text: String, bg: Color = Tok.surfaceRaised, fg: Color = Tok.ink, icon: androidx.compose.ui.graphics.vector.ImageVector? = null) =
    Row(Modifier.background(bg, RoundedCornerShape(50)).border(1.dp, Tok.line, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        if (icon != null) Icon(icon, null, Modifier.size(14.dp), tint = fg)
        Text(text, color = fg, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
    }

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) = Text(text, modifier.padding(horizontal = Tok.space4, vertical = Tok.space2), style = MaterialTheme.typography.titleMedium)

@Composable
fun Confirm(title: String, text: String, action: String, onConfirm: () -> Unit, onDismiss: () -> Unit, danger: Boolean = true) = AlertDialog(
    onDismiss,
    confirmButton = { GTextButton(action, { onConfirm() }, danger = danger) },
    dismissButton = { GTextButton("Abbrechen", onDismiss) },
    title = { Text(title) },
    text = { Text(text) },
)

fun stamp(d: java.time.OffsetDateTime): String = d.atZoneSameInstant(java.time.ZoneId.of("Europe/Zurich")).format(java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm"))

fun fileSize(b: Int) = if (b < 1024 * 1024) "${maxOf(1, Math.round(b / 1024f))} KB" else "%.1f MB".format(java.util.Locale.GERMAN, b / 1024.0 / 1024.0)

/** Share sheet with plain text (invite link). */
fun share(ctx: Context, text: String, title: String) =
    ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), title))

/**
 * Streams a download into the public Downloads folder (MediaStore, no permission needed from Android 10) and returns the name.
 * shortcut: below Android 10 the file goes to the app's own Downloads folder (visible to file managers, removed with the app); upgrade if minSdk keeps 26 and coaches use old phones.
 */
fun saveDownload(ctx: Context, name: String, mime: String, body: ResponseBody) {
    body.byteStream().use { input ->
        if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, mime); put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS) }
            val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw java.io.IOException("no uri")
            ctx.contentResolver.openOutputStream(uri)!!.use { input.copyTo(it) }
        } else {
            val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)!!.apply { mkdirs() }
            java.io.File(dir, name).outputStream().use { input.copyTo(it) }
        }
    }
}

/** Writes a download to the cache and opens the share sheet (Drive, Mail, Sheets); the file is shared through the FileProvider and goes away with the cache. */
fun shareFile(ctx: Context, name: String, mime: String, body: ResponseBody) {
    val file = java.io.File(ctx.cacheDir, "exports").apply { mkdirs() }.resolve(name)
    body.byteStream().use { input -> file.outputStream().use { input.copyTo(it) } }
    val uri = androidx.core.content.FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
    ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), name))
}

/** Runs an API write from a sheet or dialog: the API's refusal goes to `setError`, success to `done`. */
fun CoroutineScope.save(setBusy: (Boolean) -> Unit, setError: (String) -> Unit, done: () -> Unit, block: suspend () -> Unit) {
    setBusy(true); setError("")
    launch { try { block(); done() } catch (e: ApiError) { setError(errText(e)); setBusy(false) } }
}

val DISC_NAME = mapOf(DisciplineCode.Ba to "Barren", DisciplineCode.Re to "Reck", DisciplineCode.Bo to "Boden", DisciplineCode.SSB to "Schulstufenbarren", DisciplineCode.SR to "Schaukelringe", DisciplineCode.Sp to "Sprung")
