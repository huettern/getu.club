import XCTest
@testable import GeTu

final class DateTranscoderTests: XCTestCase {
    private let t = ApiDateTranscoder()
    private let expected = Date(timeIntervalSince1970: 1_795_000_000.125)

    func testDecodesWithFraction() { XCTAssertEqual(try t.decode("2026-11-18T11:06:40.125Z").timeIntervalSince1970, expected.timeIntervalSince1970, accuracy: 0.001) }
    func testDecodesWithoutFraction() { XCTAssertEqual(try t.decode("2026-11-18T11:06:40Z").timeIntervalSince1970, 1_795_000_000, accuracy: 0.001) }
    func testRejectsNonsense() { XCTAssertThrowsError(try t.decode("gestern")) }
    func testEncodesMillisecondsLikeToISOString() { XCTAssertEqual(try t.encode(expected), "2026-11-18T11:06:40.125Z") }

    /// The server compares `updatedAt` as a millisecond string (apps/web/src/ElementLists.tsx), so a Date must encode back to the string it was decoded from.
    func testRoundTripsMillisecondsExactly() throws {
        for s in ["2026-12-11T10:15:30.123Z", "2026-12-11T10:15:30.001Z", "2026-12-11T10:15:30.999Z"] { XCTAssertEqual(s, try t.encode(try t.decode(s))) }
    }

    func testHandWrittenDecoderReadsBothForms() throws {
        struct D: Decodable { var a: Date; var b: Date }
        let d = try JSONDecoder.api.decode(D.self, from: Data(#"{"a":"2026-11-18T11:06:40Z","b":"2026-11-18T11:06:40.500Z"}"#.utf8))
        XCTAssertEqual(d.b.timeIntervalSince(d.a), 0.5, accuracy: 0.001)
    }
}
