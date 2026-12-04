import Foundation

// Port of apps/android/.../logic/Mail.kt (apps/web/src/mail.ts).

/// A feedback page path is a link only when it is a plain relative app path (no scheme, no `//host`).
func safePath(_ p: String?) -> Bool {
    guard let p, p.hasPrefix("/"), !p.hasPrefix("//") else { return false }
    return !p.unicodeScalars.contains { $0 == ":" || $0 == "\\" || $0.value <= 0x1f || $0.value == 0x7f }
}

func shorten(_ t: String, _ max: Int = 80) -> String {
    if t.count <= max { return t }
    var s = String(t.prefix(max - 1))
    while let l = s.last, l.isWhitespace { s.removeLast() }
    return s + "…"
}

func newCount(_ items: [Components.Schemas.Feedback]) -> Int { items.filter { $0.status == .new }.count }

let MAIL_CHIP: [Components.Schemas.MailStatus.statePayload: String] = [.ready: "Bereit", .off: "Aus", .error: "Fehler"]

func mailRows(_ m: Components.Schemas.MailStatus, _ fmt: (Date) -> String) -> [(String, String)] {
    [
        ("Anbieter", m.host.map { "SMTP · \($0)" } ?? "–"),
        ("Absender", m.from ?? "–"),
        ("Heute versendet", "\(m.sentToday) von \(m.dailyLimit)"),
        ("Letzter Fehler", m.lastError.map { "\(fmt($0.at)) · \($0.text)" } ?? "–"),
    ]
}
