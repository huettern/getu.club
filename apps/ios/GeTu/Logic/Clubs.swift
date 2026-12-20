import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Clubs.kt (apps/web/src/club.ts).
private let ROLE_LABEL: [(Components.Schemas.Role, String)] = [(V.coach, "Leitung"), (V.head_coach, "Hauptleitung"), (V.club_admin, "Vereinsadmin"), (V.js_coach, "J+S-Coach"), (V.participant, "Turner:in")]

func roleLabels(_ roles: [Components.Schemas.Role]) -> String { ROLE_LABEL.filter { roles.contains($0.0) }.map(\.1).joined(separator: ", ") }

/// Up to two capitals for the logo-less card tile: «TV Musterdorf» gives TM.
func clubInitials(_ name: String) -> String { name.split(whereSeparator: \.isWhitespace).prefix(2).map { String($0.prefix(1)).uppercased() }.joined() }
