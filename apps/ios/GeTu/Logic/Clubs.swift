import Foundation

// Port of apps/android/.../logic/Clubs.kt (apps/web/src/club.ts).
private let ROLE_LABEL: [(Components.Schemas.Role, String)] = [(.coach, "Leitung"), (.head_coach, "Hauptleitung"), (.club_admin, "Vereinsadmin"), (.js_coach, "J+S-Coach"), (.gymnast, "Turner:in")]

func roleLabels(_ roles: [Components.Schemas.Role]) -> String { ROLE_LABEL.filter { roles.contains($0.0) }.map(\.1).joined(separator: ", ") }

/// Up to two capitals for the logo-less card tile: «TV Musterdorf» gives TM.
func clubInitials(_ name: String) -> String { name.split(whereSeparator: \.isWhitespace).prefix(2).map { String($0.prefix(1)).uppercased() }.joined() }

let MAX_LOGO = 1024 * 1024
let LOGO_TYPES = ["image/png", "image/svg+xml"]

/// Empty string = fine, else the German reason.
func logoProblem(_ type: String?, _ size: Int) -> String {
    guard let type, LOGO_TYPES.contains(type) else { return "Das Logo muss eine PNG- oder SVG-Datei sein." }
    return size > MAX_LOGO ? "Das Logo ist grösser als 1 MB." : ""
}
