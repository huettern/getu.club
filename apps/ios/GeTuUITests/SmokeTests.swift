import XCTest

/// Login → Start → Trainingsplan (Tage, Tabelle) → Leitung → Anwesenheit → Mehr › Meine Einsätze → Mehr › Elemente › Übungen und Listen → Mehr › Admin (every section), Mehr › Benachrichtigungen, Feedback (one write: «Smoke-Test iOS») → Abmelden → login against `pnpm stack:dev`. Runs only with GETU_SMOKE=1.
final class SmokeTests: XCTestCase {
    func testSmoke() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["GETU_SMOKE"] == "1", "set GETU_SMOKE=1")
        let app = XCUIApplication()
        app.launch()

        // A leftover session from an earlier run would skip the login.
        if tab(app, "Mehr").waitForExistence(timeout: 3) { logout(app) }

        let email = app.textFields["login.email"]
        XCTAssertTrue(email.waitForExistence(timeout: 10))
        email.tap(); email.typeText("lea@getu.test")
        let password = app.secureTextFields["login.password"]
        password.tap(); password.typeText("getu-dev")
        app.buttons["login.submit"].tap()

        // The club or e-mail step may come first, depending on the seed.
        if app.buttons["email.later"].waitForExistence(timeout: 5) { app.buttons["email.later"].tap() }
        XCTAssertTrue(tab(app, "Start").waitForExistence(timeout: 10))

        // The seed plans trainings in the next two weeks: Tage lists them, Tabelle shows them as cells.
        tab(app, "Plan").tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "plan.group").firstMatch.waitForExistence(timeout: 15))
        app.segmentedControls.buttons["Tabelle"].tap()
        XCTAssertTrue(app.buttons.matching(identifier: "plan.cell").firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Zelle antippen öffnet die Gruppe."].exists)

        // Leitung: open slots or the empty state (nothing is claimed here, the dev stack stays as it is).
        tab(app, "Leitung").tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'offen'")).firstMatch.waitForExistence(timeout: 15))

        // Anwesenheit: the day (a group card) or the empty state; nothing is saved here, the dev stack stays as it is.
        tab(app, "Anwesenheit").tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Turner:innen' OR label == 'Kein Training an diesem Tag.'")).firstMatch.waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts["Die Anwesenheit konnte nicht geladen werden."].exists)

        // Meine Einsätze from Mehr: the availability list or its empty text.
        tab(app, "Mehr").tap()
        app.staticTexts["Meine Einsätze"].tap()
        XCTAssertTrue(app.staticTexts["Meine Verfügbarkeit"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Du hast in den nächsten' OR label BEGINSWITH 'Keine Trainingstage' OR label == 'Zeitraum abwesend (von–bis)'")).firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Statistik und Verlauf"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label ENDSWITH 'als Leitung'")).firstMatch.waitForExistence(timeout: 15))
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Elemente from Mehr: search, open one element and see its title; the dev stack may lack the STV catalogue, then the empty state is the check. Nothing is written.
        app.staticTexts["Elemente"].tap()
        let rows = app.buttons.matching(identifier: "element.row")
        let none = app.staticTexts["Kein Element gefunden."]
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 15) || none.waitForExistence(timeout: 5))
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap(); search.typeText("a")
        if rows.firstMatch.waitForExistence(timeout: 5) {
            let title = rows.firstMatch.label
            rows.firstMatch.tap()
            XCTAssertTrue(app.staticTexts[title].waitForExistence(timeout: 10))
            XCTAssertTrue(app.staticTexts["Ausführungskriterien"].exists)
            // On an iPad the page is the detail column next to the list: there is nothing to go back from.
            if UIDevice.current.userInterfaceIdiom != .pad { app.navigationBars.buttons.element(boundBy: 0).tap() }
        } else { XCTAssertTrue(none.exists) }

        // Übungen und Listen: a list or the empty state; nothing is opened for editing or written.
        app.segmentedControls.buttons["Übungen und Listen"].tap()
        let lists = app.buttons["uebung.row"]
        let noLists = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Noch keine Übungen oder Listen'")).firstMatch
        XCTAssertTrue(lists.firstMatch.waitForExistence(timeout: 15) || noLists.waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Das hat nicht geklappt'")).firstMatch.exists)
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Admin from Mehr: the overview and its sections show their content; nothing is written.
        tab(app, "Mehr").tap()
        app.buttons["more.admin"].tap()
        XCTAssertTrue(app.staticTexts["Jeder Bereich öffnet sich als eigene Seite."].waitForExistence(timeout: 15))
        for (id, marker) in [("kalender", "Art: Alle"), ("gruppen", "Die einzige Gruppenliste"),
                             ("turnerinnen", "Archivierte anzeigen"), ("personen", "Nur Leiterinnen und Leiter erhalten ein Login"),
                             ("trainingsplan", "Trainings, Zeiten, Hallen und Gruppen."), ("js", "Ein Kurs bündelt Gruppen"), ("entschaedigung", "Nur für Admins. Leiterinnen"),
                             ("verein", "Zugriff und Sitzungen"), ("elemente", "Katalog aktualisieren")] {
            app.buttons["admin.\(id)"].tap()
            XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ OR identifier == %@", marker, marker)).firstMatch.waitForExistence(timeout: 15), id)
            XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label ENDSWITH 'konnte nicht geladen werden.'")).firstMatch.exists, id)
            if UIDevice.current.userInterfaceIdiom != .pad { app.navigationBars.buttons.element(boundBy: 0).tap() } // the overview stays beside the section on an iPad
        }
        app.navigationBars.buttons.element(boundBy: 0).tap()

        // Benachrichtigungen and Feedback from Mehr; the one write of this test is the feedback below.
        tab(app, "Mehr").tap()
        app.staticTexts["Benachrichtigungen"].tap()
        XCTAssertTrue(app.staticTexts["Wenn eine Gruppe keine Leitung hat"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Die Benachrichtigungen kommen in dieser App. Die Einstellung gilt auch für die Webseite."].exists)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["more.feedback"].tap()
        XCTAssertTrue(app.staticTexts["Worum geht es?"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Aktuelle Seite mitsenden"].exists)
        let text = app.textViews["feedback.text"]
        text.tap(); text.typeText("Smoke-Test iOS")
        app.buttons["feedback.send"].tap()
        XCTAssertTrue(app.staticTexts["Danke! Dein Feedback ist angekommen."].waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Das hat nicht geklappt'")).firstMatch.exists)
        logout(app)
        XCTAssertTrue(app.buttons["login.submit"].waitForExistence(timeout: 10))
    }

    private func logout(_ app: XCUIApplication) {
        tab(app, "Mehr").tap()
        let out = app.buttons["more.logout"]
        XCTAssertTrue(out.waitForExistence(timeout: 5))
        out.tap()
    }
}
