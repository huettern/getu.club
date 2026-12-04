import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/PreviewTableTest.kt (the web's previewTable.test.ts).
final class PreviewTableTests: XCTestCase {
    private func item(_ date: String, _ training: String, _ start: String, _ groups: String) -> String {
        #"{"action":"update","date":"\#(date)","training":"\#(training)","color":"petrol","startTime":"\#(start)","endTime":"20:00","hall":{"id":"00000000-0000-0000-0000-000000000001","name":"H"},"groups":[\#(groups)]}"#
    }
    private func grp(_ group: String, _ action: String, _ d: String, before: String? = nil) -> String {
        #"{"group":"\#(group)","action":"\#(action)","disciplines":[\#(d)],"coaches":[{"name":null}]\#(before.map { #","before":{"disciplines":[\#($0)],"coaches":[{"name":"Anna"}]}"# } ?? "")}"#
    }
    private var p: PlanPreview {
        let json = #"{"skipped":[{"date":"2026-11-17","training":null,"label":"Ferien"},{"date":"2026-11-18","training":"B","label":"Hallenfest"}],"clashes":[],"token":"t","summary":{"create":0,"update":0,"unchanged":0,"remove":0,"kept":0,"conflicts":0,"clashes":0},"items":[\#(item("2026-11-16", "B", "18:00", grp("B1", "create", #""Bo""#))),\#(item("2026-11-16", "A", "17:15", grp("A1", "update", #""SR""#, before: #""Bo""#)))]}"#
        return try! JSONDecoder().decode(PlanPreview.self, from: Data(json.utf8))
    }

    func testBuildPreviewColumnsByStartTimeOneRowPerDateSkippedDays() {
        let t = buildPreview(p, "2026-11-16", "2026-11-18")
        XCTAssertEqual(["A", "B"], t.columns.map(\.name))
        XCTAssertEqual(["2026-11-16", "2026-11-17", "2026-11-18"], t.rows.map(\.date))
        XCTAssertEqual(["2026-11-16", "2026-11-17", "2026-11-18"], buildPreview(p, "2026-11-15", "2026-11-19").rows.map(\.date)) // idle dates hidden
        XCTAssertEqual(PCell(action: .update, now: [.SR], before: [.Bo]), t.rows[0].cells["A|A1"])
        XCTAssertTrue(t.rows[1].closed); XCTAssertEqual(["Ferien"], t.rows[1].labels)
        XCTAssertFalse(t.rows[2].closed); XCTAssertEqual(["Hallenfest"], t.rows[2].labels) // limited to one training
    }

    func testSubCellsChangedDisciplineCarriesTheOldOneRemoveShowsOldOnly() {
        XCTAssertEqual([Sub(text: .SR, old: .Bo), Sub(text: .Sp, old: nil)], subCells(PCell(action: .update, now: [.SR, .Sp], before: [.Bo, .Sp])))
        XCTAssertEqual([Sub(text: nil, old: .Bo)], subCells(PCell(action: .remove, now: [], before: [.Bo])))
        XCTAssertEqual([Sub(text: .Bo)], subCells(PCell(action: .create, now: [.Bo], before: nil)))
    }
}
