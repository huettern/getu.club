package ch.getu.app.logic

// Port of apps/web/src/emailStep.ts. Change both sides together; the test cases are the same.

enum class Dismissal { later, sent }

/** True while the username still logs in (the last day counts). */
fun deadlineOpen(until: String?, today: String): Boolean = !until.isNullOrEmpty() && today <= until

/** "later" only holds until the deadline; "sent" always holds so the page never traps anyone. */
fun needsEmailStep(emailVerified: Boolean, usernameLoginUntil: String?, dismissed: Dismissal?, today: String): Boolean =
    !emailVerified && dismissed != Dismissal.sent && !(dismissed == Dismissal.later && deadlineOpen(usernameLoginUntil, today))

const val RESEND_SECONDS = 60

/** Seconds left until a resend is allowed; `sentAt` and `now` are epoch milliseconds. */
fun resendLeft(sentAt: Long, now: Long, cooldown: Int = RESEND_SECONDS): Int =
    minOf(cooldown.toDouble(), maxOf(0.0, Math.ceil(cooldown - (now - sentAt) / 1000.0))).toInt()

fun resendLabel(left: Int): String = if (left > 0) "Erneut senden in $left s" else "Erneut senden"

/** Text for the 429 answer (too many requests) of `POST /me/email`, which allows one mail per minute. */
fun waitText(retryAfter: Int? = null): String =
    "Der letzte Link ist eben erst unterwegs. Versuche es in ${maxOf(1, retryAfter ?: RESEND_SECONDS)} Sekunden nochmals."

/** "Ab 28.12.2026": the deadline day is the last one that works. */
fun bannerText(until: String?, today: String): String =
    if (deadlineOpen(until, today)) "Ab ${formatDate(addDays(until!!, 1))} ist die Anmeldung nur noch mit E-Mail möglich."
    else "Die Anmeldung ist nur noch mit E-Mail möglich."
