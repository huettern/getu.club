import OpenAPIRuntime
import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/ImportRulesTest.kt (the web's importRules.test.ts); `from`/`to` are the JSON values the generated client decodes.
final class ImportRulesTests: XCTestCase {
    private func v(_ x: (any Sendable)?) -> OpenAPIValueContainer { try! OpenAPIValueContainer(unvalidatedValue: x) }
    private func change(_ f: Change.fieldPayload, _ from: (any Sendable)?, _ to: (any Sendable)?) -> Change { Change(field: f, from: v(from), to: v(to)) }

    func testAbbreviationValidationAcceptsGoodRowsAndRejectsTheContractCases() {
        let rows = [("rw", "rückwärts"), ("sw", "seitwärts"), ("sw4", "x"), ("123", "x"), ("Rw", "x"), ("", "x"), ("kb", ""), ("rw", "dup"), ("abcdefghijk", "x")].map { Abbreviation(abbr: $0.0, expansion: $0.1) }
        XCTAssertEqual([false, false, true, true, true, true, true, true, true], abbrErrors(rows).map { $0 != "" })
    }

    func testWithdrawalThresholdIsMax10Percent10StrictlyGreater() {
        XCTAssertFalse(massWithdrawal(10, 100))
        XCTAssertTrue(massWithdrawal(11, 100))
        XCTAssertFalse(massWithdrawal(88, 888))
        XCTAssertTrue(massWithdrawal(89, 888))
    }

    func testFormatsChanges() {
        XCTAssertEqual("Stufen: K3-W → K2-W, K3-W", changeText(change(.levels, ["K3-W"], ["K2-W", "K3-W"])))
        XCTAssertEqual("Kriterien: 1 → 2 Zeilen", changeText(change(.criteria, ["a"], ["a", "b"])))
        XCTAssertEqual("Gerät: – → Ba", changeText(change(.apparatus, nil, "Ba")))
        XCTAssertEqual("Gerät: – → Ba", changeText(change(.apparatus, NSNull(), "Ba")))
        XCTAssertEqual("Piktogramm: neu", changeText(change(.pictogram, nil, "abc")))
    }

    func testFindsTheFirstProblem() {
        XCTAssertTrue(firstProblem("{").contains("JSON"))
        XCTAssertTrue(firstProblem("{\"schemaVersion\":2}").contains("schemaVersion"))
        XCTAssertTrue(firstProblem("{\"schemaVersion\":3,\"elements\":[]}").contains("elements"))
        XCTAssertEqual("", firstProblem("{\"schemaVersion\":3,\"elements\":[{}]}"))
    }
}
