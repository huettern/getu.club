package ch.getu.app

import android.graphics.Bitmap
import android.os.Build
import android.util.Base64
import android.view.View
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.core.view.drawToBitmap
import ch.getu.api.models.FeedbackScreenshot
import ch.getu.app.logic.SHOT_MAX_BYTES
import ch.getu.app.logic.fitSize
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import ch.getu.api.models.CreateFeedbackRequest
import ch.getu.api.models.FeedbackClient
import ch.getu.api.models.FeedbackKind
import ch.getu.api.models.FeedbackPage
import ch.getu.api.models.Me

import ch.getu.app.logic.FeedbackDraft
import ch.getu.app.logic.KINDS
import ch.getu.app.logic.TEXT_MAX
import ch.getu.app.logic.THANKS
import ch.getu.app.logic.buildBody
import ch.getu.app.logic.sendError
import ch.getu.app.logic.textError
import kotlinx.coroutines.launch

/** The draft survives closing the sheet and rotation; it is cleared after a send. */
@Composable
fun rememberFeedbackDraft() = rememberSaveable(
    saver = listSaver(save = { listOf(it.value.kind.value, it.value.text, it.value.withPage) }, restore = { mutableStateOf(FeedbackDraft(FeedbackKind.entries.first { k -> k.value == it[0] }, it[1] as String, it[2] as Boolean)) }),
) { mutableStateOf(FeedbackDraft()) }

/** Modal sheet over the current screen. `page` was captured when «Feedback senden» was tapped. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedbackSheet(me: Me, page: FeedbackPage?, screen: Bitmap?, draft: FeedbackDraft, setDraft: (FeedbackDraft) -> Unit, onSent: () -> Unit, onDismiss: () -> Unit) {
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val width = LocalConfiguration.current.screenWidthDp
    var withShot by rememberSaveable { mutableStateOf(true) }
    var shot by remember { mutableStateOf<Shot?>(null) }
    // The result is written back on Main: under Robolectric the effect otherwise resumes on the worker thread and the write is never seen.
    LaunchedEffect(screen) { if (screen != null) { val e = withContext(Dispatchers.Default) { encodeShot(screen) }; withContext(Dispatchers.Main) { shot = e } } }
    val submit = {
        val bad = textError(draft.text)
        if (bad.isNotEmpty()) error = bad
        else {
            busy = true
            error = ""
            scope.launch {
                val api = GetuApp.api
                try {
                    api.call { api.feedback.createFeedback(buildBody(draft, page, clientInfo(width), shot?.takeIf { withShot }?.let { FeedbackScreenshot(FeedbackScreenshot.Type.imageSlashJpeg, Base64.encodeToString(it.jpeg, Base64.NO_WRAP)) })) }
                    onSent()
                } catch (e: ApiError) { error = sendError(e); busy = false }
            }
        }
    }
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Text("Feedback senden", style = MaterialTheme.typography.headlineMedium)
            Muted("Etwas funktioniert nicht oder könnte besser sein? Deine Nachricht geht an den Webmaster.")
            Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                Muted("Worum geht es?")
                GSegmented(KINDS.map { it.second }, KINDS.indexOfFirst { it.first == draft.kind }, { setDraft(draft.copy(kind = KINDS[it].first)) })
            }
            Column(verticalArrangement = Arrangement.spacedBy(Tok.space1)) {
                val label = "Was ist passiert, oder was wünschst du dir?"
                Muted(label)
                OutlinedTextField(
                    draft.text, { setDraft(draft.copy(text = it.take(TEXT_MAX))) }, Modifier.fillMaxWidth().heightIn(min = 140.dp).semantics { contentDescription = label },
                    minLines = 5, isError = error.isNotEmpty(),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    shape = MaterialTheme.shapes.medium,
                    colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = Tok.inkMuted, focusedBorderColor = Tok.petrol, unfocusedContainerColor = Tok.surfaceRaised, focusedContainerColor = Tok.surfaceRaised),
                )
            }
            ErrorText(error)
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Aktuelle Seite mitsenden", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                    if (page != null) Muted((if (page.title.isNotEmpty()) page.title + " " else "") + "(${page.path})") else Muted("Diese Seite lässt sich nicht mitsenden.")
                }
                Switch(
                    draft.withPage && page != null, { setDraft(draft.copy(withPage = it)) }, Modifier.semantics { contentDescription = "Aktuelle Seite mitsenden" }, enabled = page != null,
                    colors = SwitchDefaults.colors(checkedTrackColor = Tok.petrol, checkedThumbColor = Color.White),
                )
            }
            shot?.let { s ->
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(withShot, role = Role.Checkbox) { withShot = it }, Arrangement.spacedBy(Tok.space4), Alignment.CenterVertically) {
                    Checkbox(withShot, null, colors = CheckboxDefaults.colors(checkedColor = Tok.petrol))
                    Text("Bildschirmfoto mitsenden", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                    Image(s.preview.asImageBitmap(), "Vorschau des Bildschirmfotos", Modifier.height(72.dp).border(1.dp, Tok.line), contentScale = ContentScale.Fit)
                }
            }
            Muted("Dazu Version, Android-Version und Gerät. Keine Daten von Turner:innen.")
            if (me.emailVerified && !me.email.isNullOrEmpty()) Muted("Antworten kommen an ${me.email}.")
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                Column(Modifier.weight(1f)) { GButton("Abbrechen", onDismiss) }
                Column(Modifier.weight(1f)) { GButton("Feedback senden", { submit() }, primary = true, enabled = !busy) }
            }
        }
    }
}

private fun clientInfo(widthDp: Int) = FeedbackClient(
    "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
    "GeTu Android ${BuildConfig.VERSION_NAME}; Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}); ${Build.MANUFACTURER} ${Build.MODEL}",
    widthDp,
)

class Shot(val jpeg: ByteArray, val preview: Bitmap)

/** The window behind the sheet, drawn on the main thread before the sheet opens; null when it cannot be drawn. */
fun captureScreen(view: View): Bitmap? = try { view.rootView.drawToBitmap() } catch (e: Exception) { null }

/** Scaled to 1600 px, JPEG 80, then 60; null when still over 1 MiB (the feedback goes without image). */
fun encodeShot(src: Bitmap): Shot? {
    val (w, h) = fitSize(src.width, src.height)
    val bmp = if (w == src.width && h == src.height) src else Bitmap.createScaledBitmap(src, w, h, true)
    for (q in listOf(80, 60)) {
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.JPEG, q, out)
        if (out.size() <= SHOT_MAX_BYTES) return Shot(out.toByteArray(), bmp)
    }
    return null
}
