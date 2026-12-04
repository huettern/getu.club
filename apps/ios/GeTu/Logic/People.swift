import Foundation

// Port of apps/android/.../logic/People.kt (itself a port of apps/web/src/people.ts).
typealias Person = Components.Schemas.Person
typealias LoginState = Components.Schemas.Person.loginStatePayload

enum UiRole: String, CaseIterable {
    case coach, head_coach, club_admin
    var label: String { switch self { case .coach: "Leitung"; case .head_coach: "Hauptleitung"; case .club_admin: "Admin" } }
    var roles: [Components.Schemas.Role] {
        switch self { case .coach: [.coach]; case .head_coach: [.coach, .head_coach]; case .club_admin: [.coach, .head_coach, .club_admin] }
    }
}

/// The highest role wins; anything without head_coach/admin is a plain Leiter.
func uiRole(_ roles: [Components.Schemas.Role]) -> UiRole { roles.contains(.club_admin) ? .club_admin : roles.contains(.head_coach) ? .head_coach : .coach }

/// The roles to save for a UiRole: PATCH replaces them all, so the flags next to it (Turner:in, J+S-Coach) are kept or set explicitly.
func rolesFor(_ r: UiRole, gymnast: Bool, js: Bool) -> [Components.Schemas.Role] { r.roles + (gymnast ? [.gymnast] : []) + (js ? [.js_coach] : []) }

let FUNCTION_LABEL: [Components.Schemas.CoachFunction: String] = [.leiter: "Leitung", .hilfsleiter: "Hilfsleitung"]

let LOGIN_LABEL: [LoginState: String] = [.active: "Aktiv", .invited: "Eingeladen", .none: "Kein Login", .locked: "Gesperrt"]

func loginState(_ p: Person) -> LoginState { p.loginState ?? (p.hasLogin ? .active : .none) }

/// Status line of the invite block; only the parts that are known. `sent` exists only right after a send in this view.
func inviteLine(_ sent: (String, String)?, _ expiry: String?, _ fmt: (String) -> String) -> String {
    [sent.map { "Gesendet an \($0.0) am \(fmt($0.1))" }, expiry.map { "Link gültig bis \(fmt($0))" }].compactMap { $0 }.joined(separator: " · ")
}
