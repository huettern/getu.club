import XCTest
@testable import GeTu

// The cases of apps/android/.../logic/RulesTest.kt.
final class RulesTests: XCTestCase {
    private func time(_ weekday: Int, _ hall: String) -> Schemas.TrainingTime { .init(id: "x", trainingId: "x", weekday: weekday, startTime: "18:00", endTime: "20:00", hall: .init(id: "x", name: hall)) }
    private func t(_ times: [Schemas.TrainingTime], _ groups: Int = 3) -> Training {
        Training(id: "x", name: "T", color: .petrol, pos: 0, archived: false, times: times, groups: (0..<groups).map { _ in
            .init(value1: .init(id: "x", trainingId: "x", name: "", level: "", coachesNeeded: 1, rotation: [], perSession: 0, pos: 0, archived: false, gymnastCount: 0), value2: .init(regularCoaches: []))
        })
    }

    func testTrainingSummary() {
        XCTAssertEqual("Mo, Fr 18:00–20:00 · Turnhalle · 3 Gruppen", trainingSummary(t([time(5, "Turnhalle"), time(1, "Turnhalle")])))
        XCTAssertEqual("Keine Trainingszeiten · 1 Gruppe", trainingSummary(t([], 1)))
    }
}
