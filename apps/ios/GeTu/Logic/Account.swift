import Foundation

// The privacy agreement (ADR 0026 §7) and deleting one's own account (ADR 0027); port of apps/android/app/src/main/java/ch/getu/app/Account.kt.

/// The version still to accept; nil while none is set or the account has accepted it.
func agreementDue(current: String?, accepted: String?) -> String? { current == accepted ? nil : current }

/// The full text, served with the help from `docs/legal/`.
func agreementURL(_ base: URL) -> URL { base.appendingPathComponent("hilfe/rechtliches/datenschutzvereinbarung/") }

/// What the delete screen says after a refusal.
func deleteError(_ e: Error) -> String {
    if e is KeyFailure { return keyError(e) }
    let t = tooMany(e)
    if !t.isEmpty { return t }
    return switch (e as? ApiError)?.code {
    case "last_admin": "Du bist der einzige Admin. Wähle unten, was mit dem Verein passieren soll."
    case "invalid_credentials": "Das Passwort stimmt nicht."
    case "password_upgrade_required": "Dein Konto hat noch ein altes Passwort. Setz zuerst über «Passwort vergessen?» auf der Anmeldeseite ein neues."
    case "last_platform_admin": "Du bist der einzige Plattform-Admin. Bestimme zuerst einen zweiten."
    // A club got a second admin meanwhile, so it cannot be deleted any more: the list is asked again.
    case "validation": "Bei deinen Vereinen hat sich etwas geändert. Versuche es nochmals."
    default: GENERIC_ERROR
    }
}
