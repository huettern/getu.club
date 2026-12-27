import Foundation
import LocalAuthentication
import Security

/// The `device` unlock method (crypto spec §4.1): a random wrap key in the Keychain that only this device releases after Face ID, Touch ID or the passcode, and `amk` wrapped under it. Neither leaves the device.
/// shortcut: the Keychain's access control (backed by the Secure Enclave) guards a libsodium key, because the enclave holds only P-256 keys; move to an enclave-held key (ECIES) if that is wanted.
enum DeviceKey {
    /// One Keychain slot per server, so a login on one keeps the other's device unlock; the default server's name must never change.
    static func service(onProd: Bool) -> String { onProd ? "device-unlock.prod" : "device-unlock" }

    private static func item(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(onProd: Api.onProd), kSecAttrAccount as String: name]
    }

    /// `account_id (16) || wrapped`; nothing needs the user, so the unlock screen can ask whether to offer it.
    static var exists: Bool { SecItemCopyMatching(item("wrapped") as CFDictionary, nil) == errSecSuccess }

    static func save(amk: Bytes, accountId: Bytes) {
        clear()
        let key = Keys.random(32)
        guard let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, nil) else { return }
        let k = item("key").merging([kSecAttrAccessControl as String: acl, kSecValueData as String: Data(key)]) { $1 }
        let w = item("wrapped").merging([kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly, kSecValueData as String: Data(accountId + Keys.wrapAmk(amk, key: key, accountId: accountId, method: "device"))]) { $1 }
        // Without a passcode the key cannot be stored; the device method is then simply not offered.
        if SecItemAdd(k as CFDictionary, nil) == errSecSuccess, SecItemAdd(w as CFDictionary, nil) != errSecSuccess { clear() }
    }

    /// Asks the person to authenticate, then returns `amk` with the account id it belongs to; nil when cancelled, failed or not set up.
    static func load() -> (amk: Bytes, accountId: Bytes)? {
        let ctx = LAContext(); ctx.localizedReason = "GeTu.club entsperren"
        let wanted: [String: Any] = [kSecReturnData as String: true]
        let auth: [String: Any] = [kSecUseAuthenticationContext as String: ctx]
        var w: CFTypeRef?, k: CFTypeRef?
        guard SecItemCopyMatching(item("wrapped").merging(wanted) { $1 } as CFDictionary, &w) == errSecSuccess, let blob = (w as? Data).map(Bytes.init), blob.count > 16,
              SecItemCopyMatching(item("key").merging(wanted) { $1 }.merging(auth) { $1 } as CFDictionary, &k) == errSecSuccess, let key = (k as? Data).map(Bytes.init) else { return nil }
        let id = Bytes(blob.prefix(16))
        return Keys.unwrapAmk(Bytes(blob.dropFirst(16)), key: key, accountId: id, method: "device").map { ($0, id) }
    }

    static func clear() {
        SecItemDelete(item("key") as CFDictionary); SecItemDelete(item("wrapped") as CFDictionary)
    }
}
