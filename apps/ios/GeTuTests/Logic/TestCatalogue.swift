import Foundation
@testable import GeTu

/// The real catalogue is STV content kept in seed/ (gitignored, not bundled in the app); nil where the file is missing.
func testCatalogue(file: String = #filePath) -> [CatElement]? {
    let url = URL(fileURLWithPath: file).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("seed/stv-elements/elements.json")
    guard let data = try? Data(contentsOf: url), let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let els = root["elements"] as? [[String: Any]] else { return nil }
    return els.map { o in
        CatElement(id: o["id"] as! Int, title: o["title"] as! String, apparatus: (o["apparatus"] as? String).flatMap { .init(rawValue: $0) }, difficulty: o["difficulty"] as? String,
                   levels: o["levels"] as! [String], groups: o["groups"] as! [String], criteria: o["criteria"] as! [String], pictogram: o["pictogram"] as? String, withdrawn: false)
    }
}
