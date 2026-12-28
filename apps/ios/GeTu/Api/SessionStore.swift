import Foundation
import Security

/// The session cookie at rest (threat model T9): in the Keychain, readable after the first unlock and never restored onto another phone.
/// At run time it lives in the session's own cookie storage, which is memory only.
enum SessionStore {
    private struct Saved: Codable { var name, value, domain, path: String; var expires: Date?; var secure: Bool }
    private static var item: [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "getu.session", kSecAttrAccount: "cookies"] }
    static let marker = "getu.keychainSession"

    /// Fills `jar` at start. Cookies that earlier builds left in the shared storage move over and leave it once the Keychain has them.
    static func load(into jar: HTTPCookieStorage, from old: HTTPCookieStorage = .shared) {
        // The Keychain outlives a deleted app, so a fresh install drops what an earlier one left.
        if !UserDefaults.standard.bool(forKey: marker) { clear(); UserDefaults.standard.set(true, forKey: marker) }
        for c in read().flatMap({ try? JSONDecoder().decode([Saved].self, from: $0) }) ?? [] {
            var p: [HTTPCookiePropertyKey: Any] = [.name: c.name, .value: c.value, .domain: c.domain, .path: c.path]
            if let e = c.expires { p[.expires] = e }
            if c.secure { p[.secure] = "TRUE" }
            if let cookie = HTTPCookie(properties: p) { jar.setCookie(cookie) }
        }
        let legacy = old.cookies ?? []
        if legacy.isEmpty { return }
        for c in legacy where !(jar.cookies ?? []).contains(where: { $0.name == c.name && $0.domain == c.domain && $0.path == c.path }) { jar.setCookie(c) }
        if save(jar) { legacy.forEach(old.deleteCookie) }
    }

    /// Writes what `jar` holds, if it changed. An empty jar writes nothing, so a start that could not read the Keychain never deletes the login; `clear` does that.
    @discardableResult static func save(_ jar: HTTPCookieStorage) -> Bool {
        let list = (jar.cookies ?? []).map { Saved(name: $0.name, value: $0.value, domain: $0.domain, path: $0.path, expires: $0.expiresDate, secure: $0.isSecure) }
            .sorted { ($0.domain, $0.path, $0.name) < ($1.domain, $1.path, $1.name) }
        if list.isEmpty { return true }
        let e = JSONEncoder(); e.outputFormatting = .sortedKeys
        guard let data = try? e.encode(list) else { return false }
        if data == read() { return true }
        var status = SecItemUpdate(item as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
        }
        return status == errSecSuccess
    }

    static func clear() { SecItemDelete(item as CFDictionary) }

    private static func read() -> Data? {
        var out: CFTypeRef?
        return SecItemCopyMatching(item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
}
