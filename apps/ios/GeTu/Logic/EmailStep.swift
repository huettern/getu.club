import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/EmailStep.kt (itself a port of apps/web/src/emailStep.ts). Change all sides together; the test cases are the same.

enum Dismissal: String { case later, sent }

/// True while the username still logs in (the last day counts).
func deadlineOpen(_ until: String?, _ today: String) -> Bool { !(until ?? "").isEmpty && today <= until! }

/// "later" only holds until the deadline; "sent" always holds so the page never traps anyone.
func needsEmailStep(emailVerified: Bool, usernameLoginUntil: String?, dismissed: Dismissal?, today: String) -> Bool {
    !emailVerified && dismissed != .sent && !(dismissed == .later && deadlineOpen(usernameLoginUntil, today))
}

let RESEND_SECONDS = 60

/// Seconds left until a resend is allowed; `sentAt` and `now` are epoch ms.
func resendLeft(_ sentAt: Int64, _ now: Int64, cooldown: Int = RESEND_SECONDS) -> Int {
    Int(min(Double(cooldown), max(0, (Double(cooldown) - Double(now - sentAt) / 1000).rounded(.up))))
}

func resendLabel(_ left: Int) -> String { left > 0 ? "Erneut senden in \(left) s" : "Erneut senden" }

/// Calm text for a 429 (too many requests) from POST /me/email, which sends one mail per minute.
func waitText(_ retryAfter: Int? = nil) -> String {
    "Der letzte Link ist eben erst unterwegs. Versuche es in \(max(1, retryAfter ?? RESEND_SECONDS)) Sekunden nochmals."
}

/// "Ab 28.12.2026": the deadline day is the last one that works.
func bannerText(_ until: String?, _ today: String) -> String {
    deadlineOpen(until, today)
        ? "Ab \(formatDate(addDays(until!, 1))) ist die Anmeldung nur noch mit E-Mail möglich."
        : "Die Anmeldung ist nur noch mit E-Mail möglich."
}
