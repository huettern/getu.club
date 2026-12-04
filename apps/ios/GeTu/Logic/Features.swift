import Foundation

private typealias Feature = Components.Schemas.Feature

/// What a feature needs (same table as the server and the web's features.ts): `attendance` needs `trainingsplan`, `lists` needs `elements`.
private let NEEDS: [Feature: Feature] = [.attendance: .trainingsplan, .lists: .elements]

/// Is `f` usable for the club: switched on and its prerequisite too (the server keeps both in step; the client does not trust a half state).
func isOn(_ features: [Components.Schemas.Feature], _ f: Components.Schemas.Feature) -> Bool {
    features.contains(f) && NEEDS[f].map(features.contains) != false
}
