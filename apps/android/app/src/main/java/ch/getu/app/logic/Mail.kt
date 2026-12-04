package ch.getu.app.logic

import ch.getu.api.models.Feedback
import ch.getu.api.models.FeedbackKind
import ch.getu.api.models.MailStatus

// Port of apps/web/src/mail.ts.
/** A feedback page path is a link only when it is a plain relative app path (no scheme, no `//host`). */
fun safePath(p: String?) = !p.isNullOrEmpty() && p.startsWith("/") && !p.startsWith("//") && !Regex("[:\\\\\\u0000-\\u001f\\u007f]").containsMatchIn(p)

fun shorten(t: String, max: Int = 80) = if (t.length <= max) t else t.take(max - 1).trimEnd() + "…"

fun newCount(items: List<Feedback>) = items.count { it.status == Feedback.Status.new }

val MAIL_CHIP = mapOf(MailStatus.State.ready to "Bereit", MailStatus.State.off to "Aus", MailStatus.State.error to "Fehler")

fun mailRows(m: MailStatus, fmt: (java.time.OffsetDateTime) -> String): List<Pair<String, String>> = listOf(
    "Anbieter" to (m.host?.let { "SMTP · $it" } ?: "–"),
    "Absender" to (m.from ?: "–"),
    "Heute versendet" to "${m.sentToday} von ${m.dailyLimit}",
    "Letzter Fehler" to (m.lastError?.let { "${fmt(it.at)} · ${it.text}" } ?: "–"),
)
