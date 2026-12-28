package ch.getu.app

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.runtime.remember

/** A text typed and not sent; the unlock screen waits while there is one (see `AppViewModel.resume`). */
class TypedDraft(val hint: Boolean)

val typedDrafts = mutableStateSetOf<TypedDraft>()

/** Counts the calling composable's text as a typed draft while [typed]. */
@Composable
fun KeepDraft(typed: Boolean, hint: Boolean = false) {
    val draft = remember { TypedDraft(hint) }
    DisposableEffect(typed) {
        if (typed) typedDrafts += draft
        onDispose { typedDrafts -= draft }
    }
}

// Same texts as `apps/web/src/act.tsx`; the API's error code (for example `already_coaching`) stays the authority.
private val TEXT = mapOf(
    "slot_taken" to "Schon vergeben",
    "already_coaching" to "Du leitest an diesem Tag schon eine Gruppe",
    "too_late" to "Dafür ist es zu spät: Nur die Hauptleitung kann das jetzt noch ändern.",
    "training_cancelled" to "Dieses Training fällt aus.",
    "forbidden" to "Dafür fehlt dir die Berechtigung.",
    "list_stale" to "Jemand anderes hat diese Übung inzwischen geändert. Neu laden?",
    "validation" to "Diese Eingabe ist nicht erlaubt.",
    "preview_stale" to "Die Regeln haben sich geändert. Vorschau neu geladen.",
    "discipline_clash" to "Es gibt Gerätekonflikte. Nimm sie in Kauf oder passe die Regeln an.",
    "email_taken" to "Diese E-Mail-Adresse gehört schon einer anderen Person.",
    "js_number_taken" to "Diese J+S-Nummer gehört schon jemand anderem.",
    "last_admin" to "Mindestens ein Admin muss aktiv bleiben.",
    "cannot_lock_self" to "Das eigene Login lässt sich nicht sperren.",
    "person_in_use" to "Diese Person ist noch im Plan eingeteilt (kommende Trainings oder Stammleitung). Nimm sie dort zuerst heraus.",
    "account_shared" to "Dieses Login gehört nicht nur zu deinem Verein. Nur die Person selbst kann es ändern.",
    "feature_off" to "Diese Funktion ist für deinen Verein ausgeschaltet.",
    "unknown" to "Das hat nicht geklappt. Versuche es nochmals.",
)

fun errText(e: Throwable) = TEXT[(e as? ApiError)?.code] ?: TEXT.getValue("unknown")

/**
 * Runs an API change, reloads, then says the result in the snackbar (`block` returns the text, "" for none; with `undo` the snackbar offers «Rückgängig»).
 * A failure shows the German text of `apps/web/src/act.tsx` for the API's code. Suspends until the snackbar is gone: launch it, do not wait for it.
 */
suspend fun act(snack: SnackbarHostState, reload: suspend () -> Unit, undo: (suspend () -> Any?)? = null, block: suspend () -> String) {
    var failed = false
    val text = try { block() } catch (e: ApiError) { failed = true; errText(e) }
    reload()
    if (text.isEmpty()) return
    snack.currentSnackbarData?.dismiss()
    val r = snack.showSnackbar(text, if (!failed && undo != null) "Rückgängig" else null, duration = if (!failed && undo != null) SnackbarDuration.Long else SnackbarDuration.Short)
    if (r == SnackbarResult.ActionPerformed && undo != null) act(snack, reload) { undo(); "Rückgängig gemacht." }
}
