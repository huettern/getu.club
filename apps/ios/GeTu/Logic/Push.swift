import Foundation

/// Where a tapped notification leads (`DeepLink.from` in apps/android/app/src/main/java/ch/getu/app/Push.kt).
enum PushTarget: Equatable { case attendance(date: String), openSlots }

/// The payload the API sends: `kind` with `attendance_gap` (plus a `date`) or `open_slots`; anything else is ignored.
func pushTarget(_ userInfo: [AnyHashable: Any]) -> PushTarget? {
    switch userInfo["kind"] as? String {
    case "open_slots": return .openSlots
    case "attendance_gap":
        guard let d = userInfo["date"] as? String, d.wholeMatch(of: /\d{4}-\d{2}-\d{2}/) != nil else { return nil }
        return .attendance(date: d)
    default: return nil
    }
}

/// APNs hands out the device token as bytes; the API wants lower-case hex.
func pushTokenHex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }
