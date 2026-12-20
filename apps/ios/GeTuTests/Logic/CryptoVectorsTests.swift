import Clibsodium
import Sodium
import XCTest

/// Shared primitive vectors (crypto/vectors/v1, docs/adr/0018-libsodium-spike.md): every client must reproduce the same bytes.
final class CryptoVectorsTests: XCTestCase {
    private typealias Case = [String: Any]
    private let sodium = Sodium()

    private func cases(_ key: String) throws -> [Case] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "primitives", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? Case)
        let list = try XCTUnwrap(root[key] as? [Case])
        XCTAssertFalse(list.isEmpty, key)
        return list
    }

    private func hex(_ c: Case, _ k: String) -> [UInt8]? {
        guard let s = c[k] as? String else { return nil }
        var out = [UInt8](); var i = s.startIndex
        while i < s.endIndex { let j = s.index(i, offsetBy: 2); out.append(UInt8(s[i..<j], radix: 16)!); i = j }
        return out
    }

    private func h(_ c: Case, _ k: String) -> [UInt8] { hex(c, k)! }

    func testAeadXChaCha20Poly1305() throws {
        let aead = sodium.aead.xchacha20poly1305ietf
        for c in try cases("aead_xchacha20poly1305_ietf") {
            let key = h(c, "key"), nonce = h(c, "nonce"), ad = hex(c, "ad"), ct = h(c, "ciphertext")
            let opened = aead.decrypt(authenticatedCipherText: ct, secretKey: key, nonce: nonce, additionalData: ad)
            if c["fails"] as? Bool == true { XCTAssertNil(opened, c["name"] as! String); continue }
            let pt = h(c, "plaintext")
            XCTAssertEqual(opened, pt, c["name"] as! String)
            // swift-sodium draws its own nonce, so the fixed-nonce encryption calls libsodium's C function (Clibsodium) directly.
            var out = [UInt8](repeating: 0, count: pt.count + 16); var len: UInt64 = 0
            XCTAssertEqual(crypto_aead_xchacha20poly1305_ietf_encrypt(&out, &len, pt, UInt64(pt.count), ad, UInt64(ad?.count ?? 0), nil, nonce, key), 0)
            XCTAssertEqual(out, ct, c["name"] as! String)
        }
    }

    func testBoxSeal() throws {
        for c in try cases("box_seal") {
            let kp = try XCTUnwrap(sodium.box.keyPair(seed: h(c, "recipient_seed")))
            XCTAssertEqual(kp.publicKey, h(c, "recipient_public_key"))
            let pt = h(c, "plaintext")
            XCTAssertEqual(sodium.box.open(anonymousCipherText: h(c, "sealed"), recipientPublicKey: kp.publicKey, recipientSecretKey: kp.secretKey), pt)
            let own = try XCTUnwrap(sodium.box.seal(message: pt, recipientPublicKey: kp.publicKey))
            XCTAssertEqual(sodium.box.open(anonymousCipherText: own, recipientPublicKey: kp.publicKey, recipientSecretKey: kp.secretKey), pt)
            let other = try XCTUnwrap(sodium.box.keyPair(seed: h(c, "wrong_recipient_seed")))
            XCTAssertNil(sodium.box.open(anonymousCipherText: h(c, "sealed"), recipientPublicKey: other.publicKey, recipientSecretKey: other.secretKey))
        }
    }

    func testSignEd25519() throws {
        for c in try cases("sign_ed25519") {
            let kp = try XCTUnwrap(sodium.sign.keyPair(seed: h(c, "seed")))
            XCTAssertEqual(kp.publicKey, h(c, "public_key"))
            let msg = h(c, "message"), sig = h(c, "signature")
            XCTAssertEqual(sodium.sign.signature(message: msg, secretKey: kp.secretKey), sig)
            XCTAssertTrue(sodium.sign.verify(message: msg, publicKey: kp.publicKey, signature: sig))
            var bad = msg.isEmpty ? [0] : msg; bad[0] ^= 1
            XCTAssertFalse(sodium.sign.verify(message: bad, publicKey: kp.publicKey, signature: sig))
        }
    }

    func testPwhashArgon2id13() throws {
        for c in try cases("pwhash_argon2id13") {
            let pw = Array((c["password"] as! String).utf8)
            XCTAssertEqual(pw, h(c, "password_utf8"))
            let hash = sodium.pwHash.hash(outputLength: 32, passwd: pw, salt: h(c, "salt"), opsLimit: c["ops"] as! Int, memLimit: c["mem"] as! Int, alg: .Argon2ID13)
            XCTAssertEqual(hash, h(c, "hash"), c["name"] as! String)
        }
    }

    func testKdfBlake2b() throws {
        for c in try cases("kdf_blake2b") {
            let sub = sodium.keyDerivation.derive(secretKey: h(c, "key"), index: UInt64(c["subkey_id"] as! Int), length: 32, context: c["context"] as! String)
            XCTAssertEqual(sub, h(c, "subkey"), c["name"] as! String)
        }
    }

    func testGenerichashBlake2b() throws {
        for c in try cases("generichash_blake2b") {
            let hash = sodium.genericHash.hash(message: h(c, "input"), key: hex(c, "key"), outputLength: c["length"] as! Int)
            XCTAssertEqual(hash, h(c, "hash"), c["name"] as! String)
        }
    }

    func testPadIso7816() throws {
        for c in try cases("pad_iso7816") {
            let block = c["block"] as! Int, padded = h(c, "padded")
            if c["fails"] as? Bool == true {
                var p = padded
                XCTAssertNil(sodium.utils.unpad(bytes: &p, blockSize: block), c["name"] as! String)
                continue
            }
            let input = h(c, "input")
            var b = input
            XCTAssertNotNil(sodium.utils.pad(bytes: &b, blockSize: block))
            XCTAssertEqual(b, padded, c["name"] as! String)
            XCTAssertNotNil(sodium.utils.unpad(bytes: &b, blockSize: block))
            XCTAssertEqual(b, input)
        }
    }
}
