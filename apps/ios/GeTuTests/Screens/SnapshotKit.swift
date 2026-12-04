import SnapshotTesting
import SwiftUI
import XCTest
@testable import GeTu

typealias Schemas = Components.Schemas

// Plain test runs only render, so no reference images are committed; `pnpm ios:screens` sets TEST_RUNNER_GETU_RECORD=1 to write the PNGs for review.
private let record: SnapshotTestingConfiguration.Record = ProcessInfo.processInfo.environment["GETU_RECORD"] == "1" ? .all : .never
private let light = UITraitCollection(traitsFrom: [UITraitCollection(userInterfaceStyle: .light), UITraitCollection(displayScale: 1)])

/// Snapshots a screen view with injected state on an iPhone and an iPad (portrait), light mode; the views themselves, not inside the TabView (it renders blank offscreen).
/// `tall` renders a taller canvas for scrolling screens; `a11y` is the 200 % Dynamic Type iPhone image.
@MainActor
func shoot<V: View>(_ v: @autoclosure () -> V, _ name: String, a11y: Bool = false, tall: CGFloat? = nil, file: StaticString = #filePath, testName: String = #function, line: UInt = #line) {
    withSnapshotTesting(record: record) {
        let phone: ViewImageConfig = .iPhone13
        func vc() -> UIHostingController<AnyView> { UIHostingController(rootView: AnyView(v().environment(\.dynamicTypeSize, a11y ? .accessibility5 : .large))) }
        func check(_ strategy: Snapshotting<UIViewController, UIImage>, _ suffix: String) {
            if record == .all {
                assertSnapshot(of: vc(), as: strategy, named: name + suffix, file: file, testName: testName, line: line)
            } else {
                var image: UIImage?
                strategy.snapshot(vc()).run { image = $0 }
                XCTAssertGreaterThan(image?.size.width ?? 0, 0, name + suffix, file: file, line: line)
            }
        }
        if a11y {
            check(.image(on: phone, size: CGSize(width: 390, height: 2600), traits: light), "-iphone-a11y")
        } else if let tall {
            check(.image(on: phone, size: CGSize(width: 390, height: tall), traits: light), "-iphone")
            check(.image(on: .iPadPro11(.portrait), size: CGSize(width: 834, height: tall), traits: light), "-ipad")
        } else {
            check(.image(on: phone, traits: light), "-iphone")
            check(.image(on: .iPadPro11(.portrait), traits: light), "-ipad")
        }
    }
}
