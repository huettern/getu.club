import Foundation

/// A resource type of the GeTu packet (the apparatus a group trains on).
struct ResourceType: Equatable { let code: String; let name: String }

private struct Manifest: Decodable {
    struct Code: Decodable { let code: String }
    struct Terms: Decodable { let de: [String: String] }
    let resourceTypes: [Code]
    let terms: Terms
}

/// Codes (upper case, as the API sends them) and German names in manifest order, read from the bundled `packets/getu/manifest.json`; empty when the file is missing.
let RESOURCE_TYPES: [ResourceType] = {
    guard let url = Bundle.main.url(forResource: "manifest", withExtension: "json"), let data = try? Data(contentsOf: url), let m = try? JSONDecoder().decode(Manifest.self, from: data) else { return [] }
    return m.resourceTypes.map { ResourceType(code: $0.code, name: m.terms.de["resource.\($0.code)"] ?? $0.code) }
}()

func resourceName(_ code: String) -> String? { RESOURCE_TYPES.first { $0.code == code }?.name }
