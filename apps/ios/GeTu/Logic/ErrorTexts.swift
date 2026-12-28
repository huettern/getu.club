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

/// `keyed`: the key login (crypto spec §4.2, ADR 0020 decision 2); an account that still has the old password hash (scrypt) gets the same 401 as a wrong key and a mail with the link for a new password.
func loginError(_ e: Error, keyed: Bool = false) -> String {
    if let k = e as? KeyFailure { return keyError(k) }
    let t = tooMany(e)
    if !t.isEmpty { return t }
    return (e as? ApiError)?.code == "invalid_credentials"
        ? "Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht." + (keyed ? " Falls dein Konto noch das alte Passwort hat, haben wir dir einen Link zum Setzen eines neuen Passworts per E-Mail geschickt." : "")
        : "Anmelden hat nicht geklappt. Versuche es nochmals."
}

func keyError(_ e: Error) -> String {
    switch e as? KeyFailure {
    case .weakParams: "Der Server verlangt schwächere Schutzeinstellungen, als die App zulässt."
    case .downgrade: "Der Server bietet die sichere Anmeldung nicht mehr an. Aus Sicherheitsgründen melden wir dich nicht an."
    case .wrongPassword: "Das Passwort stimmt nicht. Falls du es neu gesetzt hast, nimm das Wiederherstellungsblatt."
    case .wrongSheet: "Das Wiederherstellungsblatt stimmt nicht. Prüfe die Zeichen, auch die letzten zwei."
    case .derive, .noAccount, .noPasswordRow: GENERIC_ERROR
    case .noDevice: "Das Entsperren mit diesem Gerät hat nicht geklappt. Gib dein Passwort ein."
    case nil: { let t = tooMany(e); return t.isEmpty ? GENERIC_ERROR : t }()
    }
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
    "too_late": "Dafür ist es zu spät: Nur die Hauptleitung kann das jetzt noch ändern.",
    "training_cancelled": "Dieses Training fällt aus.",
    "forbidden": "Dafür fehlt dir die Berechtigung.",
    "read_only": READ_ONLY,
    "keys_locked": "Dein Schlüssel ist gesperrt. Entsperre ihn und versuche es nochmals.",
    "keys_not_released": "Ein Admin muss dich noch freigeben. Bis dahin kannst du das nicht speichern.",
    "unreadable": "Dieser Text lässt sich nicht lesen. Ersetze ihn, bevor du speicherst.",
    "key_epoch_stale": "Die Vereinsschlüssel haben gewechselt. Versuche es nochmals.",
    "id_taken": "Das hat nicht geklappt. Versuche es nochmals.",
    "list_stale": "Jemand anderes hat diese Übung inzwischen geändert. Neu laden?",
    "validation": "Diese Eingabe ist nicht erlaubt.",
    "preview_stale": "Die Regeln haben sich geändert. Vorschau neu geladen.",
    "discipline_clash": "Es gibt Gerätekonflikte. Nimm sie in Kauf oder passe die Regeln an.",
    "email_taken": "Diese E-Mail-Adresse gehört schon einer anderen Person.",
    "js_number_taken": "Diese J+S-Nummer gehört schon jemand anderem.",
    "last_admin": "Mindestens ein Admin muss aktiv bleiben.",
    "cannot_lock_self": "Das eigene Login lässt sich nicht sperren.",
    "person_in_use": "Diese Person ist noch im Plan eingeteilt (kommende Trainings oder Stammleitung). Nimm sie dort zuerst heraus.",
    "contest_not_live": "Dieser Wettkampf läuft nicht live. Noten erfasst jetzt nur die Hauptleitung.",
    "key_setup_required": CONTEST_KEYS,
    "feature_off": "Diese Funktion ist für deinen Verein ausgeschaltet.",
]

let CLUB_CHANGED = "Der Verein oder die Ansicht hat inzwischen gewechselt. Es wurde nichts gespeichert."
let LOST_CHANGE = "Deine letzte Änderung wurde nicht gespeichert."
let UNSAVED_GRADE = "Eine Note ist nicht gespeichert."
let UNSAVED_LIST = "Eine Übung oder Liste hat ungespeicherte Änderungen."
/// The notice after 409 `acting_ended`; no name when the app started into the ended session.
func endedTitle(_ name: String?) -> String { name.flatMap { $0.isEmpty ? nil : "Die Ansicht als \($0) ist beendet." } ?? "Die Ansicht ist beendet." }
func endedText(lost: Bool, me: String?) -> String { [lost ? LOST_CHANGE : nil, me.map { "Du bist wieder \($0.isEmpty ? "du selbst" : $0)." }].compactMap { $0 }.joined(separator: " ") }

/// Empty for `acting_ended`, `privacy_acceptance_required` and `club_changed`, which have their own notice and screen.
func errText(_ e: Error) -> String {
    let code = (e as? ApiError)?.code
    return code == "acting_ended" || code == "privacy_acceptance_required" || code == "club_changed" ? "" : code.flatMap { ACT_TEXT[$0] } ?? GENERIC_ERROR
}
