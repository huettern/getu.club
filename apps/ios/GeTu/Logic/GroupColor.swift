import Foundation

/// Group colour rule (docs/adr/0017-group-colour.md): a key becomes its `group-<key>` tokens, a strict lower-case `#rrggbb` itself, anything else (also null) no colour.
func groupColor(_ v: String?) -> UInt32? {
    guard let v else { return nil }
    if ["violet", "olive", "stone", "wood"].contains(v) { return Tok.hex["group-\(v)"] }
    // Not a regex: its `$` also matches before a trailing newline.
    let hex = Array(v.utf8)
    guard hex.count == 7, hex[0] == UInt8(ascii: "#"), hex.dropFirst().allSatisfy({ ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }), let c = UInt32(v.dropFirst(), radix: 16) else { return nil }
    return c
}
