import SwiftUI
import UserNotifications

/// APNs token and notification callbacks; they reach the model through `model`, which `GeTuApp` sets at start.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    @MainActor weak var model: AppModel?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let t = pushTokenHex(deviceToken)
        Task { @MainActor in model?.pushToken(t) }
    }

    // A simulator without a signing team or a phone without network gets no token: not an error for the user.
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("Push registration failed: %@", error.localizedDescription)
    }

    /// Foreground: show the banner, as the Android app does (apps/android/app/src/main/java/ch/getu/app/Push.kt).
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list, .sound]) }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let target = pushTarget(response.notification.request.content.userInfo)
        Task { @MainActor in
            switch target {
            case .attendance(let date): model?.openAttendance(date: date)
            case .openSlots: model?.tab = .leitung
            case nil: break
            }
        }
        done()
    }
}
