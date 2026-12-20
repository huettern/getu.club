import Foundation

/// What a feature needs (same table as the server and apps/web/src/features.ts): `attendance` needs `trainingsplan`, `lists` needs `elements`.
private let NEEDS: [String: String] = [V.attendance: V.trainingsplan, V.lists: V.elements]

/// Is `f` usable for the club: switched on and its prerequisite too (the server keeps both in step; the client does not trust a half state).
func isOn(_ features: [String], _ f: String) -> Bool {
    features.contains(f) && NEEDS[f].map(features.contains) != false
}
