import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/NdsExportTest.kt (the web's ndsExport.test.ts).
final class NdsExportTests: XCTestCase {
    private func e(_ r: ImportEntry.resultPayload) -> ImportEntry { ImportEntry(name: "A B", jsNumber: "1234", result: r) }

    func testSummarisesAnImport() {
        XCTAssertEqual(
            "2 Nummern werden gesetzt · 1 schon eingetragen · 1 mit anderer Nummer (bleiben unverändert) · 1 Nummer schon bei anderen Personen (bleiben unverändert) · 1 nicht gefunden · 1 nicht eindeutig",
            importSummary([e(.set), e(.set), e(.same), e(.conflict), e(.taken), e(.unmatched), e(.ambiguous)])
        )
        XCTAssertEqual("1 Nummer wird gesetzt", importSummary([e(.set)]))
        XCTAssertEqual("Die Datei enthält keine Personen mit Nummer.", importSummary([]))
    }
}
