import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/PayTest.kt (the web's pay.test.ts).
final class PayTests: XCTestCase {
    private func e(_ date: String, _ kind: Components.Schemas.AttendanceKind = .Training, time: String? = "18:00", dur: Int? = 120) -> Einsatz {
        Einsatz(date: date, kind: kind, time: time, durationMin: dur, groups: [.init(id: UUID().uuidString, name: "Tu 1")], function: .leiter, drove: false)
    }

    func testSeasonContainingADate() {
        XCTAssertEqual(SeasonSpan(year: 2026, from: "2026-08-01", to: "2027-07-31", label: "2026/27"), seasonOf(DEFAULT_SEASON, "2026-11-27"))
        XCTAssertEqual(2026, seasonOf(DEFAULT_SEASON, "2027-07-31").year)
        XCTAssertEqual(2027, seasonOf(DEFAULT_SEASON, "2027-08-01").year)
        XCTAssertEqual(SeasonSpan(year: 2025, from: "2025-08-01", to: "2026-07-31", label: "2025/26"), seasonOf(DEFAULT_SEASON, "2026-01-02"))
        let a = seasonOf(Season(startMonth: 9, startDay: 15), "2026-09-14")
        XCTAssertEqual("2025-09-15", a.from); XCTAssertEqual("2026-09-14", a.to)
        let b = seasonOf(Season(startMonth: 1, startDay: 1), "2026-11-27")
        XCTAssertEqual("2026-01-01", b.from); XCTAssertEqual("2026-12-31", b.to); XCTAssertEqual("2026", b.label)
        XCTAssertEqual("2099/00", seasonStarting(DEFAULT_SEASON, 2099).label)
    }

    func testPeriod() {
        let now = "2026-11-27"
        let p = initialPeriod(DEFAULT_SEASON, now)
        XCTAssertEqual(Resolved(from: "2026-08-01", to: "2027-07-31", label: "Saison 2026/27", range: "1. Aug. 2026 – 31. Juli 2027"), resolve(p, DEFAULT_SEASON))
        let y = withKind(p, .year, DEFAULT_SEASON, now)
        let ry = resolve(y, DEFAULT_SEASON)
        XCTAssertEqual("2026-01-01", ry.from); XCTAssertEqual("2026-12-31", ry.to); XCTAssertEqual("Jahr 2026", ry.label)
        var y25 = y; y25.year = 2025
        XCTAssertEqual("2025-01-01", resolve(y25, DEFAULT_SEASON).from)
        let c = withKind(p, .custom, DEFAULT_SEASON, now)
        let rc = resolve(c, DEFAULT_SEASON)
        XCTAssertEqual("2026-08-01", rc.from); XCTAssertEqual(now, rc.to); XCTAssertEqual("1. Aug. 2026 – 27. Nov. 2026", rc.label)
        XCTAssertEqual(2026, withKind(c, .season, DEFAULT_SEASON, "2027-02-01").year)
        XCTAssertEqual(["2026", "2025", "2024", "2023", "2022"], seasonOptions(DEFAULT_SEASON, now).map(\.0))
        XCTAssertEqual(["2026/27", "2025/26", "2024/25", "2023/24", "2022/23"], seasonOptions(DEFAULT_SEASON, now).map(\.1))
        XCTAssertEqual("2026", yearOptions(now)[0].0); XCTAssertEqual("2026", yearOptions(now)[0].1)
        XCTAssertTrue(validRange("2026-01-01", "2026-01-01"))
        XCTAssertFalse(validRange("2026-01-02", "2026-01-01"))
        XCTAssertFalse(validRange("2025-01-01", "2026-02-05")) // 400 days or more
        XCTAssertTrue(validRange("2025-01-01", "2026-02-03"))
        XCTAssertEqual("Endet am Tag davor: 31. Juli. Aktuelle Saison 2026/27 · 1. Aug. 2026 – 31. Juli 2027.", seasonLine(DEFAULT_SEASON, now))
    }

    func testMoneyAndFormula() {
        XCTAssertEqual("3'000.00", chf(3000))
        XCTAssertEqual("605.00", chf(605))
        XCTAssertEqual("1'234'567.50", chf(1234567.5))
        XCTAssertEqual("0.00", chf(0))
        XCTAssertEqual("18 × 30.00 + 3 × 15.00 + 1 Fahrt × 20.00 = CHF 605.00", formula(18, 3, 1, 30, 15, 20, 605))
        XCTAssertEqual("22 × 15.00 + 2 Fahrten × 20.00 = CHF 370.00", formula(0, 22, 2, 30, 15, 20, 370))
        XCTAssertEqual("Keine Einsätze = CHF 0.00", formula(0, 0, 0, 30, 15, 20, 0))
        XCTAssertEqual(30.0, parseRate("30"))
        XCTAssertEqual(15.5, parseRate(" 15,5 "))
        XCTAssertNil(parseRate("1.005"))
        XCTAssertNil(parseRate("-1"))
        XCTAssertNil(parseRate(""))
        XCTAssertNil(parseRate("100000.01"))
    }

    func testOneLinePerEinsatz() {
        XCTAssertEqual("18:00–20:00", einsatzWhen(e("2026-11-20")))
        XCTAssertEqual("23:30–01:00", einsatzWhen(e("2026-11-20", time: "23:30", dur: 90)))
        XCTAssertEqual("ohne Zeit", einsatzWhen(e("2026-11-20", time: nil, dur: nil)))
        XCTAssertEqual("180 Min.", einsatzWhen(e("2026-11-21", .Wettkampf, time: nil, dur: 180)))
        XCTAssertEqual("ohne Dauer", einsatzWhen(e("2026-10-04", .Wettkampf, time: nil, dur: nil)))
        XCTAssertEqual("ganzer Tag", einsatzWhen(e("2026-10-04", .Lagertag, time: nil, dur: nil)))
        XCTAssertEqual("Sa, 21. Nov. 2026", einsatzDay("2026-11-21"))
        let g = byMonth([e("2026-10-16"), e("2026-11-13"), e("2026-11-18", time: "17:15"), e("2026-11-18"), e("2026-10-04")])
        XCTAssertEqual(["November 2026", "Oktober 2026"], g.map(\.0))
        XCTAssertEqual(["2026-11-18 18:00", "2026-11-18 17:15", "2026-11-13 18:00"], g[0].1.map { "\($0.date) \($0.time!)" })
        XCTAssertEqual(["2026-10-16 18:00", "2026-10-04 18:00"], g[1].1.map { "\($0.date) \($0.time!)" })
    }
}
