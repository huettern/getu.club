import XCTest

/// Banner and tap routing on the simulator. Needs GETU_PUSH=1 and the dev stack; run `xcrun simctl push booted "$(sed -n 's/GETU_BUNDLE_ID = //p' apps/ios/Version.xcconfig).dev" apps/ios/tools/push-sample.apns` from a shell (the id is the build's) once the test prints PUSH-WAITING (a UI test cannot run simctl itself).
final class PushTests: XCTestCase {
    func testBannerOpensAnwesenheit() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["GETU_PUSH"] == "1", "set GETU_PUSH=1")
        addUIInterruptionMonitor(withDescription: "notifications") { alert in
            let allow = alert.buttons["Erlauben"].exists ? alert.buttons["Erlauben"] : alert.buttons["Allow"]
            if allow.exists { allow.tap(); return true }
            return false
        }
        let app = XCUIApplication()
        app.launch()
        if tab(app, "Mehr").waitForExistence(timeout: 3) == false {
            let email = app.textFields["login.email"]
            XCTAssertTrue(email.waitForExistence(timeout: 10))
            email.tap(); email.typeText("lea@getu.test")
            let password = app.secureTextFields["login.password"]
            password.tap(); password.typeText("getu-dev")
            app.buttons["login.submit"].tap()
            if app.buttons["email.later"].waitForExistence(timeout: 5) { app.buttons["email.later"].tap() }
        }
        XCTAssertTrue(tab(app, "Start").waitForExistence(timeout: 10))

        // Turning a setting on asks for the permission.
        tab(app, "Mehr").tap()
        app.buttons["more.options"].tap()
        app.staticTexts["Benachrichtigungen"].tap()
        let toggle = app.switches["Wenn eine Gruppe keine Leitung hat"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 15))
        toggle.tap(); sleep(1); toggle.tap()
        app.tap() // lets the interruption monitor answer the alert
        sleep(2)
        tab(app, "Start").tap()

        print("PUSH-WAITING")
        let banner = XCUIApplication(bundleIdentifier: "com.apple.springboard").otherElements["Notification"].firstMatch
        XCTAssertTrue(banner.waitForExistence(timeout: 120), "no banner")
        banner.tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Turner:innen' OR label == 'Kein Training an diesem Tag.'")).firstMatch.waitForExistence(timeout: 15))
    }
}
