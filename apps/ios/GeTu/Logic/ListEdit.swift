import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/ListEdit.kt (itself a port of apps/web/src/listEdit.ts).
let MAX_ITEMS = 60

/// `key` identifies a row while it is moved (the same element may appear twice).
/// `id` is the item's id as read ("" for a new one), which the `ad` of its sealed note names.
struct ListItem: Equatable { var element: CatElement; var note = ""; var key = 0; var id = "" }

/// Moves item `i` by `d` (-1 up, +1 down); out of range returns the same list.
func move<T>(_ a: [T], _ i: Int, _ d: Int) -> [T] {
    let j = i + d
    if i < 0 || i >= a.count || j < 0 || j >= a.count { return a }
    var b = a
    b.swapAt(i, j)
    return b
}

/// Indexes of items whose element already appeared earlier in the list.
func duplicates(_ items: [ListItem]) -> Set<Int> {
    var seen = Set<Int>()
    return Set(items.enumerated().filter { !seen.insert($0.element.element.id).inserted }.map(\.offset))
}

/// German message for the first problem the API would reject, or nil.
func validate(_ kind: String, _ name: String, _ apparatus: String?, _ itemCount: Int) -> String? {
    if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Gib einen Namen ein." }
    if kind == "routine" && apparatus == nil { return "Eine Übung braucht ein Gerät." }
    if itemCount > MAX_ITEMS { return "Höchstens \(MAX_ITEMS) Elemente." }
    return nil
}

private let zurich: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Europe/Zurich")!; return c }()

/// «heute 19:12», «gestern 08:05» or «3.11.2026 19:12».
func whenText(_ t: Date, now: Date = Date()) -> String {
    let z = zurich.dateComponents([.year, .month, .day, .hour, .minute], from: t)
    let hm = String(format: "%02d:%02d", z.hour!, z.minute!)
    let days = zurich.dateComponents([.day], from: zurich.startOfDay(for: t), to: zurich.startOfDay(for: now)).day!
    switch days {
    case 0: return "heute \(hm)"
    case 1: return "gestern \(hm)"
    default: return String(format: "%02d.%02d.%d %@", z.day!, z.month!, z.year!, hm)
    }
}

let CAT_LABEL = ["K1": "K1", "K2": "K2", "K3": "K3", "K4": "K4", "K5": "K5", "K6": "K6", "K7": "K7", "DH": "K D/H"]
