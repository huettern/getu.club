import XCTest
@testable import GeTu

/// Every case of packets/getu/golden/contest.json (shared with web and Android), plus the grade input.
final class ContestsTests: XCTestCase {
    private struct Season: Decodable { var from: String; var to: String }
    private struct Case<In: Decodable, Out: Decodable>: Decodable { var name: String; var input: In; var output: Out }
    private struct ContestIn: Decodable { var contest: CContest }
    private struct SeasonIn: Decodable { var season: Season; var contests: [CContest] }
    private struct GymnastIn: Decodable { var season: Season; var personId: String; var contests: [CContest] }
    private struct File: Decodable {
        var contest: [Case<ContestIn, ContestRanking>]
        var season: [Case<SeasonIn, SeasonRanking>]
        var gymnast: [Case<GymnastIn, GymnastBests>]
    }

    private func golden() throws -> File {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "contest", withExtension: "json"))
        return try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
    }

    func testPresetComesFromTheManifest() {
        XCTAssertEqual(["K1", "K2", "K3", "K4", "K5", "K6", "K7", "KD", "KH"], CONTEST_PRESET.categories)
        XCTAssertEqual(["RE", "BO", "SR", "SP", "BA"], CONTEST_PRESET.disciplines)
    }

    func testContestCases() throws {
        let f = try golden()
        XCTAssertFalse(f.contest.isEmpty)
        for c in f.contest { XCTAssertEqual(c.output, rankContest(c.input.contest), c.name) }
    }

    func testSeasonCases() throws {
        let f = try golden()
        XCTAssertFalse(f.season.isEmpty)
        for c in f.season { XCTAssertEqual(c.output, rankSeason(c.input.contests, from: c.input.season.from, to: c.input.season.to), c.name) }
    }

    func testGymnastCases() throws {
        let f = try golden()
        XCTAssertFalse(f.gymnast.isEmpty)
        for c in f.gymnast { XCTAssertEqual(c.output, gymnastBests(c.input.contests, personId: c.input.personId, from: c.input.season.from, to: c.input.season.to), c.name) }
    }

    func testGradeInput() {
        for (text, v) in [("935", 935), ("9.35", 935), ("9,35", 935), (" 9,35 ", 935), ("9", 900), ("9.5", 950), ("10", 1000), ("1000", 1000), ("0.05", 5), ("10.00", 1000), ("0", 0)] {
            XCTAssertEqual(v, parseGrade(text), text)
        }
        for text in ["", " ", "1001", "10.01", "11", "50", ".5", "abc", "9.355", "-1", "12345", "9..3", "9.3.5", "9 35", "."] { XCTAssertNil(parseGrade(text), text) }
        XCTAssertEqual("9.35", formatGrade(935)); XCTAssertEqual("0.05", formatGrade(5)); XCTAssertEqual("10.00", formatGrade(1000))
    }

    func testSeasons() {
        XCTAssertEqual("Saison 2026/27", seasonLabel("2026-08-01")); XCTAssertEqual("Saison 2027", seasonLabel("2027-01-01"))
        XCTAssertTrue(seasonRange(startMonth: 8, startDay: 1, day: "2027-03-20") == ("2026-08-01", "2027-07-31"))
        XCTAssertTrue(seasonRange(startMonth: 8, startDay: 1, day: "2026-08-01") == ("2026-08-01", "2027-07-31"))
        XCTAssertTrue(seasonRange(startMonth: 8, startDay: 1, day: "2027-03-20", back: 1) == ("2025-08-01", "2026-07-31"))
        XCTAssertTrue(seasonRange(startMonth: 1, startDay: 1, day: "2027-03-20") == ("2027-01-01", "2027-12-31"))
    }

    /// A season that starts on 29 February starts on the 28th in a year without one.
    func testSeasonStartingOnTheLeapDay() {
        XCTAssertTrue(seasonRange(startMonth: 2, startDay: 29, day: "2027-03-20") == ("2027-02-28", "2028-02-28"))
        XCTAssertTrue(seasonRange(startMonth: 2, startDay: 29, day: "2028-03-20") == ("2028-02-29", "2029-02-27"))
        XCTAssertTrue(seasonRange(startMonth: 2, startDay: 29, day: "2028-02-28") == ("2027-02-28", "2028-02-28"))
        XCTAssertTrue(seasonRange(startMonth: 2, startDay: 29, day: "2027-03-20", back: 1) == ("2026-02-28", "2027-02-27"))
        XCTAssertTrue(seasonRange(startMonth: 4, startDay: 31, day: "2027-05-01") == ("2027-04-30", "2028-04-29"))
    }

    func testAge() {
        XCTAssertEqual("vor 0 Sekunden", ageText(0)); XCTAssertEqual("vor 1 Sekunde", ageText(1)); XCTAssertEqual("vor 8 Sekunden", ageText(8))
        XCTAssertEqual("vor 1 Minute", ageText(60)); XCTAssertEqual("vor 2 Minuten", ageText(150))
    }
}
