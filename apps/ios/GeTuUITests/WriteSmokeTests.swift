import XCTest

/// Every write flow once, each reverted in the same step so the dev data ends as it started. Runs only with GETU_WRITE=1 and refuses any stack whose healthz env is not `dev`.
/// The tab bar buttons by icon: an iPad shows the tabs in a bar at the top that `tabBars` does not list.
func tab(_ app: XCUIApplication, _ name: String) -> XCUIElement {
    let icon = ["Start": "house", "Anwesenheit": "checklist", "Plan": "calendar", "Leitung": "person.2", "Mehr": "ellipsis"][name]!
    return app.buttons.matching(identifier: icon).firstMatch
}

final class WriteSmokeTests: XCTestCase {
    private struct Refused: Error { let why: String }
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["GETU_WRITE"] == "1", "set GETU_WRITE=1")
        continueAfterFailure = false
        let (data, _) = try sync(URL(string: "http://localhost:8080/api/v1/healthz")!)
        let env = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["env"] as? String
        guard env == "dev" else { throw Refused(why: "healthz env is \(env ?? "unreadable"), not dev: refusing to write") }
    }

    func testWrites() throws {
        app = XCUIApplication()
        app.launch()
        login()
        try anwesenheit()
        try leitung()
        try meineEinsaetze()
        try elemente()
        try listen()
        try kalender()
    }

    // MARK: flows

    private func anwesenheit() throws {
        tab(app, "Anwesenheit").tap()
        XCTAssertTrue(any("anwesend.date").waitForExistence(timeout: 15))
        // A past day with a group: step back from the default day until one has members.
        var found = false
        for _ in 0..<21 {
            app.buttons["Vorheriger Tag"].tap()
            let group = any("anwesend.group")
            if group.waitForExistence(timeout: 8) { found = true; break }
        }
        XCTAssertTrue(found, "no training day with groups in the last three weeks")
        let absent = app.buttons.matching(NSPredicate(format: "value == 'abwesend' AND label != ''")).firstMatch
        XCTAssertTrue(absent.waitForExistence(timeout: 5), "no member to mark")
        let name = absent.label
        let member = app.buttons.matching(NSPredicate(format: "label == %@", name)).firstMatch

        member.tap()
        XCTAssertEqual(member.value as? String, "anwesend")
        app.buttons["Speichern"].tap() // the group card's identifier hides the button's own
        XCTAssertTrue(toast("Gespeichert").waitForExistence(timeout: 10))
        reloadDay()
        XCTAssertEqual(member.value as? String, "anwesend", "saved presence is gone after reload")

        member.tap()
        XCTAssertEqual(member.value as? String, "abwesend")
        app.buttons["Speichern"].tap() // the group card's identifier hides the button's own
        XCTAssertTrue(toast("Gespeichert").waitForExistence(timeout: 10))
        reloadDay()
        XCTAssertEqual(member.value as? String, "abwesend", "revert did not stick")
    }

    private func leitung() throws {
        tab(app, "Leitung").tap()
        let take = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Übernehmen,'")).firstMatch
        // The days beyond the first are folded.
        let folded = app.buttons.matching(NSPredicate(format: "label ENDSWITH 'ausklappen' AND label CONTAINS 'offen'")).firstMatch
        if folded.waitForExistence(timeout: 15) { folded.tap() }
        guard take.waitForExistence(timeout: 5) else { print("WRITE-SKIP", "no open Leitung slot in the dev data"); return }
        let label = take.label
        take.tap()
        // A clash with another group of lea asks first; confirming is fine, the undo releases the slot again.
        if app.alerts.firstMatch.waitForExistence(timeout: 2) { app.alerts.firstMatch.buttons["Übernehmen"].tap() }
        XCTAssertTrue(toast("übernommen").waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons[label].waitForExistence(timeout: 2), "taken slot is still offered")
        app.buttons["Rückgängig"].tap()
        XCTAssertTrue(toast("Rückgängig gemacht").waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons[label].waitForExistence(timeout: 10), "slot did not come back")
    }

    private func meineEinsaetze() throws {
        openMore("Meine Einsätze")
        XCTAssertTrue(app.staticTexts["Meine Verfügbarkeit"].waitForExistence(timeout: 15))
        // A day on which lea is not placed: «Abwesend» releases the slots of a placed day, which «clear» cannot take back.
        let cards = app.otherElements.matching(NSPredicate(format: "label BEGINSWITH 'Verfügbarkeit '"))
        XCTAssertTrue(cards.firstMatch.waitForExistence(timeout: 15))
        var label: String?
        for i in 0..<cards.count where !cards.element(boundBy: i).staticTexts["eingeteilt"].exists { label = cards.element(boundBy: i).label; break }
        guard let label else { print("WRITE-SKIP", "every listed day has a Leitung slot of lea"); return }
        func absent() -> XCUIElement { app.otherElements[label].buttons["Abwesend"] }

        scrollTo(absent()); absent().tap()
        XCTAssertTrue(toast("Abwesend gesetzt").waitForExistence(timeout: 10))
        back(); openMore("Meine Einsätze")
        XCTAssertTrue(app.otherElements[label].waitForExistence(timeout: 15))
        scrollTo(absent())
        XCTAssertTrue(absent().isSelected, "absence is gone after reload")

        absent().tap()
        XCTAssertTrue(toast("Gespeichert").waitForExistence(timeout: 10))
        back(); openMore("Meine Einsätze")
        XCTAssertTrue(app.otherElements[label].waitForExistence(timeout: 15))
        scrollTo(absent())
        XCTAssertFalse(absent().isSelected, "absence was not cleared")
        back()
    }

    private func elemente() throws {
        openMore("Elemente")
        let rows = app.buttons.matching(identifier: "element.row")
        guard rows.firstMatch.waitForExistence(timeout: 15) else { print("WRITE-SKIP", "no element catalogue in the dev data"); return }
        rows.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Hinweise der Leitung"].waitForExistence(timeout: 10))
        let deletes = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Hinweis von ' AND label ENDSWITH ' löschen'"))
        let before = deletes.count

        let editor = app.textViews["Neuer Hinweis"]
        scrollTo(editor)
        editor.tap(); editor.typeText("Smoke iOS Hinweis")
        let save = app.buttons["Hinweis speichern"]
        save.tap()
        let mine = app.staticTexts["Smoke iOS Hinweis"]
        XCTAssertTrue(mine.waitForExistence(timeout: 10))
        XCTAssertEqual(deletes.count, before + 1)

        // Delete only the Hinweis just written: the delete button right below its text (an admin sees the others' too).
        scrollTo(mine)
        let y = mine.frame.maxY
        let button = deletes.allElementsBoundByIndex.filter { $0.frame.minY >= y - 1 }.min { $0.frame.minY < $1.frame.minY }
        XCTAssertNotNil(button)
        button?.tap()
        app.alerts.firstMatch.buttons["Wirklich löschen"].tap()
        let gone = NSPredicate(format: "exists == false")
        wait(for: [expectation(for: gone, evaluatedWith: mine)], timeout: 10)
        XCTAssertEqual(deletes.count, before)
        back()
    }

    private func listen() throws {
        app.segmentedControls.buttons["Übungen und Listen"].tap()
        let rows = app.buttons.matching(identifier: "uebung.row")
        let one = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '1 Elemente'")).firstMatch
        let smoke = rows.containing(NSPredicate(format: "label CONTAINS 'Smoke iOS'")).firstMatch
        app.buttons["uebung.new"].tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Liste'")).firstMatch.tap()
        let name = app.textFields["uebung.name"]
        XCTAssertTrue(name.waitForExistence(timeout: 15))
        name.tap()
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + "Smoke iOS")
        app.buttons["uebung.add"].tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap(); search.typeText("a")
        let plus = app.buttons.matching(NSPredicate(format: "label ENDSWITH ' hinzufügen'")).firstMatch
        XCTAssertTrue(plus.waitForExistence(timeout: 15))
        plus.tap()
        // iOS 26 hides «Fertig» while the search has focus; its close button ends the search first
        app.buttons["Schließen"].tap()
        app.buttons["Fertig"].tap()
        wait(for: [expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.navigationBars["Element hinzufügen"])], timeout: 10)
        XCTAssertTrue(one.waitForExistence(timeout: 5))
        app.buttons["uebung.save"].tap()
        XCTAssertTrue(app.staticTexts["Gespeichert."].waitForExistence(timeout: 10))

        back()
        XCTAssertTrue(smoke.waitForExistence(timeout: 15), "saved list is missing after reload")
        XCTAssertTrue(smoke.label.contains("1 Elemente"))
        smoke.tap()
        XCTAssertTrue(one.waitForExistence(timeout: 10))
        app.navigationBars.buttons["Mehr"].tap()
        app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Löschen'")).firstMatch.tap()
        app.alerts.firstMatch.buttons["Ja, löschen"].tap()
        let gone = NSPredicate(format: "exists == false")
        wait(for: [expectation(for: gone, evaluatedWith: smoke)], timeout: 15)
        back()
    }

    private func kalender() throws {
        tab(app, "Mehr").tap()
        app.buttons["more.admin"].tap()
        app.buttons["admin.kalender"].tap()
        XCTAssertTrue(app.buttons["Eintrag hinzufügen"].waitForExistence(timeout: 15))
        let entry = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Smoke iOS'")).firstMatch
        func scope() -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Gilt für'")).firstMatch }

        app.buttons["Eintrag hinzufügen"].tap()
        let label = app.textFields["Bezeichnung"]
        XCTAssertTrue(label.waitForExistence(timeout: 10))
        label.tap(); label.typeText("Smoke iOS")
        scope().tap()
        let training = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Training: ' OR label BEGINSWITH 'Halle: '")).firstMatch
        XCTAssertTrue(training.waitForExistence(timeout: 10))
        let scoped = training.label
        training.tap()
        app.buttons["Speichern"].tap()
        XCTAssertTrue(toast("Gespeichert").waitForExistence(timeout: 10))
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        XCTAssertTrue(entry.label.contains(scoped), entry.label)

        entry.tap()
        XCTAssertTrue(scope().waitForExistence(timeout: 10))
        scope().tap()
        app.buttons["Alle Trainings"].tap()
        app.buttons["Speichern"].tap()
        XCTAssertTrue(toast("Gespeichert").waitForExistence(timeout: 10))
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        XCTAssertTrue(entry.label.contains("Alle Trainings") && !entry.label.contains(scoped), "scope was not cleared: \(entry.label)")

        entry.tap()
        let remove = app.buttons["Eintrag entfernen"]
        XCTAssertTrue(remove.waitForExistence(timeout: 10))
        remove.tap()
        app.alerts.firstMatch.buttons["Entfernen"].tap()
        XCTAssertTrue(toast("Entfernt").waitForExistence(timeout: 10))
        let gone = NSPredicate(format: "exists == false")
        wait(for: [expectation(for: gone, evaluatedWith: entry)], timeout: 10)
    }

    // MARK: helpers

    private func login() {
        // A leftover session skips the login.
        if tab(app, "Mehr").waitForExistence(timeout: 3) { return }
        let email = app.textFields["login.email"]
        XCTAssertTrue(email.waitForExistence(timeout: 10))
        email.tap(); email.typeText("lea@getu.test")
        let password = app.secureTextFields["login.password"]
        password.tap(); password.typeText("getu-dev")
        app.buttons["login.submit"].tap()
        if app.buttons["email.later"].waitForExistence(timeout: 5) { app.buttons["email.later"].tap() }
        XCTAssertTrue(tab(app, "Start").waitForExistence(timeout: 10))
    }

    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    private func toast(_ part: String) -> XCUIElement { app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", part)).firstMatch }

    private func openMore(_ title: String) {
        tab(app, "Mehr").tap()
        app.staticTexts[title].tap()
    }

    private func back() { app.navigationBars.buttons.element(boundBy: 0).tap() }

    /// Previous day and back: each step loads the day from the server again.
    private func reloadDay() {
        app.buttons["Vorheriger Tag"].tap()
        XCTAssertTrue(any("anwesend.date").waitForExistence(timeout: 10))
        app.buttons["Nächster Tag"].tap()
        XCTAssertTrue(any("anwesend.group").waitForExistence(timeout: 15))
    }

    private func scrollTo(_ e: XCUIElement, line: UInt = #line) {
        for _ in 0..<10 where !(e.exists && e.isHittable) { app.swipeUp() }
        XCTAssertTrue(e.exists && e.isHittable, "scrollTo \(e) from line \(line)")
    }

    private func sync(_ url: URL) throws -> (Data, URLResponse) {
        var out: (Data, URLResponse)?
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: url) { d, r, _ in if let d, let r { out = (d, r) }; done.signal() }.resume()
        _ = done.wait(timeout: .now() + 10)
        guard let out else { throw Refused(why: "dev stack unreachable at \(url)") }
        return out
    }
}
