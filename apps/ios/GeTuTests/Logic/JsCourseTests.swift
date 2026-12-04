import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/JsCourseTest.kt (the web's jsCourse.test.ts).
final class JsCourseTests: XCTestCase {
    func testFindsTheSeasonAroundADay() {
        XCTAssertEqual(SeasonRange(start: "2026-08-01", end: "2027-07-31", label: "2026/27"), seasonRange(8, 1, "2026-11-27"))
        XCTAssertEqual(SeasonRange(start: "2025-08-01", end: "2026-07-31", label: "2025/26"), seasonRange(8, 1, "2026-07-31"))
        XCTAssertEqual("2026-08-01", seasonRange(8, 1, "2026-08-01").start)
        XCTAssertEqual(SeasonRange(start: "2026-01-01", end: "2026-12-31", label: "2026"), seasonRange(1, 1, "2026-11-27"))
        XCTAssertEqual(SeasonRange(start: "2025-09-15", end: "2026-09-14", label: "2025/26"), seasonRange(9, 15, "2026-03-01"))
    }

    func testWordsTheSeasonLineAndTheDefaults() {
        XCTAssertEqual("Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.", seasonText(8, 1, "2026-11-27"))
        let d = newCourseDefaults(8, 1, "2026-11-27")
        XCTAssertEqual("2026-08-01", d.0)
        XCTAssertEqual("2027-07-31", d.1)
    }

    func testWordsTheCountsAndTheTiles() {
        XCTAssertEqual("34 Tage · 6 Gruppen · 36 Turner:innen · 5 Leitungen", countsLine(34, 6, 36, 5))
        XCTAssertEqual("1 Tag · 1 Gruppe · 1 Turner:in · 1 Leitung", countsLine(1, 1, 1, 1))
        XCTAssertEqual([28, 3, 2, 1], kindTiles(28, 3, 2, 1).map(\.0))
        XCTAssertEqual(["Trainings", "Wettkämpfe", "Trainingstage", "Lagertag"], kindTiles(28, 3, 2, 1).map(\.1))
        XCTAssertEqual([2], kindTiles(0, 0, 0, 2).map(\.0))
        XCTAssertEqual(["Lagertage"], kindTiles(0, 0, 0, 2).map(\.1))
    }

    func testListsDatesWithTheYearOnce() {
        XCTAssertEqual("Mi, 18. Nov. 2026", dateList(["2026-11-18"]))
        XCTAssertEqual("Di, 3. Nov. und Fr, 6. Nov. 2026", dateList(["2026-11-03", "2026-11-06"]))
        XCTAssertEqual("Di, 3. Nov., Fr, 6. Nov. und Di, 10. Nov. 2026", dateList(["2026-11-03", "2026-11-06", "2026-11-10"]))
        XCTAssertEqual("Di, 29. Dez. 2026 und Di, 5. Jan. 2027", dateList(["2026-12-29", "2027-01-05"]))
    }

    func testWordsTheWarningsAndWhereTheyLink() {
        XCTAssertEqual("Patrick, Larissa: keine J+S-Nummer, werden weggelassen.", jsWarningText("no_number", [], nil, ["Patrick", "Larissa"]))
        XCTAssertNil(warningDate("no_number", []))
        XCTAssertEqual("Mi, 18. Nov. 2026 · Ti 4: keine Leitung erfasst.", jsWarningText("no_leader", ["2026-11-18"], "Ti 4", []))
        XCTAssertEqual("2026-11-18", warningDate("no_leader", ["2026-11-18"]))
        XCTAssertEqual("Di, 3. Nov. und Fr, 6. Nov. 2026 · Tu 2: Training laut Plan, keine Anwesenheit erfasst.", jsWarningText("not_recorded", ["2026-11-03", "2026-11-06"], "Tu 2", []))
    }

    func testWordsTheStatusAndThePeopleLine() {
        XCTAssertEqual("5 fehlen", courseStatus(5))
        XCTAssertEqual("Vollständig", courseStatus(0))
        XCTAssertEqual("41 Personen · 5 Nummern fehlen", peopleHead(41, 5))
        XCTAssertEqual("1 Person · 1 Nummer fehlt", peopleHead(1, 1))
        XCTAssertEqual("15 Personen · alle Nummern vorhanden", peopleHead(15, 0))
    }

    func testChecksANumberBeforeSaving() {
        XCTAssertEqual("", numberError(""))
        XCTAssertEqual("", numberError(" 1234567 "))
        XCTAssertEqual("4 bis 10 Ziffern.", numberError("12345678901"))
        XCTAssertEqual("4 bis 10 Ziffern.", numberError("123"))
        XCTAssertEqual("4 bis 10 Ziffern.", numberError("12a45"))
    }

    func testBoundsAnExport() {
        let b = exportBounds("2026-08-01", "2027-07-31", "2026-11-27")
        XCTAssertEqual(["2026-08-01", "2026-11-27"], [b.0, b.1])
        let c = exportBounds("2026-08-01", "2027-07-31", "2028-01-01")
        XCTAssertEqual(["2026-08-01", "2027-07-31"], [c.0, c.1])
        let (f, t) = ("2026-08-01", "2027-07-31")
        XCTAssertEqual("", exportRangeError(f, t, "2026-08-01", "2026-11-27", "2026-11-27"))
        XCTAssertEqual("Das Enddatum liegt in der Zukunft.", exportRangeError(f, t, "2026-08-01", "2026-11-28", "2026-11-27"))
        XCTAssertEqual("Der Zeitraum liegt ausserhalb des Kurses.", exportRangeError(f, t, "2026-07-01", "2026-09-01", "2026-11-27"))
        XCTAssertEqual("Das Startdatum liegt nach dem Enddatum.", exportRangeError(f, t, "2026-09-02", "2026-09-01", "2026-11-27"))
        XCTAssertEqual("Wähle Start- und Enddatum.", exportRangeError(f, t, "", "2026-09-01", "2026-11-27"))
    }

    func testKeepsJustFilledRowsInTheGapsView() {
        let all: [(String, String?)] = [("a", nil), ("b", "1111"), ("c", "2222")]
        func ids(_ only: Bool, _ keep: Set<String>) -> [String] { shownPeople(all, only, keep, { $0.0 }, { $0.1 }).map(\.0) }
        XCTAssertEqual(["a"], ids(true, []))
        XCTAssertEqual(["a", "c"], ids(true, ["c"]))
        XCTAssertEqual(3, ids(false, []).count)
    }
}
