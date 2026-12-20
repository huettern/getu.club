import Foundation

// Port of the error texts in apps/android/app/src/main/java/ch/getu/app/Auth.kt and apps/android/app/src/main/java/ch/getu/app/EmailStep.kt.

let GENERIC_ERROR = "Das hat nicht geklappt. Versuche es nochmals."

/// 429 (too many requests) texts, as `tooMany` in apps/web/src/auth.tsx; empty when `e` is not a rate limit.
func tooMany(_ e: Error) -> String {
    guard let e = e as? ApiError else { return "" }
    switch e.code {
    case "login_locked": return "Zu viele Fehlversuche. Versuche es in \(lockMinutes(e.retryAfter ?? 0)) Minuten wieder."
    case "rate_limited": return "Zu viele Anfragen. Versuche es in \(lockMinutes(e.retryAfter ?? 0)) Minuten wieder."
    default: return ""
    }
}

func loginError(_ e: Error) -> String {
    let t = tooMany(e)
    if !t.isEmpty { return t }
    return (e as? ApiError)?.code == "invalid_credentials"
        ? "Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht."
        : "Anmelden hat nicht geklappt. Versuche es nochmals."
}

/// Error text for POST /me/email (`mailError` in apps/web/src/email.tsx).
func mailError(_ e: Error) -> String {
    guard let e = e as? ApiError else { return GENERIC_ERROR }
    if e.code == "email_taken" { return "Diese E-Mail-Adresse gehört schon jemand anderem." }
    if e.status == 429 { return waitText(e.retryAfter) }
    if e.code == "validation" { return "Das sieht nicht wie eine E-Mail-Adresse aus." }
    return GENERIC_ERROR
}

// Port of apps/android/app/src/main/java/ch/getu/app/Act.kt: same texts as apps/web/src/act.tsx; the API's error code stays the authority.
private let ACT_TEXT = [
    "slot_taken": "Schon vergeben",
    "already_coaching": "Du leitest an diesem Tag schon eine Gruppe",
    "too_late": "Dafür ist es zu spät: Nur ein Cheftrainer kann das jetzt noch ändern.",
    "training_cancelled": "Dieses Training fällt aus.",
    "forbidden": "Dafür fehlt dir die Berechtigung.",
    "list_stale": "Jemand anderes hat diese Übung inzwischen geändert. Neu laden?",
    "validation": "Diese Eingabe ist nicht erlaubt.",
    "preview_stale": "Die Regeln haben sich geändert. Vorschau neu geladen.",
    "discipline_clash": "Es gibt Gerätekonflikte. Nimm sie in Kauf oder passe die Regeln an.",
    "email_taken": "Diese E-Mail-Adresse gehört schon einer anderen Person.",
    "js_number_taken": "Diese J+S-Nummer gehört schon jemand anderem.",
    "last_admin": "Mindestens ein Admin muss aktiv bleiben.",
    "cannot_lock_self": "Das eigene Login lässt sich nicht sperren.",
    "person_in_use": "Diese Person ist im Plan eingeteilt. Sperre stattdessen das Login.",
    "feature_off": "Diese Funktion ist für deinen Verein ausgeschaltet.",
]

func errText(_ e: Error) -> String { (e as? ApiError).flatMap { ACT_TEXT[$0.code] } ?? GENERIC_ERROR }
