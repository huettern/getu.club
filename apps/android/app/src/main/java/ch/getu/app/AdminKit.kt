package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

// Pieces shared by several screens.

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

/** A word on a soft background: status of a login, a preview cell, an import. Colour never carries the meaning alone. */
@Composable
fun Pill(text: String, bg: Color = Tok.surfaceRaised, fg: Color = Tok.ink, icon: androidx.compose.ui.graphics.vector.ImageVector? = null) =
    Row(Modifier.background(bg, RoundedCornerShape(50)).border(1.dp, Tok.line, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        if (icon != null) Icon(icon, null, Modifier.size(14.dp), tint = fg)
        Text(text, color = fg, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
    }
