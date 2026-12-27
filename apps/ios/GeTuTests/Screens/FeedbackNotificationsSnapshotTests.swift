import SwiftUI
import XCTest
@testable import GeTu

/// Feedback sheet and Benachrichtigungen with injected state; the views themselves, not presented.
@MainActor
final class FeedbackNotificationsSnapshotTests: XCTestCase {
    private func me() -> Schemas.Me {
        .init(id: u(99), accountId: u(900), name: "Lea Muster", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: [V.coach, V.club_admin], platformAdmin: false)
    }
    private func app() -> AppModel {
        let club = Schemas.Club(id: "c1", slug: "c1", name: "TV Musterdorf", hasLogo: false, features: ["trainingsplan", "attendance", "elements", "lists"], status: "active")
        return AppModel(ready: true, me: me(), club: club)
    }
    private let page = Schemas.FeedbackPage(path: "/mehr", title: "Mehr")

    /// A stand-in for the captured window: a petrol header band on the surface colour.
    private func shot() -> Shot {
        let img = UIGraphicsImageRenderer(size: CGSize(width: 90, height: 195)).image { c in
            UIColor(Tok.surface).setFill(); c.fill(CGRect(x: 0, y: 0, width: 90, height: 195))
            UIColor(Tok.petrol).setFill(); c.fill(CGRect(x: 0, y: 0, width: 90, height: 40))
        }
        return Shot(jpeg: Data(), preview: img)
    }

    private func sheet(_ d: FeedbackDraft, model: FeedbackModel = FeedbackModel()) -> some View {
        FeedbackSheet(me: me(), page: page, screen: nil, draft: .constant(d), model: model, onSent: {}, onClose: {})
    }

    func testFeedbackEmpty() { shoot(sheet(FeedbackDraft()), "feedback-empty") }

    func testFeedbackFilled() {
        shoot(sheet(FeedbackDraft(kind: V.idea, text: "Die Tabelle im Trainingsplan dürfte mehr Platz für die Gruppennamen haben."), model: FeedbackModel(shot: shot())), "feedback-filled")
    }

    func testFeedbackError() {
        shoot(sheet(FeedbackDraft(text: "x"), model: FeedbackModel(error: textError("x"))), "feedback-error")
    }

    func testFeedbackLargestDynamicType() { shoot(sheet(FeedbackDraft(text: "Der Knopf klemmt.")), "feedback", a11y: true) }

    private func prefs() -> Schemas.Preferences { .init(notifyOpenSlots: true, notifyOpenHour: 7, notifyAttendance: true, notifyHour: 20, notifyEvery: 2) }

    func testNotifications() {
        shoot(NavigationStack { NotificationsView(app: app(), manager: true, model: NotificationsModel(p: prefs())) }, "benachrichtigungen")
    }

    func testNotificationsDeniedLargestDynamicType() {
        shoot(NavigationStack { NotificationsView(app: app(), manager: true, model: NotificationsModel(p: prefs(), denied: true)) }, "benachrichtigungen", a11y: true)
    }

    private func acting() -> AppModel {
        let a = app()
        a.me = .init(id: u(98), accountId: u(900), name: "Annemarie Hugentobler-Zumstein", email: "lea@example.org", emailVerified: true, usernameLoginUntil: nil, roles: [V.coach], actingBy: .init(id: u(99), name: "Nora Keller"), platformAdmin: false)
        a.tab = .mehr
        return a
    }

    /// The bar as a person with a long name, above the tabs.
    func testActingBarAsPerson() { shoot(RootView(app: acting()), "acting-person") }

    func testActingBarLargestDynamicType() { shoot(ActingBar(app: acting()), "acting-bar", a11y: true) }

    func testNotificationsAsPerson() { shoot(NavigationStack { NotificationsView(app: acting(), manager: false) }, "benachrichtigungen-person") }

    func testActingEndedNotice() {
        let a = app()
        a.ended = ActingEnded(name: "Lea Brunner", lost: true)
        shoot(ActingEndedNotice(app: a), "acting-ended")
    }
}
