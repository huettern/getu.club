import Foundation

// The password rule of ADR 0016 decision 2, which runs here because no server sees the password: port of apps/web/src/password.ts, same test cases.

/// The default of the platform setting `passwordMinLength`, for as long as the server's value (`/public/login-page`) is not there.
let PASSWORD_MIN = 10
let PASSWORD_MAX = 128

func passwordRule(_ min: Int) -> String { "Mindestens \(min) Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name." }

/// '' when the length of the password as typed (in code points) is fine.
func lengthProblem(_ pw: String, _ min: Int) -> String {
    let n = pw.unicodeScalars.count
    return n < min ? "Das Passwort braucht mindestens \(min) Zeichen." : n > PASSWORD_MAX ? "Das Passwort darf höchstens \(PASSWORD_MAX) Zeichen haben." : ""
}

enum PasswordProblem { case tooShort, common, personal }

func weakText(_ p: PasswordProblem) -> String {
    switch p {
    case .tooShort: "Das Passwort ist zu kurz."
    case .common: "Dieses Passwort ist zu häufig. Wähle ein anderes."
    case .personal: "Das Passwort enthält zu viel von deiner E-Mail-Adresse oder deinem Namen."
    }
}

/// The API's list (apps/api/src/data/common-passwords.txt, bundled by apps/ios/project.yml).
private let COMMON: Set<String> = {
    let text = Bundle.main.url(forResource: "common-passwords", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
    return Set(text.split(separator: "\n").filter { !$0.hasPrefix("#") }.map(String.init))
}()

/// Nil when the password is fine, else the first reason that applies; `words` are the texts it must not be made of (the e-mail's local part and the name).
func passwordProblem(_ pw: String, minLength: Int, words: [String]) -> PasswordProblem? {
    func norm(_ t: String) -> String { t.precomposedStringWithCompatibilityMapping.lowercased() }
    let n = norm(pw)
    if pw.precomposedStringWithCompatibilityMapping.unicodeScalars.count < minLength { return .tooShort }
    let cs = Array(n.unicodeScalars)
    let letter = { (c: Unicode.Scalar) in CharacterSet.letters.contains(c) && !CharacterSet.nonBaseCharacters.contains(c) }
    let trimmed = cs.drop { !letter($0) }.reversed().drop { !letter($0) }.reversed()
    if COMMON.contains(n) || COMMON.contains(String(String.UnicodeScalarView(trimmed))) || cs.allSatisfy({ $0 == cs.first }) { return .common }
    let tokens = Set((words + ["getu"]).flatMap { norm($0).unicodeScalars.split { !letter($0) } }.filter { $0.count >= 3 }.map { String(String.UnicodeScalarView($0)) })
    let rest = tokens.sorted { $0.unicodeScalars.count > $1.unicodeScalars.count }.reduce(n) { $0.replacingOccurrences(of: $1, with: "", options: .literal) }
    return rest.unicodeScalars.count < minLength ? .personal : nil
}
