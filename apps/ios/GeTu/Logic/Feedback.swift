import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Feedback.kt (itself a port of apps/web/src/feedback.ts). Change all sides together; the test cases are the same.

typealias FeedbackBody = Operations.createFeedback.Input.Body.jsonPayload

let TEXT_MIN = 5
let TEXT_MAX = 5000
struct FeedbackDraft: Equatable {
    var kind: Components.Schemas.FeedbackKind = V.bug
    var text = ""
    var withPage = true
}

let KINDS: [(Components.Schemas.FeedbackKind, String)] = [(V.bug, "Fehler"), (V.idea, "Verbesserung"), (V.question, "Frage")]

/// Same rule as the feedback path in `api/openapi.yaml`: relative app path, no scheme, colon, backslash or control character.
func validPath(_ p: String) -> Bool {
    p.hasPrefix("/") && !p.hasPrefix("//") && p.utf16.count <= 500
        && !p.unicodeScalars.contains { $0 == ":" || $0 == "\\" || $0.value < 0x20 || $0.value == 0x7f }
}

/// The page as the person sees it right now; nil when its path would be rejected (then nothing is sent).
func capturePage(_ pathname: String, _ search: String, _ h1: String?) -> Components.Schemas.FeedbackPage? {
    let path = String((pathname + search).prefix(500))
    if !validPath(path) { return nil }
    let title = (h1 ?? "").components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
    return .init(path: path, title: String(title.prefix(200)))
}

/// Titles of the screens a feedback can come from, keyed by app path (as `TITLES` in apps/android/app/src/main/java/ch/getu/app/Layout.kt).
let PAGE_TITLES = [
    "/start": "Start", "/plan": "Trainingsplan", "/anwesend": "Anwesenheit", "/leitung": "Leiterplanung", "/mehr": "Mehr",
    "/elemente": "Elemente", "/uebungen": "Übungen und Listen", "/meine": "Meine Einsätze", "/benachrichtigungen": "Benachrichtigungen", "/optionen": "Optionen",
]

/// Error text for the text field, "" when fine.
func textError(_ text: String) -> String {
    let n = text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
    return n < TEXT_MIN ? "Schreibe mindestens \(TEXT_MIN) Zeichen." : n > TEXT_MAX ? "Höchstens \(TEXT_MAX) Zeichen." : ""
}

/// With a feedback public key (64 hex, "" = none) the text and the opted-in JPEG leave the phone only sealed to it (crypto spec §9); a broken key throws rather than send plaintext.
func buildBody(_ d: FeedbackDraft, _ page: Components.Schemas.FeedbackPage?, _ client: Components.Schemas.FeedbackClient, jpeg: Data? = nil, pk: String = "") throws -> FeedbackBody {
    var body = FeedbackBody(
        kind: d.kind, page: d.withPage ? page : nil,
        client: .init(version: String(client.version.prefix(100)), userAgent: String(client.userAgent.prefix(500)), viewportWidth: max(0, client.viewportWidth))
    )
    let text = d.text.trimmingCharacters(in: .whitespacesAndNewlines)
    if pk.isEmpty {
        body.text = text
        body.screenshot = jpeg.map { .init(_type: V.image_sol_jpeg, data: $0.base64EncodedString()) }
    } else {
        body.textSealed = try sealFeedback(Bytes(text.utf8), pk)
        body.screenshotSealed = try jpeg.map { .init(_type: V.image_sol_jpeg, data: try sealFeedback(Bytes($0), pk)) }
    }
    return body
}

struct BadFeedbackKey: Error {}

/// `0x01 || crypto_box_seal(plain, pk)`, base64url.
private func sealFeedback(_ plain: Bytes, _ pk: String) throws -> String {
    guard let k = Bytes(hex: pk), k.count == 32, let box = Keys.sodium.box.seal(message: plain, recipientPublicKey: k) else { throw BadFeedbackKey() }
    return ([Keys.suite] + box).b64u
}

func sendError(_ e: Error) -> String {
    if let e = e as? ApiError, e.status == 429 { return "Du hast gerade viel geschickt. Versuche es in \(max(1, Int((Double(e.retryAfter ?? 60) / 60).rounded(.up)))) Min. nochmals." }
    if let e = e as? ApiError, e.code == "validation" { return "Das Feedback ist nicht gültig. Prüfe den Text." }
    return "Das hat nicht geklappt. Dein Text bleibt erhalten, versuche es nochmals."
}

let THANKS = "Danke! Dein Feedback ist angekommen."
