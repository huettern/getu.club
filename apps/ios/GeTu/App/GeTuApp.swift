import SwiftUI

@main
struct GeTuApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var delegate
    @State private var model = AppModel()
    var body: some Scene { WindowGroup { RootView(app: model).onAppear { delegate.model = model } } }
}
