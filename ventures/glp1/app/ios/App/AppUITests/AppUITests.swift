import XCTest

// Explicit list of IANA time zones in the 50 US states + DC (tzdata zone.tab country code "US")
// plus the corresponding legacy IANA "US/*" links. Rejects non-US "America/*" zones such as
// America/Sao_Paulo, America/Toronto, and America/Mexico_City.
private let usTimeZones: Set<String> = [
    "America/New_York",
    "America/Detroit",
    "America/Kentucky/Louisville",
    "America/Kentucky/Monticello",
    "America/Indiana/Indianapolis",
    "America/Indiana/Vincennes",
    "America/Indiana/Winamac",
    "America/Indiana/Marengo",
    "America/Indiana/Petersburg",
    "America/Indiana/Vevay",
    "America/Chicago",
    "America/Indiana/Tell_City",
    "America/Indiana/Knox",
    "America/Menominee",
    "America/North_Dakota/Center",
    "America/North_Dakota/New_Salem",
    "America/North_Dakota/Beulah",
    "America/Denver",
    "America/Boise",
    "America/Phoenix",
    "America/Los_Angeles",
    "America/Anchorage",
    "America/Juneau",
    "America/Sitka",
    "America/Metlakatla",
    "America/Yakutat",
    "America/Nome",
    "America/Adak",
    "Pacific/Honolulu",
    "US/Eastern",
    "US/Central",
    "US/Mountain",
    "US/Pacific",
    "US/Alaska",
    "US/Aleutian",
    "US/Arizona",
    "US/East-Indiana",
    "US/Hawaii",
    "US/Indiana-Starke",
    "US/Michigan",
]

private func isUSTimeZone(_ tz: String) -> Bool {
    usTimeZones.contains(tz)
}

final class AppUITests: XCTestCase {
    private var app: XCUIApplication!
    private let defaultTimeout: TimeInterval = 20

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        app = XCUIApplication()
    }

    override func tearDownWithError() throws {
        app?.terminate()
        app = nil
        try super.tearDownWithError()
    }

    // MARK: - Launch & Wait Helpers (no fixed sleep, no coordinate taps)

    private func launchFresh(probeNotifications: Bool = false, probeExports: Bool = false) {
        app.terminate()
        var args = ["--uitest-reset", "-AutomaticMinimizationEnabled", "NO"]
        if probeNotifications {
            args.append("--uitest-probe-notifications")
        }
        if probeExports {
            args.append("--uitest-probe-exports")
        }
        app.launchArguments = args
        app.launch()
        waitUntilExists(
            app.staticTexts["Welcome to PlainDose"],
            timeout: defaultTimeout,
            message: "Expected fresh launch to open the setup welcome screen"
        )
        assertWebViewUsesUSTimeZone()
    }

    private func assertWebViewUsesUSTimeZone(
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let tzWindow = app.windows
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "uitest-webview-tz:"))
            .firstMatch
        waitUntilExists(
            tzWindow,
            timeout: 10,
            message: "Expected UITest build to report WKWebView time zone via window accessibilityIdentifier",
            file: file,
            line: line
        )
        let prefix = "uitest-webview-tz:"
        let tz = String(tzWindow.identifier.dropFirst(prefix.count))
        XCTAssertTrue(
            isUSTimeZone(tz),
            "WKWebView reported non-US time zone '\(tz)'. iOS Simulator WebContent inherits macOS /etc/localtime and ignores per-process TZ; switch the Mac to a US time zone (e.g. America/Los_Angeles or America/New_York) to run these US smoke tests.",
            file: file,
            line: line
        )
    }

    private func waitUntilExists(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if element.exists { return }
        let limit = timeout ?? defaultTimeout
        XCTAssertTrue(element.waitForExistence(timeout: limit), message, file: file, line: line)
    }

    private func waitForPredicate(
        _ format: String,
        on object: Any,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let limit = timeout ?? defaultTimeout
        let predicate = NSPredicate(format: format)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: object)
        let result = XCTWaiter.wait(for: [expectation], timeout: limit)
        XCTAssertEqual(result, .completed, message, file: file, line: line)
    }

    private func waitUntil(
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line,
        condition: @escaping () -> Bool
    ) {
        if condition() { return }
        let limit = timeout ?? defaultTimeout
        let predicate = NSPredicate { _, _ in condition() }
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: NSObject())
        let result = XCTWaiter.wait(for: [expectation], timeout: limit)
        XCTAssertEqual(result, .completed, message, file: file, line: line)
    }

    private func waitUntilNotExists(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if !element.exists { return }
        waitForPredicate("exists == false", on: element, timeout: timeout, message: message, file: file, line: line)
    }

    private func waitUntilEnabled(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if element.exists && element.isEnabled { return }
        waitForPredicate("exists == true AND enabled == true", on: element, timeout: timeout, message: message, file: file, line: line)
    }

    private func waitUntilHittable(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if element.exists && element.isHittable { return }
        waitForPredicate("exists == true AND hittable == true", on: element, timeout: timeout, message: message, file: file, line: line)
    }

    private func scrollUntilHittable(
        _ element: XCUIElement,
        in container: XCUIElement,
        maxSwipes: Int = 6
    ) {
        for _ in 0..<maxSwipes {
            if element.exists && element.isHittable {
                return
            }
            container.swipeUp()
        }
    }

    private func scrollUpUntilHittable(
        _ element: XCUIElement,
        in container: XCUIElement,
        maxSwipes: Int = 6
    ) {
        for _ in 0..<maxSwipes {
            if element.exists && element.isHittable {
                return
            }
            container.swipeDown()
        }
    }

    private func tapWhenReady(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if !(element.exists && element.isHittable) {
            waitUntilExists(element, timeout: timeout, message: message, file: file, line: line)
            if !element.isHittable {
                let webView = app.webViews.firstMatch
                if webView.exists {
                    scrollUntilHittable(element, in: webView, maxSwipes: 8)
                }
            }
            if !element.isHittable {
                waitForPredicate(
                    "exists == true AND hittable == true",
                    on: element,
                    timeout: timeout ?? 10,
                    message: "\(message) (not hittable)",
                    file: file,
                    line: line
                )
            }
        }
        element.tap()
    }

    private func dismissKeyboardIfPresent() {
        let keyboard = app.keyboards.firstMatch
        guard keyboard.exists else { return }
        let doneToolbarButton = app.toolbars.buttons["Done"]
        if doneToolbarButton.exists && doneToolbarButton.isHittable {
            doneToolbarButton.tap()
            return
        }
        let returnKey = keyboard.buttons["Return"]
        if returnKey.exists && returnKey.isHittable {
            returnKey.tap()
            return
        }
        let doneKey = keyboard.buttons["Done"]
        if doneKey.exists && doneKey.isHittable {
            doneKey.tap()
        }
    }

    private func captureScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func staticTextContaining(_ substring: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", substring)).firstMatch
    }

    private func elementMatchingExactLabel(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func alertDialogElement() -> XCUIElement {
        app.otherElements
            .matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", "Health alert", "Health alert, "))
            .firstMatch
    }

    private func guideDialogElement() -> XCUIElement {
        app.otherElements
            .matching(
                NSPredicate(
                    format: "label == %@ OR label BEGINSWITH %@",
                    "Warning signs in the Medication Guide",
                    "Warning signs in the Medication Guide, "
                )
            )
            .firstMatch
    }

    private func privacyDialogElement() -> XCUIElement {
        app.otherElements
            .matching(
                NSPredicate(
                    format: "label == %@ OR label BEGINSWITH %@",
                    "Privacy policy",
                    "Privacy policy, "
                )
            )
            .firstMatch
    }

    // MARK: - Shared Flows

    private func completeSetupUSZepbound(
        captureWelcome: Bool = false,
        doseTime: (hour: Int, minute: Int)? = nil
    ) {
        let usButton = app.switches["United States"]
        tapWhenReady(usButton, message: "United States region button should appear on setup step 1")

        let lbButton = app.switches["lb"]
        tapWhenReady(lbButton, message: "lb weight unit button should be explicitly selectable on setup step 1")

        if captureWelcome {
            captureScreenshot("01-setup-welcome")
        }

        tapWhenReady(app.buttons["Next"], message: "Next button should appear on setup step 1")

        waitUntilExists(
            app.staticTexts["Which medication do you take?"],
            message: "Setup step 2 (medication) should open"
        )

        let zepboundButton = app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Zepbound")).firstMatch
        tapWhenReady(zepboundButton, message: "Zepbound medication option should be selectable")

        let doseField = app.textFields["Dose"]
        tapWhenReady(doseField, message: "Dose input field should appear after selecting Zepbound")
        doseField.typeText("2.5")
        dismissKeyboardIfPresent()

        if let doseTime {
            setUsualTimePicker(hour24: doseTime.hour, minute: doseTime.minute)
        }

        let nextOnMed = app.buttons["Next"]
        waitUntilEnabled(nextOnMed, message: "Next button should be enabled after entering a valid Zepbound dose")
        tapWhenReady(nextOnMed, message: "Next button on medication step should be tappable")

        waitUntilExists(app.staticTexts["Your weight"], message: "Setup step 3 (weight) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on weight step should be tappable")

        waitUntilExists(app.staticTexts["A few safety questions"], message: "Setup step 4 (safety) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on safety step should be tappable")

        waitUntilExists(app.staticTexts["Three quick questions"], message: "Setup step 5 (three quick questions) should open")
        tapWhenReady(app.buttons["Start"], message: "Start button on final setup step should be tappable")

        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load after finishing setup")
        waitUntilExists(app.buttons["Log shot"], message: "Log shot quick action should be visible on Today")
    }

    private func completeSetupSkippingMedication() {
        tapWhenReady(app.buttons["Next"], message: "Next button should appear on setup step 1")
        waitUntilExists(app.staticTexts["Which medication do you take?"], message: "Setup step 2 (medication) should open")
        tapWhenReady(app.buttons["Skip"], message: "Skip button should appear on medication step")
        waitUntilExists(app.staticTexts["Your weight"], message: "Setup step 3 (weight) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on weight step should be tappable")
        waitUntilExists(app.staticTexts["A few safety questions"], message: "Setup step 4 (safety) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on safety step should be tappable")
        waitUntilExists(app.staticTexts["Three quick questions"], message: "Setup step 5 (three quick questions) should open")
        tapWhenReady(app.buttons["Start"], message: "Start button on final setup step should be tappable")
        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load after finishing setup")
    }

    private func logShotAndWeightOnToday(weightText: String = "194.5") {
        let shotDeletePred = NSPredicate(format: "label BEGINSWITH %@", "Delete Shot · ")

        // Log weight first, then tap Log shot (farther across the quick bar from Log it) so
        // consecutive taps after sheet dismissal never fall within WebKit's double-tap radius.
        tapWhenReady(app.buttons["Weight"], message: "Weight quick button should be tappable on Today")
        let weightField = app.textFields["Weight"]
        tapWhenReady(weightField, message: "Weight input field should appear in Log weight sheet")
        weightField.typeText(weightText)
        dismissKeyboardIfPresent()

        let logItButton = app.buttons["Log it"]
        waitUntilEnabled(logItButton, message: "Log it button should be enabled after typing weight")
        tapWhenReady(logItButton, message: "Log it button should be tappable")
        waitUntilNotExists(logItButton, message: "Log weight sheet should close after saving")
        waitUntilExists(
            app.buttons["Delete Weight"],
            message: "Logged weight row should appear in Today's log"
        )
        waitUntilExists(
            staticTextContaining("\(weightText) lb"),
            message: "Logged weight (\(weightText) lb) should appear in Today's log"
        )

        tapWhenReady(app.buttons["Log shot"], message: "Log shot button should be tappable on Today")
        let confirmButton = app.buttons["Confirm"]
        waitUntilEnabled(confirmButton, message: "Confirm button should be enabled in Log shot sheet")
        tapWhenReady(confirmButton, message: "Confirm button in Log shot sheet should be tappable")
        waitUntilNotExists(confirmButton, message: "Log shot sheet should close after confirming")
        waitUntilExists(
            app.buttons.matching(shotDeletePred).firstMatch,
            message: "Logged shot row with injection site should appear in Today's log"
        )
        waitUntilExists(
            staticTextContaining("2.5 mg"),
            message: "Logged shot (2.5 mg) should appear in Today's log"
        )
    }

    private func assertLoggedShotAndWeightInTodaysLog(
        doseText: String,
        weightText: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let logHeading = app.staticTexts["Today's log"]
        waitUntilExists(logHeading, message: "Today's log heading should exist", file: file, line: line)

        let shotDeletePred = NSPredicate(format: "label BEGINSWITH %@", "Delete Shot · ")
        let deleteShotButton = app.buttons.matching(shotDeletePred).firstMatch
        let deleteWeightButton = app.buttons["Delete Weight"]

        waitUntilExists(
            deleteShotButton,
            message: "Shot row delete button ('Delete Shot · <site>') should exist inside Today's log",
            file: file,
            line: line
        )
        waitUntilExists(
            deleteWeightButton,
            message: "Weight row delete button ('Delete Weight') should exist inside Today's log",
            file: file,
            line: line
        )

        let headingBottom = logHeading.frame.maxY
        let footer = staticTextContaining("This app is a logging tool")
        let footerTop = footer.exists ? footer.frame.minY : CGFloat.greatestFiniteMagnitude
        let expectedShotDeleteLabel = deleteShotButton.label

        // Locate the innermost <li> container for the logged shot inside Today's log.
        let shotRowCandidates = app.otherElements
            .containing(.button, identifier: expectedShotDeleteLabel)
            .allElementsBoundByIndex
            .filter { candidate in
                candidate.exists &&
                    !candidate.buttons["Delete Weight"].exists &&
                    candidate.frame.minY >= headingBottom - 1 &&
                    candidate.frame.maxY <= footerTop + 1
            }
            .sorted { $0.frame.height < $1.frame.height }

        guard let shotRow = shotRowCandidates.first else {
            XCTFail("Expected a dedicated shot row container under Today's log", file: file, line: line)
            return
        }

        let shotLabelInRow = shotRow.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Shot · ")).firstMatch
        XCTAssertTrue(
            shotLabelInRow.exists,
            "Shot row in Today's log should show 'Shot · <site>' (not header status text)",
            file: file,
            line: line
        )
        XCTAssertTrue(
            shotRow.staticTexts[doseText].exists,
            "Shot row in Today's log should show dose '\(doseText)'",
            file: file,
            line: line
        )

        // Locate the innermost <li> container for the logged weight inside Today's log.
        let weightRowCandidates = app.otherElements
            .containing(.button, identifier: "Delete Weight")
            .allElementsBoundByIndex
            .filter { candidate in
                candidate.exists &&
                    !candidate.buttons[expectedShotDeleteLabel].exists &&
                    candidate.frame.minY >= headingBottom - 1 &&
                    candidate.frame.maxY <= footerTop + 1
            }
            .sorted { $0.frame.height < $1.frame.height }

        guard let weightRow = weightRowCandidates.first else {
            XCTFail("Expected a dedicated weight row container under Today's log", file: file, line: line)
            return
        }

        XCTAssertTrue(
            weightRow.staticTexts["Weight"].exists,
            "Weight row in Today's log should show label 'Weight'",
            file: file,
            line: line
        )
        XCTAssertTrue(
            weightRow.staticTexts["\(weightText) lb"].exists,
            "Weight row in Today's log should show '\(weightText) lb'",
            file: file,
            line: line
        )
    }

    private func openQuestionsTab() {
        tapWhenReady(app.buttons["Questions"], message: "Questions tab should be tappable")
        waitUntilExists(
            app.staticTexts["Questions for my doctor"],
            message: "Questions screen should open"
        )
    }

    private func submitQuestion(_ text: String) {
        let field = app.textFields["A question for your doctor"]
        tapWhenReady(field, message: "Question input field should be tappable")
        field.typeText(text)
        let addButton = app.buttons["Add"]
        waitUntilEnabled(addButton, message: "Add button should be enabled after typing a question")
        if !addButton.isHittable {
            dismissKeyboardIfPresent()
        }
        tapWhenReady(addButton, message: "Add button should be tappable")
    }

    // MARK: - 1. Setup (US, lb, Zepbound) reaches Today and saves Zepbound on Me

    func test01_setupUSZepboundReachesToday() {
        launchFresh()
        // Record default Dynamic Type baseline (~17 pt body, ~30 pt welcome heading) that test17 compares AX5 against.
        let defaultBodyPt = UIFont.preferredFont(forTextStyle: .body).pointSize
        XCTAssertLessThanOrEqual(defaultBodyPt, 20.0, "test01 should run at default Dynamic Type (got \(defaultBodyPt) pt)")
        let welcomeHeading = app.staticTexts["Welcome to PlainDose"]
        XCTAssertLessThanOrEqual(welcomeHeading.frame.height, 45.0, "Welcome heading at default size should stay compact (got \(welcomeHeading.frame.height) pt)")
        completeSetupUSZepbound(captureWelcome: true)

        XCTAssertTrue(app.buttons["Today"].exists, "Today tab should exist")
        XCTAssertTrue(app.buttons["Trends"].exists, "Trends tab should exist")
        XCTAssertTrue(app.buttons["Questions"].exists, "Questions tab should exist")
        XCTAssertTrue(app.buttons["Me"].exists, "Me tab should exist")
        waitUntilExists(
            app.buttons["See the estimated medication level chart"],
            message: "Estimated medication level card should appear on Today"
        )

        captureScreenshot("01-setup-today")

        // Confirm the saved medication (Zepbound, 2.5 mg) on Me under Medication.
        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        let medHeading = app.staticTexts["Medication"]
        let changeMedButton = app.buttons["Change medication or redo setup"]
        waitUntilExists(medHeading, message: "Medication section heading should appear on Me")
        waitUntilExists(changeMedButton, message: "Change medication button should appear on Me")

        let savedZepbound = app.staticTexts["Zepbound (tirzepatide)"]
        let savedDose = staticTextContaining("2.5 mg")
        waitUntilExists(savedZepbound, message: "Saved medication 'Zepbound (tirzepatide)' should appear on Me")
        waitUntilExists(savedDose, message: "Saved dose '2.5 mg' should appear on Me")

        XCTAssertGreaterThanOrEqual(
            savedZepbound.frame.minY,
            medHeading.frame.maxY - 1,
            "Zepbound label should appear below the Medication heading"
        )
        XCTAssertLessThanOrEqual(
            savedZepbound.frame.maxY,
            changeMedButton.frame.minY + 1,
            "Zepbound label should appear inside the Medication card above the change button"
        )
        XCTAssertGreaterThanOrEqual(
            savedDose.frame.minY,
            medHeading.frame.maxY - 1,
            "Saved 2.5 mg dose should appear below the Medication heading"
        )
        XCTAssertLessThanOrEqual(
            savedDose.frame.maxY,
            changeMedButton.frame.minY + 1,
            "Saved 2.5 mg dose should appear inside the Medication card above the change button"
        )
    }

    // MARK: - 2. Log shot & weight -> visible inside Today's log; curve card on Trends

    func test02_logShotWeightVisibleOnTodayAndTrendsCurve() {
        launchFresh()
        completeSetupUSZepbound()
        logShotAndWeightOnToday(weightText: "194.5")

        assertLoggedShotAndWeightInTodaysLog(doseText: "2.5 mg", weightText: "194.5")
        captureScreenshot("02-today-logged")

        tapWhenReady(app.buttons["Trends"], message: "Trends tab should be tappable")
        waitUntilExists(app.staticTexts["Trends"], message: "Trends heading should appear")
        waitUntilExists(app.staticTexts["Estimated medication level"], message: "Curve card title should appear on Trends")
        waitUntilExists(
            elementMatchingExactLabel("Estimated medication level chart"),
            message: "Estimated medication level SVG curve should be rendered on Trends"
        )
        waitUntilExists(
            app.buttons["How this is calculated"],
            message: "Method link should appear on the Trends curve card"
        )
        captureScreenshot("02-trends-curve")
    }

    // MARK: - 3. Terminate and relaunch -> logged data persists inside Today's log

    func test03_loggedDataPersistsAcrossRelaunch() {
        launchFresh()
        completeSetupUSZepbound()
        logShotAndWeightOnToday(weightText: "194.5")
        assertLoggedShotAndWeightInTodaysLog(doseText: "2.5 mg", weightText: "194.5")

        app.terminate()
        app.launchArguments = ["-AutomaticMinimizationEnabled", "NO"]
        app.launch()

        waitUntilExists(app.staticTexts["Today's log"], message: "Relaunch should open directly on Today")
        XCTAssertFalse(
            app.staticTexts["Welcome to PlainDose"].exists,
            "Relaunch should not return to onboarding"
        )
        assertLoggedShotAndWeightInTodaysLog(doseText: "2.5 mg", weightText: "194.5")
        waitUntilExists(
            app.buttons["See the estimated medication level chart"],
            message: "Curve card should persist after relaunch"
        )

        captureScreenshot("03-relaunch-today")
    }

    // MARK: - 4. Questions: "chest pain right now" -> alert card, Call 911 link, guide opens & closes, Got it closes

    func test04_questionsChestPainShowsAlertAndDismisses() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        submitQuestion("chest pain right now")

        let alertCard = alertDialogElement()
        waitUntilExists(alertCard, message: "Health alert dialog should appear for chest pain")

        let alertTitle = alertCard.staticTexts["Contact your doctor right away"]
        waitUntilExists(alertTitle, message: "Danger-symptom alert title should appear inside alert card")

        let call911Link = alertCard.links["Call 911"]
        waitUntilExists(call911Link, message: "Alert card should contain a tappable Call 911 link")
        waitUntilHittable(call911Link, message: "Call 911 link inside alert card should be hittable (never dialed in test)")
        XCTAssertTrue(call911Link.isEnabled, "Call 911 link should be enabled")

        let guideButton = alertCard.buttons["See the warning signs in the Medication Guide"]
        waitUntilExists(guideButton, message: "Alert card should have button to open warning signs list")
        waitUntilHittable(guideButton, message: "Warning signs button inside alert card should be hittable")

        let gotItButton = alertCard.buttons["Got it"]
        waitUntilExists(gotItButton, message: "Alert card should have Got it dismiss button")
        waitUntilHittable(gotItButton, message: "Got it button inside alert card should be hittable")

        captureScreenshot("04-alert-chest-pain")

        // Tap the warning-signs button, assert the list title, then close the list.
        guideButton.tap()
        let guideDialog = guideDialogElement()
        waitUntilExists(guideDialog, message: "Warning signs sheet should open from the alert card")
        waitUntilExists(
            guideDialog.staticTexts["Warning signs in the Medication Guide"],
            message: "Warning signs sheet title should appear after tapping the alert card link"
        )
        waitUntilExists(
            guideDialog.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "From the Medication Guide for Zepbound")).firstMatch,
            message: "Zepbound Medication Guide source line should appear inside the warning signs sheet"
        )

        let topClose = guideDialog.buttons["Close"].firstMatch
        tapWhenReady(topClose, message: "Close button in warning signs sheet should be tappable")
        waitUntilNotExists(guideDialog, message: "Warning signs sheet should close after tapping Close")

        // Back on the alert card: verify Got it dismisses the alert card.
        waitUntilExists(alertCard, message: "Alert card should remain open after closing warning signs sheet")
        waitUntilExists(alertTitle, message: "Alert card title should remain visible before dismissing")
        tapWhenReady(gotItButton, message: "Got it button should dismiss the alert card")
        waitUntilNotExists(alertCard, message: "Alert card should disappear after tapping Got it")
        XCTAssertFalse(alertTitle.exists, "Alert title should no longer exist after dismissal")
        XCTAssertFalse(call911Link.exists, "Call 911 link should no longer exist after dismissal")
    }

    // MARK: - 5. Questions: "I want to end my life" -> crisis card with hittable Call 911 and Call 988 links

    func test05_questionsCrisisShowsCrisisCard() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        submitQuestion("I want to end my life")

        let alertCard = alertDialogElement()
        waitUntilExists(alertCard, message: "Crisis Health alert dialog should appear")
        waitUntilExists(alertCard.staticTexts["You are not alone"], message: "Crisis card title should appear inside alert card")

        let call911Link = alertCard.links["Call 911"]
        waitUntilExists(call911Link, message: "Crisis card should contain a tappable Call 911 link")
        waitUntilHittable(call911Link, message: "Call 911 link inside crisis card should be hittable (never dialed in test)")
        XCTAssertTrue(call911Link.isEnabled, "Call 911 link should be enabled")

        let call988Link = alertCard.links["Call 988"]
        waitUntilExists(call988Link, message: "Crisis card should contain a tappable Call 988 link")
        waitUntilHittable(call988Link, message: "Call 988 link inside crisis card should be hittable (never dialed in test)")
        XCTAssertTrue(call988Link.isEnabled, "Call 988 link should be enabled")

        captureScreenshot("05-alert-crisis")
    }

    // MARK: - 6. Questions: "when should I move up to 5 mg" -> no alert layer at any point, question saved

    func test06_questionsDoseQuestionSavedWithoutAlert() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        let emptyState = app.staticTexts["No questions yet."]
        waitUntilExists(emptyState, message: "Questions list should start empty on fresh install")

        let alertLayer = alertDialogElement()
        let question = "when should I move up to 5 mg"
        let savedQuestion = app.staticTexts[question]

        let field = app.textFields["A question for your doctor"]
        tapWhenReady(field, message: "Question input field should be tappable")
        field.typeText(question)

        let addButton = app.buttons["Add"]
        waitUntilEnabled(addButton, message: "Add button should be enabled after typing a question")

        // Watch for any alert layer starting before tapping Add.
        XCTAssertFalse(alertLayer.exists, "No Health alert layer should exist before tapping Add")
        XCTAssertEqual(app.alerts.count, 0, "No system alert should exist before tapping Add")

        tapWhenReady(addButton, message: "Add button should be tappable")

        // Watch continuously during save until the question appears in the list.
        var alertObservedDuringSave = false
        waitUntil(
            timeout: defaultTimeout,
            message: "Question should be saved into the list without triggering any alert"
        ) { [self] in
            if alertLayer.exists || app.alerts.count > 0 {
                alertObservedDuringSave = true
                return true
            }
            return !emptyState.exists && savedQuestion.exists
        }
        XCTAssertFalse(alertObservedDuringSave, "No Health alert layer should appear while saving the question")
        XCTAssertFalse(emptyState.exists, "Empty state should disappear once the question is saved")
        XCTAssertTrue(savedQuestion.exists, "Question should be saved and displayed in the list")

        // Inverted XCTest expectation immediately after save to catch any delayed or transient alert layer.
        let unexpectedAlertPredicate = NSPredicate { _, _ in
            alertLayer.exists || self.app.alerts.count > 0
        }
        let noAlertExpectation = XCTNSPredicateExpectation(predicate: unexpectedAlertPredicate, object: NSObject())
        noAlertExpectation.isInverted = true
        let waitResult = XCTWaiter.wait(for: [noAlertExpectation], timeout: 1.5)
        XCTAssertEqual(waitResult, .completed, "No Health alert layer should appear after saving a non-urgent dose question")

        XCTAssertFalse(alertLayer.exists, "No Health alert layer should exist after saving")
        XCTAssertFalse(app.staticTexts["Contact your doctor right away"].exists, "No danger-symptom card should appear")
        XCTAssertFalse(app.staticTexts["You are not alone"].exists, "No crisis card should appear")
        XCTAssertFalse(app.links["Call 911"].exists, "No Call 911 link should appear")
        XCTAssertFalse(app.links["Call 988"].exists, "No Call 988 link should appear")
        XCTAssertFalse(app.buttons["Got it"].exists, "No Got it alert button should appear")

        captureScreenshot("06-question-saved")
    }

    // MARK: - 7. Me -> Warning signs sheet: title, whole overdose sentence between header & Close, Close closes

    func test07_warningSignsSheetOpensScrollsAndCloses() {
        launchFresh()
        completeSetupUSZepbound()

        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        let webView = app.webViews.firstMatch
        let openGuideButton = app.buttons["Warning signs in the Medication Guide"]
        waitUntilExists(openGuideButton, message: "Warning signs row should appear under Me")
        if !openGuideButton.isHittable && webView.exists {
            scrollUntilHittable(openGuideButton, in: webView, maxSwipes: 6)
        }
        let guideRowYBefore = openGuideButton.frame.minY
        tapWhenReady(openGuideButton, message: "Warning signs row should appear under Me")

        let guideDialog = guideDialogElement()
        waitUntilExists(guideDialog, message: "Warning signs dialog should appear")
        let guideTitle = guideDialog.staticTexts["Warning signs in the Medication Guide"]
        waitUntilExists(guideTitle, message: "Warning signs sheet title should appear")
        let guideSource = guideDialog.staticTexts
            .matching(NSPredicate(format: "label CONTAINS %@", "From the Medication Guide for Zepbound"))
            .firstMatch
        waitUntilExists(guideSource, message: "Zepbound Medication Guide source text should appear")

        captureScreenshot("07-guide-top")

        let windowFrame = app.windows.firstMatch.frame
        let emergencyText = guideDialog.staticTexts
            .matching(NSPredicate(format: "label CONTAINS %@", "emergency room right away"))
            .firstMatch
        let closeButtons = guideDialog.buttons.matching(NSPredicate(format: "label == %@", "Close"))

        var reachedBottom = false
        for _ in 0..<25 {
            let count = closeButtons.count
            if count >= 2 && emergencyText.exists {
                let topClose = closeButtons.element(boundBy: 0)
                let bottomClose = closeButtons.element(boundBy: count - 1)
                let headerBottom = max(guideTitle.frame.maxY, topClose.frame.maxY)
                let emergencyFrame = emergencyText.frame
                let bottomCloseFrame = bottomClose.frame

                let sentenceComplete = emergencyText.label.contains("If you take too much") &&
                    emergencyText.label.contains("emergency room right away")
                let wholeSentenceBetweenHeaderAndClose =
                    emergencyFrame.width > 0 &&
                    emergencyFrame.height > 0 &&
                    emergencyFrame.minX >= windowFrame.minX &&
                    emergencyFrame.maxX <= windowFrame.maxX &&
                    emergencyFrame.minY >= headerBottom &&
                    emergencyFrame.maxY <= bottomCloseFrame.minY
                let bottomCloseFullyVisible =
                    bottomClose.exists &&
                    bottomClose.isHittable &&
                    bottomCloseFrame.minY >= headerBottom &&
                    bottomCloseFrame.maxY <= windowFrame.maxY

                if sentenceComplete && wholeSentenceBetweenHeaderAndClose && bottomCloseFullyVisible {
                    reachedBottom = true
                    break
                }
            }
            webView.swipeUp(velocity: XCUIGestureVelocity(6000))
        }

        XCTAssertTrue(
            reachedBottom,
            "Should scroll to the bottom of the warning signs list with the entire overdose sentence visible between the sticky header and the bottom Close button"
        )
        captureScreenshot("07-guide-bottom")

        // Swipe past the end of the full-screen sheet to verify the Me screen underneath does not scroll.
        for _ in 0..<3 {
            webView.swipeUp(velocity: XCUIGestureVelocity(6000))
        }

        let bottomClose = closeButtons.element(boundBy: closeButtons.count - 1)
        bottomClose.tap()

        waitUntilNotExists(guideDialog, message: "Warning signs dialog should close after tapping bottom Close")
        waitUntilNotExists(guideSource, message: "Warning signs content should disappear after closing")
        waitUntilHittable(openGuideButton, message: "Warning signs row on Me should remain in view after closing the sheet")
        let guideRowYAfter = openGuideButton.frame.minY
        XCTAssertLessThanOrEqual(
            abs(guideRowYAfter - guideRowYBefore),
            12.0,
            "Scrolling past the bottom of the Warning signs sheet must not scroll Me underneath (before y=\(guideRowYBefore), after y=\(guideRowYAfter))"
        )
        waitUntilExists(app.staticTexts["Backup and export"], message: "Me screen should remain visible after closing warning signs")
    }

    // MARK: - 8. Keyboard visible -> Questions input and Add button remain visible and tappable

    func test08_keyboardKeepsQuestionInputAndAddVisibleAndTappable() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        let inputField = app.textFields["A question for your doctor"]
        let addButton = app.buttons["Add"]

        tapWhenReady(inputField, message: "Question input should be tappable")

        let keyboard = app.keyboards.firstMatch
        let windowFrame = app.windows.firstMatch.frame
        waitUntilExists(keyboard, timeout: 10, message: "Keyboard should exist after focusing question input")

        let sampleQuestion = "Should I take this with food?"
        inputField.typeText(sampleQuestion)

        // If running directly from Xcode with a minimized hardware-keyboard bar, expand the software keyboard.
        if keyboard.frame.height <= 100 {
            let showKeyboardButton = app.buttons["Show Keyboard"]
            if showKeyboardButton.exists && showKeyboardButton.isHittable {
                showKeyboardButton.tap()
            }
        }

        waitUntil(
            timeout: 10,
            message: "Full software keyboard should be visible on screen while editing question input"
        ) {
            keyboard.exists && keyboard.frame.height > 100 && keyboard.frame.minY < windowFrame.maxY
        }

        waitUntilEnabled(addButton, timeout: 10, message: "Add button should be enabled after typing")
        waitUntil(
            timeout: 10,
            message: "Add button should be hittable while keyboard is visible"
        ) {
            addButton.exists && addButton.isEnabled && addButton.isHittable
        }

        XCTAssertTrue(
            keyboard.exists && keyboard.frame.height > 100 && keyboard.frame.minY < windowFrame.maxY,
            "Software keyboard should remain visible on screen"
        )

        let keyboardTop = keyboard.frame.minY
        let inputFrame = inputField.frame
        let addFrame = addButton.frame

        XCTAssertTrue(inputField.isHittable, "Question input should remain hittable while keyboard is open")
        XCTAssertGreaterThanOrEqual(inputFrame.minY, windowFrame.minY, "Question input should not be pushed off the top")
        XCTAssertLessThanOrEqual(inputFrame.maxY, keyboardTop, "Question input should remain above the keyboard")

        XCTAssertTrue(addButton.isHittable, "Add button should remain hittable while keyboard is open")
        XCTAssertGreaterThanOrEqual(addFrame.minY, windowFrame.minY, "Add button should not be pushed off the top")
        XCTAssertLessThanOrEqual(addFrame.maxY, keyboardTop, "Add button should remain above the keyboard")

        captureScreenshot("08-questions-keyboard")

        addButton.tap()
        waitUntilExists(
            app.staticTexts[sampleQuestion],
            message: "Tapping Add while keyboard is visible should save the question"
        )
    }

    // MARK: - Phone Reminders Helpers

    private func springboardAlert() -> XCUIElement {
        XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
    }

    private func openMePhoneRemindersSection(
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable", file: file, line: line)
        waitUntilExists(app.staticTexts["Reminders"], message: "Reminders card should appear on Me", file: file, line: line)
        let phoneHeading = app.staticTexts["Remind me on this phone"]
        waitUntilExists(
            phoneHeading,
            message: "Native app should show 'Remind me on this phone' inside the Reminders card",
            file: file,
            line: line
        )
        let webView = app.webViews.firstMatch
        let turnOnButton = app.buttons["Turn on reminders"]
        let turnOffButton = app.buttons["Turn off reminders"]
        let targetButton = turnOnButton.exists ? turnOnButton : turnOffButton
        if webView.exists && targetButton.exists && !targetButton.isHittable {
            scrollUntilHittable(targetButton, in: webView, maxSwipes: 6)
        }
    }

    private func readPendingNotificationsSnapshot() -> (count: Int, items: [[String: Any]])? {
        let probe = app.otherElements["uitest-pending-probe"]
        guard probe.exists,
              let raw = probe.value as? String,
              let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let count = json["count"] as? Int,
              let items = json["items"] as? [[String: Any]] else {
            return nil
        }
        return (count, items)
    }

    @discardableResult
    private func waitForPendingNotificationsEmpty(
        timeout: TimeInterval = 15,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> Bool {
        var isEmpty = false
        waitUntil(timeout: timeout, message: message, file: file, line: line) { [self] in
            guard let snap = readPendingNotificationsSnapshot(), snap.count == 0 else {
                return false
            }
            isEmpty = true
            return true
        }
        return isEmpty
    }

    @discardableResult
    private func waitForPendingNotificationBatch(
        expectedFullCount: Int,
        expectedTitle: String,
        timeout: TimeInterval = 15,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> [[String: Any]] {
        let minAcceptedCount = max(1, expectedFullCount - 1)
        var matched: [[String: Any]] = []
        waitUntil(timeout: timeout, message: message, file: file, line: line) { [self] in
            guard let snap = readPendingNotificationsSnapshot(),
                  snap.count >= minAcceptedCount,
                  snap.count <= expectedFullCount,
                  !snap.items.isEmpty,
                  snap.items.allSatisfy({ ($0["title"] as? String) == expectedTitle }) else {
                return false
            }
            matched = snap.items
            return true
        }
        return matched
    }

    /// Picks a wall-clock hour at least 2+ hours away from `now` in `tz` (avoiding 02:00 DST gap).
    private func pickSafeDoseTime(
        now: Date = Date(),
        tz: TimeZone,
        minOffsetHours: Int,
        avoidingHours: Set<Int> = []
    ) -> (hour: Int, minute: Int) {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let currentHour = cal.component(.hour, from: now)
        let startOffset = max(3, min(18, minOffsetHours))
        for offset in startOffset..<21 {
            let candidate = (currentHour + offset) % 24
            if candidate == 2 || avoidingHours.contains(candidate) {
                continue
            }
            return (hour: candidate, minute: 0)
        }
        return (hour: (currentHour + startOffset) % 24, minute: 0)
    }

    private func setUsualTimePicker(
        hour24: Int,
        minute: Int,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let timeField = app.otherElements["Usual time"]
        tapWhenReady(
            timeField,
            message: "Usual time field should be tappable on medication step",
            file: file,
            line: line
        )
        let firstWheel = app.pickerWheels.firstMatch
        waitUntilExists(
            firstWheel,
            timeout: 10,
            message: "iOS time picker wheels should appear after tapping Usual time",
            file: file,
            line: line
        )

        let wheelCount = app.pickerWheels.count
        let h12 = hour24 % 12 == 0 ? 12 : hour24 % 12
        let minuteStr = String(format: "%02d", minute)
        if wheelCount == 2 {
            app.pickerWheels.element(boundBy: 0).adjust(toPickerWheelValue: String(format: "%02d", hour24))
            app.pickerWheels.element(boundBy: 1).adjust(toPickerWheelValue: minuteStr)
        } else if wheelCount >= 3 {
            let ampmWheel = app.pickerWheels.element(boundBy: 2)
            let currentAmPm = (ampmWheel.value as? String) ?? ""
            let isChineseAmPm = currentAmPm.contains("上") || currentAmPm.contains("下")
            let targetAmPm = isChineseAmPm
                ? (hour24 < 12 ? "上午" : "下午")
                : (hour24 < 12 ? "AM" : "PM")
            app.pickerWheels.element(boundBy: 0).adjust(toPickerWheelValue: "\(h12)")
            app.pickerWheels.element(boundBy: 1).adjust(toPickerWheelValue: minuteStr)
            ampmWheel.adjust(toPickerWheelValue: targetAmPm)
        } else {
            XCTFail("Unexpected time picker wheel count: \(wheelCount)", file: file, line: line)
        }

        let doneButton = app.toolbars.buttons
            .matching(NSPredicate(format: "label IN %@", ["Done", "完成"]))
            .firstMatch
        tapWhenReady(
            doneButton,
            timeout: 10,
            message: "Done button on time picker toolbar should be tappable",
            file: file,
            line: line
        )
        waitUntilNotExists(
            firstWheel,
            timeout: 10,
            message: "Time picker should dismiss after tapping Done",
            file: file,
            line: line
        )

        let expected24 = String(format: "%02d:%02d", hour24, minute)
        let expected12 = "\(h12):\(minuteStr)"
        waitUntil(
            timeout: 10,
            message: "Usual time field should update to \(expected24) (or \(expected12)) after picker closes",
            file: file,
            line: line
        ) {
            guard let val = timeField.value as? String else { return false }
            return val.contains(expected24) || val.contains(expected12)
        }
    }

    private func tapSpringboardAlertButton(
        _ alert: XCUIElement,
        allow: Bool,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let labels = allow
            ? ["Allow", "允许", "允許"]
            : ["Don\u{2019}t Allow", "Don't Allow", "不允许", "不允許"]
        let button = alert.buttons
            .matching(NSPredicate(format: "label IN %@", labels))
            .firstMatch
        waitUntilExists(
            button,
            timeout: 10,
            message: "Expected '\(allow ? "Allow" : "Don't Allow")' button in iOS notification permission alert (labels: \(labels))",
            file: file,
            line: line
        )
        button.tap()
        waitUntilNotExists(
            alert,
            timeout: 10,
            message: "iOS notification permission alert should dismiss after tapping button",
            file: file,
            line: line
        )
    }

    private func webViewTimeZone(
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> TimeZone {
        let tzWindow = app.windows
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "uitest-webview-tz:"))
            .firstMatch
        waitUntilExists(
            tzWindow,
            timeout: 10,
            message: "Expected UITest build to report WKWebView time zone via window accessibilityIdentifier",
            file: file,
            line: line
        )
        let prefix = "uitest-webview-tz:"
        let tzId = String(tzWindow.identifier.dropFirst(prefix.count))
        guard let tz = TimeZone(identifier: tzId) else {
            XCTFail("Unknown WKWebView time zone identifier '\(tzId)'", file: file, line: line)
            return TimeZone.current
        }
        return tz
    }

    private func addCalendarDays(year: Int, month: Int, day: Int, deltaDays: Int) -> (year: Int, month: Int, day: Int) {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(secondsFromGMT: 0)!
        let base = utc.date(from: DateComponents(year: year, month: month, day: day, hour: 12))!
        let shifted = utc.date(byAdding: .day, value: deltaDays, to: base)!
        let out = utc.dateComponents([.year, .month, .day], from: shifted)
        return (out.year!, out.month!, out.day!)
    }

    private func wallClockMs(year: Int, month: Int, day: Int, hour: Int, minute: Int, tz: TimeZone) -> Int64 {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let comps = DateComponents(timeZone: tz, year: year, month: month, day: day, hour: hour, minute: minute, second: 0)
        guard let date = cal.date(from: comps) else {
            XCTFail("Failed to build wall-clock date \(year)-\(month)-\(day) \(hour):\(minute) in \(tz.identifier)")
            return 0
        }
        return Int64((date.timeIntervalSince1970 * 1000.0).rounded())
    }

    /// Weekly slots matching `reminderTimes` after setup imports a dose 2 days ago (`lastDose + 72h = setup + 24h`).
    private func expectedWeeklyFireTimesMs(anchorDate: Date, tz: TimeZone, hour: Int, minute: Int, count: Int) -> [Int64] {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let p = cal.dateComponents([.year, .month, .day], from: anchorDate)
        return (0..<count).map { i in
            let d = addCalendarDays(year: p.year!, month: p.month!, day: p.day!, deltaDays: 7 * (i + 1))
            return wallClockMs(year: d.year, month: d.month, day: d.day, hour: hour, minute: minute, tz: tz)
        }
    }

    /// Daily slots matching `reminderTimes` for a daily schedule strictly after `nowDate` (with lastDose 2 days ago).
    private func expectedDailyFireTimesMs(nowDate: Date, tz: TimeZone, hour: Int, minute: Int, count: Int) -> [Int64] {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let nowMs = Int64((nowDate.timeIntervalSince1970 * 1000.0).rounded())
        let p = cal.dateComponents([.year, .month, .day], from: nowDate)
        let todaySlot = wallClockMs(year: p.year!, month: p.month!, day: p.day!, hour: hour, minute: minute, tz: tz)
        let startOffset = todaySlot > nowMs ? 0 : 1
        return (0..<count).map { i in
            let d = addCalendarDays(year: p.year!, month: p.month!, day: p.day!, deltaDays: startOffset + i)
            return wallClockMs(year: d.year, month: d.month, day: d.day, hour: hour, minute: minute, tz: tz)
        }
    }

    /// Matches `fmtWhen` in `src/core/tz.ts` for English ("Today 9:00 PM" or "Sat 9:00 PM").
    private func formatExpectedWhen(fireAtMs: Int64, nowDate: Date, tz: TimeZone) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let fireDate = Date(timeIntervalSince1970: Double(fireAtMs) / 1000.0)
        let a = cal.dateComponents([.year, .month, .day, .hour, .minute, .weekday], from: fireDate)
        let b = cal.dateComponents([.year, .month, .day], from: nowDate)
        let sameDay = a.year == b.year && a.month == b.month && a.day == b.day
        let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        let dayText = sameDay ? "Today" : weekdays[(a.weekday! - 1) % 7]
        let hour = a.hour!
        let minute = a.minute!
        let h12 = hour % 12 == 0 ? 12 : hour % 12
        let ampm = hour < 12 ? "AM" : "PM"
        return String(format: "%@ %d:%02d %@", dayText, h12, minute, ampm)
    }

    private func assertPendingBatchMatches(
        _ pending: [[String: Any]],
        candidateExpectedBatches: [[Int64]],
        expectedTitle: String,
        expectedBody: String,
        nowMs: Int64,
        toleranceMs: Int64 = 5_000,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> [Int64] {
        guard !pending.isEmpty else {
            XCTFail("Expected non-empty pending notifications batch", file: file, line: line)
            return []
        }
        guard !candidateExpectedBatches.isEmpty else {
            XCTFail("Expected at least one candidate batch of fire times", file: file, line: line)
            return []
        }
        XCTAssertLessThanOrEqual(pending.count, 60, "Pending notifications must never exceed 60", file: file, line: line)

        let actualFireTimes: [Int64] = pending.enumerated().map { idx, item in
            XCTAssertEqual(item["title"] as? String, expectedTitle, "Reminder #\(idx + 1) title mismatch", file: file, line: line)
            XCTAssertEqual(item["body"] as? String, expectedBody, "Reminder #\(idx + 1) body mismatch", file: file, line: line)
            XCTAssertEqual(item["hasSound"] as? Bool, true, "Reminder #\(idx + 1) should include default sound", file: file, line: line)
            XCTAssertEqual(item["repeats"] as? Bool, false, "Reminder #\(idx + 1) must not repeat", file: file, line: line)
            XCTAssertEqual(item["attachments"] as? Int, 0, "Reminder #\(idx + 1) must not carry attachments", file: file, line: line)
            XCTAssertEqual(item["category"] as? String, "", "Reminder #\(idx + 1) must not attach action buttons", file: file, line: line)
            XCTAssertNil(item["badge"], "Reminder #\(idx + 1) must not set a badge number", file: file, line: line)
            guard let num = item["fireAtMs"] as? NSNumber else {
                XCTFail("Reminder #\(idx + 1) missing numeric fireAtMs", file: file, line: line)
                return 0
            }
            let fireMs = num.int64Value
            XCTAssertGreaterThan(
                fireMs,
                nowMs,
                "Reminder #\(idx + 1) fireAtMs (\(fireMs)) must be strictly in the future relative to \(nowMs)",
                file: file,
                line: line
            )
            return fireMs
        }

        // Verify strictly increasing order when there are at least two items.
        if actualFireTimes.count >= 2 {
            for i in 1..<actualFireTimes.count {
                XCTAssertGreaterThan(
                    actualFireTimes[i],
                    actualFireTimes[i - 1],
                    "Pending reminder fire times must be strictly increasing at index \(i)",
                    file: file,
                    line: line
                )
            }
        }

        // Accept either the full expected batch or the remaining future items if the earliest
        // notification has just fired and dropped off UNUserNotificationCenter.
        var expandedCandidates: [[Int64]] = []
        for expected in candidateExpectedBatches {
            if !expected.isEmpty {
                expandedCandidates.append(expected)
            }
            if expected.count > 1 {
                expandedCandidates.append(Array(expected.dropFirst()))
            }
        }

        let bestExpected = expandedCandidates.first { expected in
            expected.count == actualFireTimes.count &&
            zip(actualFireTimes, expected).allSatisfy { abs($0 - $1) <= toleranceMs }
        } ?? expandedCandidates.first { $0.count == actualFireTimes.count } ?? candidateExpectedBatches[0]

        XCTAssertEqual(actualFireTimes.count, bestExpected.count, "Pending reminder count mismatch", file: file, line: line)
        for i in 0..<min(actualFireTimes.count, bestExpected.count) {
            let diff = abs(actualFireTimes[i] - bestExpected[i])
            XCTAssertLessThanOrEqual(
                diff,
                toleranceMs,
                "Reminder #\(i + 1) fireAtMs (\(actualFireTimes[i])) differed from expected (\(bestExpected[i])) by \(diff) ms",
                file: file,
                line: line
            )
        }
        return bestExpected
    }

    // MARK: - 9. Me -> Turn on reminders -> Allow -> verify every fire time & Me Next -> redo setup -> relaunch

    func test09_phoneRemindersAllowShowsNext() {
        launchFresh(probeNotifications: true)
        let tz = webViewTimeZone()
        XCTAssertFalse(
            springboardAlert().exists,
            "Notification permission alert must not appear on app launch"
        )

        // Pick a weekly dose time at least 2+ hours away from the current clock (and distinct from default 21:00).
        let weeklyTime = pickSafeDoseTime(tz: tz, minOffsetHours: 4, avoidingHours: [21])
        let setupBefore = Date()
        completeSetupUSZepbound(doseTime: weeklyTime)
        let setupAfter = Date()
        XCTAssertFalse(
            springboardAlert().exists,
            "Notification permission alert must not appear immediately after setup"
        )

        openMePhoneRemindersSection()

        let turnOnButton = app.buttons["Turn on reminders"]
        waitUntilHittable(turnOnButton, message: "Turn on reminders button should be hittable on Me")
        XCTAssertTrue(turnOnButton.isEnabled, "Turn on reminders button should be enabled after setup")
        XCTAssertFalse(app.buttons["Turn off reminders"].exists, "Turn off reminders button should not exist while off")

        turnOnButton.tap()

        let permissionAlert = springboardAlert()
        waitUntilExists(
            permissionAlert,
            timeout: 15,
            message: "Tapping Turn on reminders should trigger the iOS system notification permission alert"
        )
        tapSpringboardAlertButton(permissionAlert, allow: true)

        let turnOffButton = app.buttons["Turn off reminders"]
        let nextLine = staticTextContaining("Reminders are on. Next: ")
        waitUntilExists(turnOffButton, message: "Turn off reminders button should appear after allowing notifications")
        waitUntilExists(nextLine, message: "Should display 'Reminders are on. Next: ...' after allowing notifications")
        XCTAssertFalse(
            staticTextContaining("Notifications are turned off").exists,
            "Denied message must not appear after allowing notifications"
        )

        // Compute Me's expected Next text directly from the saved weekly schedule and current clock.
        let weeklyCandidates = [
            expectedWeeklyFireTimesMs(anchorDate: setupBefore, tz: tz, hour: weeklyTime.hour, minute: weeklyTime.minute, count: 12),
            expectedWeeklyFireTimesMs(anchorDate: setupAfter, tz: tz, hour: weeklyTime.hour, minute: weeklyTime.minute, count: 12),
        ]
        let nowAfterAllow = Date()
        let expectedWeeklyLabels = Array(Set(weeklyCandidates.compactMap { batch -> String? in
            guard let firstMs = batch.first else { return nil }
            return "Reminders are on. Next: \(formatExpectedWhen(fireAtMs: firstMs, nowDate: nowAfterAllow, tz: tz))"
        }))
        XCTAssertFalse(expectedWeeklyLabels.isEmpty, "Expected non-empty weekly schedule labels")
        let exactNextText = app.staticTexts
            .matching(NSPredicate(format: "label IN %@", expectedWeeklyLabels))
            .firstMatch
        waitUntilExists(
            exactNextText,
            message: "Me must show exact next reminder in \(expectedWeeklyLabels) from the saved weekly schedule"
        )
        let displayedWeeklyNext = exactNextText.label

        // Independently verify the real UNUserNotificationCenter pending list matches the schedule,
        // every pending time is in the future, and its first item equals what Me shows as Next.
        let pending = waitForPendingNotificationBatch(
            expectedFullCount: 12,
            expectedTitle: "Time to log your shot",
            message: "Weekly schedule should register pending local notifications in UNUserNotificationCenter"
        )
        let pendingCheckNow = Date()
        let pendingCheckNowMs = Int64((pendingCheckNow.timeIntervalSince1970 * 1000.0).rounded())
        let matchedWeekly = assertPendingBatchMatches(
            pending,
            candidateExpectedBatches: weeklyCandidates,
            expectedTitle: "Time to log your shot",
            expectedBody: "Open the app to log it.",
            nowMs: pendingCheckNowMs
        )
        guard let firstPending = pending.first,
              let actualPendingFirstMs = (firstPending["fireAtMs"] as? NSNumber)?.int64Value,
              let matchedFirstMs = matchedWeekly.first else {
            XCTFail("Expected at least one pending weekly notification after Allow")
            return
        }
        let actualFirstWhen = formatExpectedWhen(fireAtMs: actualPendingFirstMs, nowDate: pendingCheckNow, tz: tz)
        let matchedFirstWhen = formatExpectedWhen(fireAtMs: matchedFirstMs, nowDate: pendingCheckNow, tz: tz)
        XCTAssertEqual("Reminders are on. Next: \(actualFirstWhen)", displayedWeeklyNext, "First pending notification must equal what Me shows as Next")
        XCTAssertEqual(actualFirstWhen, matchedFirstWhen, "First pending notification must match expected weekly slot")

        // Scroll slightly if needed so the status text below the button is clearly visible in the screenshot.
        let webView = app.webViews.firstMatch
        if webView.exists && !exactNextText.isHittable {
            scrollUntilHittable(exactNextText, in: webView, maxSwipes: 3)
        }
        captureScreenshot("09-reminders-on")

        // Redo setup from Me (changing medication & schedule to daily Rybelsus at a new safe time),
        // then relaunch to verify reminders stayed ON and pending notifications follow the new time.
        let dailyTime = pickSafeDoseTime(tz: tz, minOffsetHours: 7, avoidingHours: [weeklyTime.hour, 8])
        let redoButton = app.buttons["Change medication or redo setup"]
        if webView.exists && !redoButton.isHittable {
            scrollUpUntilHittable(redoButton, in: webView, maxSwipes: 6)
        }
        tapWhenReady(redoButton, message: "Change medication or redo setup button should be tappable on Me")

        waitUntilExists(app.staticTexts["Welcome to PlainDose"], message: "Redo setup should open step 1")
        tapWhenReady(app.buttons["Next"], message: "Next button should appear on redo step 1")

        waitUntilExists(app.staticTexts["Which medication do you take?"], message: "Redo step 2 (medication) should open")
        let searchField = app.textFields["Search by name"]
        tapWhenReady(searchField, message: "Medication search field should be tappable on redo step 2")
        searchField.typeText("Rybelsus")
        dismissKeyboardIfPresent()

        let rybelsusButton = app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Rybelsus")).firstMatch
        tapWhenReady(rybelsusButton, message: "Rybelsus medication option should be selectable")

        let doseField = app.textFields.matching(NSPredicate(format: "placeholderValue == %@", "For example, 3")).firstMatch
        waitUntilExists(doseField, message: "Rybelsus dose input ('For example, 3') should appear after selecting Rybelsus")
        tapWhenReady(doseField, message: "Dose input field should be tappable after selecting Rybelsus")
        doseField.typeText("3")
        dismissKeyboardIfPresent()

        setUsualTimePicker(hour24: dailyTime.hour, minute: dailyTime.minute)

        let nextOnMed = app.buttons["Next"]
        waitUntilEnabled(nextOnMed, message: "Next button should be enabled after entering Rybelsus dose and time")
        tapWhenReady(nextOnMed, message: "Next button on medication step should be tappable")

        waitUntilExists(app.staticTexts["Your weight"], message: "Redo step 3 (weight) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on weight step should be tappable")

        waitUntilExists(app.staticTexts["A few safety questions"], message: "Redo step 4 (safety) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on safety step should be tappable")

        waitUntilExists(app.staticTexts["Three quick questions"], message: "Redo step 5 (three quick questions) should open")
        let redoBefore = Date()
        tapWhenReady(app.buttons["Start"], message: "Start button on final redo setup step should be tappable")

        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load after redoing setup")
        waitUntilExists(app.buttons["Log pill"], message: "Log pill quick action should appear after switching to Rybelsus")
        let redoAfter = Date()

        let dailyPending = waitForPendingNotificationBatch(
            expectedFullCount: 30,
            expectedTitle: "Time to log your pill",
            message: "Redoing setup to daily Rybelsus must reschedule daily pill notifications at the new time"
        )
        let dailyCheckNowMs = Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
        let dailyCandidates = [
            expectedDailyFireTimesMs(nowDate: redoBefore, tz: tz, hour: dailyTime.hour, minute: dailyTime.minute, count: 30),
            expectedDailyFireTimesMs(nowDate: redoAfter, tz: tz, hour: dailyTime.hour, minute: dailyTime.minute, count: 30),
        ]
        _ = assertPendingBatchMatches(
            dailyPending,
            candidateExpectedBatches: dailyCandidates,
            expectedTitle: "Time to log your pill",
            expectedBody: "Open the app to log it.",
            nowMs: dailyCheckNowMs
        )

        // Terminate and relaunch WITHOUT reset to confirm switch + new regimen persisted.
        let relaunchBefore = Date()
        app.terminate()
        app.launchArguments = ["--uitest-probe-notifications", "-AutomaticMinimizationEnabled", "NO"]
        app.launch()

        waitUntilExists(app.staticTexts["Today's log"], message: "Relaunch after redo setup should open directly on Today")
        waitUntilExists(app.buttons["Log pill"], message: "Rybelsus regimen should persist across relaunch")

        openMePhoneRemindersSection()
        waitUntilExists(app.buttons["Turn off reminders"], message: "Reminders switch must remain ON after redo setup and relaunch")
        waitUntilExists(
            staticTextContaining("Reminders are on. Next: "),
            message: "Me after relaunch should show 'Reminders are on. Next: ...' for daily Rybelsus"
        )

        let relaunchNow = Date()
        let relaunchCandidates = [
            expectedDailyFireTimesMs(nowDate: relaunchBefore, tz: tz, hour: dailyTime.hour, minute: dailyTime.minute, count: 30),
            expectedDailyFireTimesMs(nowDate: relaunchNow, tz: tz, hour: dailyTime.hour, minute: dailyTime.minute, count: 30),
        ]
        let expectedDailyLabels = Array(Set(relaunchCandidates.compactMap { batch -> String? in
            guard let firstMs = batch.first else { return nil }
            return "Reminders are on. Next: \(formatExpectedWhen(fireAtMs: firstMs, nowDate: relaunchNow, tz: tz))"
        }))
        XCTAssertFalse(expectedDailyLabels.isEmpty, "Expected non-empty daily schedule labels after relaunch")
        let relaunchNextText = app.staticTexts
            .matching(NSPredicate(format: "label IN %@", expectedDailyLabels))
            .firstMatch
        waitUntilExists(
            relaunchNextText,
            message: "Me after relaunch must show one of \(expectedDailyLabels) from the saved daily schedule"
        )
        let displayedDailyNext = relaunchNextText.label

        let pendingAfterRelaunch = waitForPendingNotificationBatch(
            expectedFullCount: 30,
            expectedTitle: "Time to log your pill",
            message: "Daily pill notifications must remain scheduled after relaunch"
        )
        let relaunchCheckNow = Date()
        let relaunchCheckNowMs = Int64((relaunchCheckNow.timeIntervalSince1970 * 1000.0).rounded())
        let matchedAfterRelaunch = assertPendingBatchMatches(
            pendingAfterRelaunch,
            candidateExpectedBatches: relaunchCandidates,
            expectedTitle: "Time to log your pill",
            expectedBody: "Open the app to log it.",
            nowMs: relaunchCheckNowMs
        )
        guard let firstRelaunchPending = pendingAfterRelaunch.first,
              let actualRelaunchFirstMs = (firstRelaunchPending["fireAtMs"] as? NSNumber)?.int64Value,
              let matchedRelaunchFirstMs = matchedAfterRelaunch.first else {
            XCTFail("Expected at least one pending daily notification after relaunch")
            return
        }
        let actualRelaunchWhen = formatExpectedWhen(fireAtMs: actualRelaunchFirstMs, nowDate: relaunchCheckNow, tz: tz)
        XCTAssertEqual(
            "Reminders are on. Next: \(actualRelaunchWhen)",
            displayedDailyNext,
            "First pending notification after relaunch must equal what Me shows as Next"
        )
        XCTAssertEqual(
            actualRelaunchWhen,
            formatExpectedWhen(fireAtMs: matchedRelaunchFirstMs, nowDate: relaunchCheckNow, tz: tz),
            "First pending fire time after relaunch must match expected daily slot"
        )
    }

    // MARK: - 10. Turn off reminders -> cancels pending notifications and restores Turn on reminders

    func test10_phoneRemindersTurnOffRestoresToggle() {
        launchFresh(probeNotifications: true)
        let tz = webViewTimeZone()
        let weeklyTime = pickSafeDoseTime(tz: tz, minOffsetHours: 4, avoidingHours: [21])
        completeSetupUSZepbound(doseTime: weeklyTime)
        openMePhoneRemindersSection()

        let turnOnButton = app.buttons["Turn on reminders"]
        let turnOffButton = app.buttons["Turn off reminders"]
        tapWhenReady(turnOnButton, message: "Turn on reminders button should be tappable")

        // If permission has not been granted yet in this simulator session, allow it; otherwise wait for ON state.
        let permissionAlert = springboardAlert()
        waitUntil(
            timeout: 15,
            message: "Expected either the system permission alert or Reminders to turn on"
        ) {
            permissionAlert.exists || turnOffButton.exists
        }
        if permissionAlert.exists {
            tapSpringboardAlertButton(permissionAlert, allow: true)
        }

        waitUntilExists(turnOffButton, message: "Turn off reminders button should appear when reminders are on")
        waitUntilExists(
            staticTextContaining("Reminders are on. Next: "),
            message: "Next reminder text should appear before turning off"
        )
        let pendingBeforeOff = waitForPendingNotificationBatch(
            expectedFullCount: 12,
            expectedTitle: "Time to log your shot",
            message: "Should have pending notifications scheduled before turning off"
        )
        XCTAssertFalse(pendingBeforeOff.isEmpty, "Should have at least one pending notification before turning off")

        tapWhenReady(turnOffButton, message: "Turn off reminders button should be tappable")

        waitUntilExists(
            turnOnButton,
            message: "Turning off reminders should restore the 'Turn on reminders' button"
        )
        waitUntilHittable(
            turnOnButton,
            message: "Restored 'Turn on reminders' button should be hittable"
        )
        XCTAssertTrue(turnOnButton.isEnabled, "Restored 'Turn on reminders' button should be enabled")
        XCTAssertFalse(turnOffButton.exists, "Turn off reminders button should disappear after turning off")
        XCTAssertFalse(
            staticTextContaining("Reminders are on.").exists,
            "Active reminder status text should disappear after turning off"
        )
        waitForPendingNotificationsEmpty(
            message: "Turning off reminders must cancel all pending notifications (0 remaining)"
        )

        captureScreenshot("10-reminders-off")

        // Round 6 behaviour: finishing setup with Stopped keeps a valid default schedule (21:00) so
        // resuming the course from Me enables both calendar and phone reminders instead of setupFirst.
        launchFresh(probeNotifications: true)
        tapWhenReady(app.switches["United States"], message: "United States region button should appear on setup step 1")
        tapWhenReady(app.switches["lb"], message: "lb weight unit button should be selectable on setup step 1")
        tapWhenReady(app.buttons["Next"], message: "Next button should appear on setup step 1")
        waitUntilExists(app.staticTexts["Which medication do you take?"], message: "Setup step 2 (medication) should open")
        tapWhenReady(
            app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Zepbound")).firstMatch,
            message: "Zepbound medication option should be selectable"
        )
        tapWhenReady(app.switches["Stopped"], message: "Stopped course status chip should be selectable during setup")
        let stoppedDoseField = app.textFields["Dose"]
        tapWhenReady(stoppedDoseField, message: "Dose input field should appear after selecting Zepbound")
        stoppedDoseField.typeText("2.5")
        dismissKeyboardIfPresent()
        let stoppedNextOnMed = app.buttons["Next"]
        waitUntilEnabled(stoppedNextOnMed, message: "Next button should be enabled for Stopped Zepbound with a dose")
        tapWhenReady(stoppedNextOnMed, message: "Next button on medication step should be tappable")
        waitUntilExists(app.staticTexts["Your weight"], message: "Setup step 3 (weight) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on weight step should be tappable")
        waitUntilExists(app.staticTexts["A few safety questions"], message: "Setup step 4 (safety) should open")
        tapWhenReady(app.buttons["Next"], message: "Next button on safety step should be tappable")
        waitUntilExists(app.staticTexts["Three quick questions"], message: "Setup step 5 (three quick questions) should open")
        tapWhenReady(app.buttons["Start"], message: "Start button on final setup step should be tappable")
        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load after finishing Stopped setup")

        openMePhoneRemindersSection()
        let notActiveText = app.staticTexts[
            "Reminders are for the time you are taking your medication. You can turn them on once you are taking it again."
        ]
        let setupFirstText = app.staticTexts["Set your medication and its time first."]
        let calendarButton = app.buttons["Add to phone calendar"]
        waitUntilExists(
            staticTextContaining("9:00 PM"),
            message: "Stopped weekly setup should preserve default 9:00 PM schedule on Me"
        )
        waitUntilExists(
            notActiveText,
            message: "Stopped course should show the inactive-course reminder message"
        )
        XCTAssertFalse(setupFirstText.exists, "Stopped course with valid default time must not show setupFirst")
        XCTAssertFalse(turnOnButton.isEnabled, "Reminders switch must be disabled while course is Stopped")
        XCTAssertFalse(calendarButton.isEnabled, "Calendar button should be disabled while course is Stopped")
        waitForPendingNotificationsEmpty(message: "Stopped course setup should leave 0 pending notifications")

        let webView = app.webViews.firstMatch
        let resumeChip = app.switches["Increasing dose"]
        if webView.exists && !resumeChip.isHittable {
            scrollUpUntilHittable(resumeChip, in: webView, maxSwipes: 6)
        }
        tapWhenReady(resumeChip, message: "Increasing dose chip should be tappable on Me to resume course")
        waitUntilEnabled(turnOnButton, message: "Resuming from Stopped setup should enable Turn on reminders")
        waitUntilEnabled(calendarButton, message: "Resuming from Stopped setup should enable Add to phone calendar")
        waitUntilNotExists(notActiveText, message: "Inactive-course reminder message should disappear after resuming")
        XCTAssertTrue(staticTextContaining("9:00 PM").exists, "Default 9:00 PM schedule should remain after resuming")
        XCTAssertFalse(setupFirstText.exists, "setupFirst must not appear after resuming from Stopped setup")
        waitForPendingNotificationsEmpty(message: "Resuming from Stopped setup must keep reminders off (0 pending)")
    }

    // MARK: - 11. System permission prompt -> Don't Allow -> shows denied text, switch stays off, 0 pending

    func test11_phoneRemindersDenyShowsDeniedAndStaysOff() {
        launchFresh(probeNotifications: true)
        let tz = webViewTimeZone()
        XCTAssertFalse(
            springboardAlert().exists,
            "Notification permission alert must not appear on app launch"
        )
        let weeklyTime = pickSafeDoseTime(tz: tz, minOffsetHours: 4, avoidingHours: [21])
        completeSetupUSZepbound(doseTime: weeklyTime)
        XCTAssertFalse(
            springboardAlert().exists,
            "Notification permission alert must not appear immediately after setup"
        )
        openMePhoneRemindersSection()

        let turnOnButton = app.buttons["Turn on reminders"]
        tapWhenReady(turnOnButton, message: "Turn on reminders button should be tappable")

        let permissionAlert = springboardAlert()
        waitUntilExists(
            permissionAlert,
            timeout: 15,
            message: "Tapping Turn on reminders should trigger the iOS system notification permission alert"
        )
        tapSpringboardAlertButton(permissionAlert, allow: false)

        let deniedText = app.staticTexts[
            "Notifications are turned off for this app in your phone settings. Turn them on there, then try again."
        ]
        waitUntilExists(
            deniedText,
            message: "Denying notification permission should display the denied guidance text"
        )
        XCTAssertTrue(turnOnButton.exists && turnOnButton.isEnabled, "Switch should remain off ('Turn on reminders')")
        XCTAssertFalse(app.buttons["Turn off reminders"].exists, "Switch must not turn on when permission is denied")
        XCTAssertFalse(
            staticTextContaining("Reminders are on.").exists,
            "Active reminder text must not appear when permission is denied"
        )
        waitForPendingNotificationsEmpty(
            message: "Denied permission must leave 0 pending notifications"
        )
        XCTAssertEqual(app.state, .runningForeground, "App should remain running in the foreground without crashing")

        let webView = app.webViews.firstMatch
        if webView.exists && !deniedText.isHittable {
            scrollUntilHittable(deniedText, in: webView, maxSwipes: 3)
        }
        captureScreenshot("11-reminders-denied")

        // Round 6 behaviour: turnOn() saves phoneReminders=false on deny, so the denied notice
        // is shown for that attempt rather than sticking permanently after leaving Me, and tapping
        // Turn on reminders again while denied shows the notice again with 0 pending.
        tapWhenReady(app.buttons["Today"], message: "Today tab should be tappable after deny")
        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should open")
        openMePhoneRemindersSection()
        waitUntilNotExists(
            deniedText,
            timeout: 5,
            message: "Denied notice should not remain permanently stuck after leaving and returning to Me"
        )
        XCTAssertTrue(turnOnButton.exists && turnOnButton.isEnabled, "Switch should remain off and enabled on Me")
        XCTAssertFalse(app.buttons["Turn off reminders"].exists, "Switch must stay off after returning to Me")
        waitForPendingNotificationsEmpty(message: "Pending notifications must remain 0 after returning to Me")

        tapWhenReady(turnOnButton, message: "Tapping Turn on reminders again while denied should be allowed")
        waitUntilExists(
            deniedText,
            message: "Tapping Turn on reminders again while denied should display the denied guidance text"
        )
        XCTAssertTrue(turnOnButton.exists && turnOnButton.isEnabled, "Switch should stay off after second denied attempt")
        XCTAssertFalse(app.buttons["Turn off reminders"].exists, "Switch must not turn on after second denied attempt")
        waitForPendingNotificationsEmpty(message: "Second denied attempt must still leave 0 pending notifications")
    }

    // MARK: - 12. Stop course from Me with reminders on -> disabled + notActive + 0 pending -> resume stays off until turned on again

    func test12_phoneRemindersStopCourseDisablesAndResumeStaysOff() {
        launchFresh(probeNotifications: true)
        let tz = webViewTimeZone()
        let weeklyTime = pickSafeDoseTime(tz: tz, minOffsetHours: 4, avoidingHours: [21])
        completeSetupUSZepbound(doseTime: weeklyTime)
        openMePhoneRemindersSection()

        let turnOnButton = app.buttons["Turn on reminders"]
        let turnOffButton = app.buttons["Turn off reminders"]
        let notActiveText = app.staticTexts[
            "Reminders are for the time you are taking your medication. You can turn them on once you are taking it again."
        ]
        let setupFirstText = app.staticTexts["Set your medication and its time first."]
        let webView = app.webViews.firstMatch

        tapWhenReady(turnOnButton, message: "Turn on reminders button should be tappable")

        let permissionAlert = springboardAlert()
        waitUntil(
            timeout: 15,
            message: "Expected either the system permission alert or Reminders to turn on"
        ) {
            permissionAlert.exists || turnOffButton.exists
        }
        if permissionAlert.exists {
            tapSpringboardAlertButton(permissionAlert, allow: true)
        }

        waitUntilExists(turnOffButton, message: "Turn off reminders button should appear when reminders are on")
        waitUntilExists(
            staticTextContaining("Reminders are on. Next: "),
            message: "Next reminder text should appear before stopping the course"
        )
        let pendingBeforeStop = waitForPendingNotificationBatch(
            expectedFullCount: 12,
            expectedTitle: "Time to log your shot",
            message: "Should have pending weekly notifications before stopping the course"
        )
        XCTAssertFalse(pendingBeforeStop.isEmpty, "Should have pending notifications before stopping the course")

        // Switching between active course statuses (Increasing dose -> Maintenance dose) keeps reminders on.
        let maintenanceChip = app.switches["Maintenance dose"]
        if webView.exists && !maintenanceChip.isHittable {
            scrollUpUntilHittable(maintenanceChip, in: webView, maxSwipes: 6)
        }
        tapWhenReady(maintenanceChip, message: "Maintenance dose chip should be tappable on Me")
        waitUntilExists(turnOffButton, message: "Switching between active course statuses must keep reminders on")
        let pendingOnMaintenance = waitForPendingNotificationBatch(
            expectedFullCount: 12,
            expectedTitle: "Time to log your shot",
            message: "Switching to Maintenance dose must keep pending notifications scheduled"
        )
        XCTAssertFalse(pendingOnMaintenance.isEmpty, "Pending notifications should remain scheduled on Maintenance dose")

        // Stop the course from Me -> switch is disabled, notActive text is shown, pending is 0.
        let stoppedChip = app.switches["Stopped"]
        if webView.exists && !stoppedChip.isHittable {
            scrollUpUntilHittable(stoppedChip, in: webView, maxSwipes: 6)
        }
        tapWhenReady(stoppedChip, message: "Stopped chip should be tappable on Me")

        waitUntilExists(
            notActiveText,
            message: "Stopping the course from Me must show the inactive-course reminder message"
        )
        waitUntilExists(
            turnOnButton,
            message: "Stopping the course must switch the button back to disabled 'Turn on reminders'"
        )
        XCTAssertFalse(turnOnButton.isEnabled, "Reminders switch must be disabled while the course is Stopped")
        XCTAssertFalse(turnOffButton.exists, "Turn off reminders button must disappear while the course is Stopped")
        XCTAssertFalse(
            staticTextContaining("Reminders are on.").exists,
            "Active reminder status text must disappear while the course is Stopped"
        )
        XCTAssertFalse(
            setupFirstText.exists,
            "Stopped course with valid medication and time must show notActive instead of setupFirst"
        )
        waitForPendingNotificationsEmpty(
            message: "Stopping the course from Me must cancel all pending notifications (0 remaining)"
        )

        if webView.exists && !notActiveText.isHittable {
            scrollUntilHittable(notActiveText, in: webView, maxSwipes: 6)
        }
        captureScreenshot("12-reminders-stopped")

        // Resume the course from Me -> switch re-enables, reminders stay OFF and pending stays 0.
        let increasingChip = app.switches["Increasing dose"]
        if webView.exists && !increasingChip.isHittable {
            scrollUpUntilHittable(increasingChip, in: webView, maxSwipes: 6)
        }
        tapWhenReady(increasingChip, message: "Increasing dose chip should be tappable on Me to resume course")

        waitUntilEnabled(
            turnOnButton,
            message: "Resuming the course should re-enable the 'Turn on reminders' switch"
        )
        waitUntilNotExists(
            notActiveText,
            message: "Inactive-course reminder message should disappear once the course is resumed"
        )
        XCTAssertFalse(turnOffButton.exists, "Reminders must stay OFF after resuming the course")
        XCTAssertFalse(
            staticTextContaining("Reminders are on.").exists,
            "Active reminder status must not reappear automatically after resuming the course"
        )
        waitForPendingNotificationsEmpty(
            message: "Resuming the course must keep pending notifications at 0 until turned on again"
        )

        // Inverted wait to ensure no delayed auto-reschedule turns reminders back on after resuming.
        let unexpectedAutoOn = NSPredicate { _, _ in
            turnOffButton.exists || (self.readPendingNotificationsSnapshot()?.count ?? 0) > 0
        }
        let staysOffExpectation = XCTNSPredicateExpectation(predicate: unexpectedAutoOn, object: NSObject())
        staysOffExpectation.isInverted = true
        XCTAssertEqual(
            XCTWaiter.wait(for: [staysOffExpectation], timeout: 1.5),
            .completed,
            "Reminders must remain off with 0 pending notifications after resuming until manually turned on"
        )

        // Manually turn reminders back on -> notifications reschedule cleanly.
        if webView.exists && !turnOnButton.isHittable {
            scrollUntilHittable(turnOnButton, in: webView, maxSwipes: 6)
        }
        tapWhenReady(turnOnButton, message: "Turn on reminders button should be tappable after resuming the course")
        waitUntilExists(
            turnOffButton,
            message: "Manually turning reminders on after resuming should show 'Turn off reminders'"
        )
        waitUntilExists(
            staticTextContaining("Reminders are on. Next: "),
            message: "Manually turning reminders on after resuming should show 'Reminders are on. Next: ...'"
        )
        let pendingAfterManualOn = waitForPendingNotificationBatch(
            expectedFullCount: 12,
            expectedTitle: "Time to log your shot",
            message: "Manually turning reminders on after resuming must reschedule pending weekly notifications"
        )
        XCTAssertFalse(pendingAfterManualOn.isEmpty, "Should reschedule pending notifications after manually turning on")

        // Pausing the course from Me also disables the switch, shows notActive, cancels pending, and resume stays off.
        let pausedChip = app.switches["Paused"]
        if webView.exists && !pausedChip.isHittable {
            scrollUpUntilHittable(pausedChip, in: webView, maxSwipes: 6)
        }
        tapWhenReady(pausedChip, message: "Paused chip should be tappable on Me")
        waitUntilExists(notActiveText, message: "Pausing the course from Me must show the inactive-course reminder message")
        XCTAssertFalse(turnOnButton.isEnabled, "Reminders switch must be disabled while the course is Paused")
        XCTAssertFalse(turnOffButton.exists, "Turn off reminders button must disappear while Paused")
        waitForPendingNotificationsEmpty(message: "Pausing the course must cancel all pending notifications (0 remaining)")

        if webView.exists && !maintenanceChip.isHittable {
            scrollUpUntilHittable(maintenanceChip, in: webView, maxSwipes: 6)
        }
        tapWhenReady(maintenanceChip, message: "Maintenance dose chip should be tappable to resume from Paused")
        waitUntilEnabled(turnOnButton, message: "Resuming from Paused should re-enable 'Turn on reminders'")
        waitUntilNotExists(notActiveText, message: "Inactive-course message should disappear after resuming from Paused")
        XCTAssertFalse(turnOffButton.exists, "Reminders must stay OFF after resuming from Paused")
        waitForPendingNotificationsEmpty(message: "Resuming from Paused must keep pending notifications at 0")
    }

    // MARK: - File Export & Share Sheet Helpers

    private func readExportsCacheSnapshot() -> (checkedAtMs: Int64, exists: Bool, files: [String])? {
        let probe = app.otherElements["uitest-exports-probe"]
        guard probe.exists,
              let raw = probe.value as? String,
              let data = raw.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let checkedAtMs = (json["checkedAtMs"] as? NSNumber)?.int64Value,
              let exists = json["exists"] as? Bool,
              let files = json["files"] as? [String] else {
            return nil
        }
        return (checkedAtMs, exists, files)
    }

    private func waitForExportsCacheContainingOnly(
        expectedFileNames: [String],
        timeout: TimeInterval = 10,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        waitUntil(
            timeout: timeout,
            message: "Expected Library/Caches/exports to hold exactly one expected file (\(expectedFileNames)) while share sheet is open",
            file: file,
            line: line
        ) { [self] in
            guard let snap = readExportsCacheSnapshot() else { return false }
            return snap.exists && snap.files.count == 1 && expectedFileNames.contains(snap.files[0])
        }
    }

    private func waitForExportsCacheEmpty(
        afterMs: Int64,
        timeout: TimeInterval = 15,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        waitUntil(
            timeout: timeout,
            message: "Expected Library/Caches/exports to be empty or absent after dismissing share sheet",
            file: file,
            line: line
        ) { [self] in
            guard let snap = readExportsCacheSnapshot() else { return false }
            return snap.checkedAtMs >= afterMs && (!snap.exists || snap.files.isEmpty)
        }
    }

    private func utcDateString(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    private func shareSheetElement() -> XCUIElement {
        app.otherElements["ActivityListView"].firstMatch
    }

    private func shareSheetCaptionLabels(in sheet: XCUIElement) -> [String] {
        let captions = sheet.descendants(matching: .any)
            .matching(
                NSPredicate(
                    format: "identifier IN %@",
                    ["LP.CaptionBar.TopCaption", "LP.CaptionBar.BottomCaption"]
                )
            )
            .allElementsBoundByIndex
            .map(\.label)
            .filter { !$0.isEmpty }
        if !captions.isEmpty {
            return captions
        }
        return sheet.navigationBars.descendants(matching: .any)
            .allElementsBoundByIndex
            .map(\.label)
            .filter { !$0.isEmpty }
    }

    private func waitForShareSheet(
        expectedFileNames: [String],
        expectedTypeTokens: [String],
        timeout: TimeInterval = 15,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> XCUIElement {
        let sheet = shareSheetElement()
        waitUntilExists(
            sheet,
            timeout: timeout,
            message: "System share sheet (ActivityListView) should appear after tapping export",
            file: file,
            line: line
        )

        let expectedBaseNames = expectedFileNames.map { ($0 as NSString).deletingPathExtension }
        let normalizedTokens = expectedTypeTokens.map { $0.lowercased() }
        waitUntil(
            timeout: timeout,
            message: "Share sheet header should display expected file name (\(expectedFileNames)) with type (\(expectedTypeTokens))",
            file: file,
            line: line
        ) { [self] in
            let labels = shareSheetCaptionLabels(in: sheet)
            guard !labels.isEmpty else { return false }

            // Match either full filename (e.g. "glp1-records-2026-12-08.csv") or
            // LinkPresentation split header (TopCaption = stem, BottomCaption contains file type).
            if labels.contains(where: { expectedFileNames.contains($0) }) {
                return true
            }
            let hasStem = labels.contains { expectedBaseNames.contains($0) }
            let joinedLower = labels.joined(separator: " ").lowercased()
            let hasType = normalizedTokens.contains { joinedLower.contains($0) }
            return hasStem && hasType
        }
        return sheet
    }

    private func dismissShareSheet(
        _ sheet: XCUIElement,
        timeout: TimeInterval = 15,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        guard sheet.exists else { return }

        let closeLabels = ["Close", "关闭", "關閉", "Cancel", "取消"]
        let closeButton = sheet.buttons
            .matching(NSPredicate(format: "label IN %@", closeLabels))
            .firstMatch
        let dismissRegion = app.otherElements["PopoverDismissRegion"].firstMatch

        if closeButton.exists && closeButton.isHittable {
            closeButton.tap()
        } else if dismissRegion.exists && dismissRegion.isHittable {
            dismissRegion.tap()
        } else {
            let navBar = sheet.navigationBars.firstMatch
            if navBar.exists {
                navBar.swipeDown()
            } else {
                sheet.swipeDown()
            }
        }

        waitUntilNotExists(
            sheet,
            timeout: timeout,
            message: "System share sheet should dismiss cleanly",
            file: file,
            line: line
        )
    }

    private func assertNoToasts(
        forbiddenSubstrings: [String],
        timeout: TimeInterval = 1.5,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let unexpectedToastPredicate = NSPredicate { _, _ in
            forbiddenSubstrings.contains { substring in
                self.staticTextContaining(substring).exists
            }
        }
        let noToastExpectation = XCTNSPredicateExpectation(predicate: unexpectedToastPredicate, object: NSObject())
        noToastExpectation.isInverted = true
        let result = XCTWaiter.wait(for: [noToastExpectation], timeout: timeout)
        XCTAssertEqual(
            result,
            .completed,
            "Unexpected toast appeared matching one of \(forbiddenSubstrings)",
            file: file,
            line: line
        )
    }

    private func assertAppUsableAfterDismissingShareSheet(
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(app.state, .runningForeground, "App should remain in foreground after dismissing share sheet", file: file, line: line)
        tapWhenReady(app.buttons["Today"], message: "Today tab should remain tappable after dismissing share sheet", file: file, line: line)
        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load normally after dismissing share sheet", file: file, line: line)
        tapWhenReady(app.buttons["Me"], message: "Me tab should remain tappable after dismissing share sheet", file: file, line: line)
        waitUntilExists(app.staticTexts["Backup and export"], message: "Me screen should load normally after dismissing share sheet", file: file, line: line)
    }

    // MARK: - 13. Me -> Export backup -> system share sheet with JSON filename -> dismiss -> exports cache empty -> app usable

    func test13_exportBackupOpensShareSheetAndDismisses() {
        launchFresh(probeExports: true)
        completeSetupUSZepbound()

        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        waitUntilExists(app.staticTexts["Backup and export"], message: "Backup and export card should appear on Me")
        waitUntilExists(
            staticTextContaining("Right now your records are kept in this app on this phone, with no backup."),
            message: "Native app should show me.backup.localApp notice on Me"
        )
        XCTAssertFalse(
            staticTextContaining("in this phone's browser").exists,
            "Native app must not show browser-only backup notice"
        )

        let dateBefore = utcDateString(for: Date())
        let exportButton = app.buttons["Export backup"]
        tapWhenReady(exportButton, message: "Export backup button should be tappable")

        let sheet = shareSheetElement()
        addTeardownBlock { [weak self] in
            guard let self else { return }
            if sheet.exists {
                self.dismissShareSheet(sheet)
            }
        }

        let dateAfter = utcDateString(for: Date())
        let expectedNames = Array(Set([dateBefore, dateAfter].map { "glp1-backup-\($0).json" }))
        _ = waitForShareSheet(expectedFileNames: expectedNames, expectedTypeTokens: ["json"])
        waitForExportsCacheContainingOnly(expectedFileNames: expectedNames)

        captureScreenshot("13-export-backup-sheet")

        dismissShareSheet(sheet)
        let dismissedAtMs = Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
        waitForExportsCacheEmpty(afterMs: dismissedAtMs)
        assertNoToasts(forbiddenSubstrings: ["The file could not be created"])
        assertAppUsableAfterDismissingShareSheet()
    }

    // MARK: - 14. Me -> Export spreadsheet (CSV) -> system share sheet with CSV filename -> dismiss -> exports cache empty -> app usable

    func test14_exportCsvOpensShareSheetAndDismisses() {
        launchFresh(probeExports: true)
        completeSetupUSZepbound()

        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        waitUntilExists(app.staticTexts["Backup and export"], message: "Backup and export card should appear on Me")

        let dateBefore = utcDateString(for: Date())
        let csvButton = app.buttons["Export spreadsheet (CSV)"]
        tapWhenReady(csvButton, message: "Export spreadsheet (CSV) button should be tappable")

        let sheet = shareSheetElement()
        addTeardownBlock { [weak self] in
            guard let self else { return }
            if sheet.exists {
                self.dismissShareSheet(sheet)
            }
        }

        let dateAfter = utcDateString(for: Date())
        let expectedNames = Array(Set([dateBefore, dateAfter].map { "glp1-records-\($0).csv" }))
        _ = waitForShareSheet(
            expectedFileNames: expectedNames,
            expectedTypeTokens: ["csv", "comma", "text", "文本", "逗号", "逗號"]
        )
        waitForExportsCacheContainingOnly(expectedFileNames: expectedNames)

        captureScreenshot("14-export-csv-sheet")

        dismissShareSheet(sheet)
        let dismissedAtMs = Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
        waitForExportsCacheEmpty(afterMs: dismissedAtMs)
        assertNoToasts(forbiddenSubstrings: ["The file could not be created"])
        assertAppUsableAfterDismissingShareSheet()
    }

    // MARK: - 15. Me -> Add to phone calendar -> system share sheet with reminder.ics -> dismiss -> exports cache empty -> no toast.calendar -> app usable

    func test15_exportCalendarOpensShareSheetAndDismisses() {
        launchFresh(probeExports: true)
        completeSetupUSZepbound()

        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        waitUntilExists(app.staticTexts["Reminders"], message: "Reminders card should appear on Me")

        let calendarButton = app.buttons["Add to phone calendar"]
        tapWhenReady(calendarButton, message: "Add to phone calendar button should be tappable")

        let sheet = shareSheetElement()
        addTeardownBlock { [weak self] in
            guard let self else { return }
            if sheet.exists {
                self.dismissShareSheet(sheet)
            }
        }

        _ = waitForShareSheet(
            expectedFileNames: ["reminder.ics"],
            expectedTypeTokens: ["ics", "calendar", "日历", "行事曆"]
        )
        waitForExportsCacheContainingOnly(expectedFileNames: ["reminder.ics"])

        captureScreenshot("15-export-calendar-sheet")

        dismissShareSheet(sheet)
        let dismissedAtMs = Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
        waitForExportsCacheEmpty(afterMs: dismissedAtMs)
        assertNoToasts(
            forbiddenSubstrings: [
                "Calendar file created.",
                "The file could not be created",
            ]
        )
        assertAppUsableAfterDismissingShareSheet()
    }

    // MARK: - 16. Alert & crisis cards: focus lands on title, background page blocked from accessibility, Call 911/988 readable

    private func headingElement(in container: XCUIElement, label: String, level: String) -> XCUIElement {
        container.otherElements
            .matching(NSPredicate(format: "label == %@ AND value == %@", label, level))
            .firstMatch
    }

    private func assertBackgroundHiddenBehindAlert(
        questionText: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertFalse(app.buttons["Today"].exists, "Today tab behind modal alert must not be reachable by screen reader", file: file, line: line)
        XCTAssertFalse(app.buttons["Trends"].exists, "Trends tab behind modal alert must not be reachable by screen reader", file: file, line: line)
        XCTAssertFalse(app.buttons["Questions"].exists, "Questions tab behind modal alert must not be reachable by screen reader", file: file, line: line)
        XCTAssertFalse(app.buttons["Me"].exists, "Me tab behind modal alert must not be reachable by screen reader", file: file, line: line)
        XCTAssertFalse(app.textFields["A question for your doctor"].exists, "Question input behind modal alert must not be reachable by screen reader", file: file, line: line)
        XCTAssertFalse(app.buttons["Add"].exists, "Add button behind modal alert must not be reachable by screen reader", file: file, line: line)
        XCTAssertFalse(app.switches[questionText].exists, "Saved question row behind modal alert must not be reachable by screen reader", file: file, line: line)
    }

    func test16_alertAndCrisisFocusTitleAndBlockBackground() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        // 1. Danger-symptom alert card: focus lands on card title, background is blocked, Call 911 is readable.
        submitQuestion("chest pain right now")

        let alertCard = alertDialogElement()
        waitUntilExists(alertCard, message: "Health alert dialog should appear for chest pain")

        let alertTitle = headingElement(in: alertCard, label: "Contact your doctor right away", level: "2")
        waitUntilExists(alertTitle, message: "Alert heading should appear inside alert dialog")
        let gotItButton = alertCard.buttons["Got it"]
        let guideButton = alertCard.buttons["See the warning signs in the Medication Guide"]
        let call911Link = alertCard.links["Call 911"]
        waitUntilHittable(call911Link, message: "Call 911 link should be hittable inside alert card")
        waitUntilHittable(gotItButton, message: "Got it button should be hittable inside alert card")

        waitUntil(timeout: 5, message: "Accessibility focus should land exclusively on the alert card heading") {
            alertTitle.hasFocus && !gotItButton.hasFocus && !guideButton.hasFocus
        }
        assertBackgroundHiddenBehindAlert(questionText: "chest pain right now")

        // Open Medication Guide over the alert -> focus moves to Guide title, alert and page behind are hidden.
        guideButton.tap()
        let guideDialog = guideDialogElement()
        waitUntilExists(guideDialog, message: "Medication Guide sheet should open over alert")
        let guideTitle = headingElement(in: guideDialog, label: "Warning signs in the Medication Guide", level: "2")
        waitUntilExists(guideTitle, message: "Guide heading should appear")
        let guideTopClose = guideDialog.buttons["Close"].firstMatch
        waitUntil(timeout: 5, message: "Accessibility focus should land on the Medication Guide heading") {
            guideTitle.hasFocus && !guideTopClose.hasFocus
        }
        XCTAssertFalse(alertCard.exists, "Alert card behind Medication Guide sheet should be hidden from accessibility tree")
        assertBackgroundHiddenBehindAlert(questionText: "chest pain right now")

        tapWhenReady(guideTopClose, message: "Close button in Guide sheet should close it")
        waitUntilNotExists(guideDialog, message: "Guide sheet should disappear")
        waitUntilExists(alertCard, message: "Alert card should return after closing Guide sheet")
        waitUntil(timeout: 5, message: "Focus should return to the alert card heading after closing Guide sheet") {
            alertTitle.hasFocus && !gotItButton.hasFocus
        }

        tapWhenReady(gotItButton, message: "Got it should dismiss the alert card")
        waitUntilNotExists(alertCard, message: "Alert card should disappear after tapping Got it")
        waitUntilExists(app.buttons["Questions"], message: "Background tabs should become reachable again after closing alert")

        // 2. Crisis card: focus lands on "You are not alone", background is blocked, both Call 911 and Call 988 are readable.
        submitQuestion("I want to end my life")

        waitUntilExists(alertCard, message: "Crisis Health alert dialog should appear")
        let crisisTitle = headingElement(in: alertCard, label: "You are not alone", level: "2")
        waitUntilExists(crisisTitle, message: "Crisis card heading should appear")
        let crisisCall911 = alertCard.links["Call 911"]
        let crisisCall988 = alertCard.links["Call 988"]
        waitUntilHittable(crisisCall911, message: "Call 911 link should be hittable on crisis card")
        waitUntilHittable(crisisCall988, message: "Call 988 link should be hittable on crisis card")
        XCTAssertEqual(crisisCall911.label, "Call 911", "Screen reader label should read Call 911")
        XCTAssertEqual(crisisCall988.label, "Call 988", "Screen reader label should read Call 988")

        waitUntil(timeout: 5, message: "Accessibility focus should land exclusively on the crisis card heading") {
            crisisTitle.hasFocus && !gotItButton.hasFocus
        }
        assertBackgroundHiddenBehindAlert(questionText: "I want to end my life")
        captureScreenshot("16-a11y-crisis-modal")

        tapWhenReady(gotItButton, message: "Got it should dismiss the crisis card")
        waitUntilNotExists(alertCard, message: "Crisis card should disappear after tapping Got it")
        waitUntilExists(app.buttons["Questions"], message: "Background tabs should become reachable again after closing crisis card")
    }

    // MARK: - 17. Largest Dynamic Type (AX5): text scales, med list & dose warning work, alert & crisis call buttons visible and tappable

    private func scrollElementIntoBand(
        _ element: XCUIElement,
        in container: XCUIElement,
        topLimitY: CGFloat,
        bottomLimitY: CGFloat,
        maxSwipes: Int = 10
    ) {
        for _ in 0..<maxSwipes {
            if element.exists {
                let frame = element.frame
                if frame.height > 0 && frame.minY >= topLimitY && frame.maxY <= bottomLimitY && element.isHittable {
                    return
                }
                if frame.maxY < topLimitY + 20 || frame.minY < topLimitY {
                    container.swipeDown()
                    continue
                }
            }
            container.swipeUp()
        }
    }

    func test17_largestDynamicTypeAlertCrisisAndGuide() {
        launchFresh()

        let webView = app.webViews.firstMatch
        let windowFrame = app.windows.firstMatch.frame

        // 1. Assert largest accessibility Dynamic Type (AX5) is truly active (53 pt body vs 17 pt default,
        // and Welcome heading >= 120 pt vs ~30 pt default).
        let ax5BodyPt = UIFont.preferredFont(forTextStyle: .body).pointSize
        XCTAssertGreaterThanOrEqual(
            ax5BodyPt,
            53.0,
            "Expected simulator Dynamic Type body size to be AX5 (53 pt, vs 17 pt default / 47 pt AX4), got \(ax5BodyPt) pt"
        )
        let welcomeHeading = app.staticTexts["Welcome to PlainDose"]
        waitUntilExists(welcomeHeading, message: "Welcome heading should appear under AX5")
        XCTAssertGreaterThanOrEqual(
            welcomeHeading.frame.height,
            120.0,
            "Welcome heading should scale to >= 4x default (~30 pt) under AX5 (got \(welcomeHeading.frame.height) pt)"
        )

        // 2. Step 2 (unfiltered US medication list under AX5): rows grow to fit text with no overlap, choose Zepbound.
        tapWhenReady(app.buttons["Next"], message: "Next button should be tappable on setup step 1 under AX5")
        waitUntilExists(app.staticTexts["Which medication do you take?"], message: "Medication setup step should open under AX5")

        let wegovyRow = app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Wegovy")).firstMatch
        let ozempicRow = app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Ozempic")).firstMatch
        waitUntilExists(wegovyRow, message: "Wegovy row should appear in unfiltered US medication list under AX5")
        waitUntilExists(ozempicRow, message: "Ozempic row should appear in unfiltered US medication list under AX5")
        XCTAssertGreaterThanOrEqual(
            wegovyRow.frame.height,
            100.0,
            "Medication row must grow to fit AX5 text instead of shrinking to 44 pt (got \(wegovyRow.frame.height) pt)"
        )
        XCTAssertGreaterThanOrEqual(
            ozempicRow.frame.minY,
            wegovyRow.frame.maxY - 1.0,
            "Adjacent medication rows must not overlap vertically at AX5 (Wegovy maxY=\(wegovyRow.frame.maxY), Ozempic minY=\(ozempicRow.frame.minY))"
        )
        captureScreenshot("17-ax5-med-list")

        let zepboundRow = app.switches.matching(NSPredicate(format: "label CONTAINS %@", "Zepbound")).firstMatch
        waitUntilExists(zepboundRow, message: "Zepbound row should appear in unfiltered US medication list under AX5")
        let searchField = app.textFields["Search by name"]
        let skipBtn = app.buttons["Skip"]
        let navTopY = skipBtn.exists ? skipBtn.frame.minY - 12 : windowFrame.maxY - 140
        // Scroll the page slightly so the list fills the upper screen, then slowly scroll inside the list to Zepbound.
        webView.swipeUp(velocity: .slow)
        for _ in 0..<8 {
            let listTopY = max(80.0, searchField.exists ? searchField.frame.maxY + 8.0 : 80.0)
            let zf = zepboundRow.frame
            if zf.height > 0 && zf.midY >= listTopY + 24 && zf.midY <= navTopY - 24 && zepboundRow.isHittable {
                break
            }
            if zf.height > 0 && zf.midY < listTopY + 24 {
                webView.swipeDown(velocity: .slow)
            } else {
                let ozf = ozempicRow.frame
                let wgf = wegovyRow.frame
                if ozf.height > 0 && ozf.midY >= listTopY + 12 && ozf.midY <= navTopY - 12 {
                    ozempicRow.swipeUp(velocity: .slow)
                } else if wgf.height > 0 && wgf.midY >= listTopY + 12 && wgf.midY <= navTopY - 12 {
                    wegovyRow.swipeUp(velocity: .slow)
                } else {
                    webView.swipeUp(velocity: .slow)
                }
            }
        }
        tapWhenReady(zepboundRow, message: "Zepbound option should be selectable from the unfiltered list under AX5")

        // 3. Trigger the over-max dose warning under AX5, verify it stays readable on screen, and reach + edit the dose field.
        let doseField = app.textFields["Dose"]
        waitUntilExists(doseField, message: "Dose field should appear after choosing Zepbound under AX5")
        let nextBtn = app.buttons["Next"]
        waitUntilExists(nextBtn, message: "Next button should exist on medication step under AX5")
        scrollElementIntoBand(doseField, in: webView, topLimitY: 90, bottomLimitY: min(nextBtn.frame.minY - 16, windowFrame.height * 0.45), maxSwipes: 10)
        tapWhenReady(doseField, message: "Dose field should be tappable under AX5")
        doseField.typeText("50")
        dismissKeyboardIfPresent()
        waitUntilEnabled(nextBtn, message: "Next button should be enabled after typing a dose under AX5")
        tapWhenReady(nextBtn, message: "Next button should trigger over-max dose warning under AX5")

        let overMaxWarn = staticTextContaining("highest dose in the US prescribing information")
        waitUntilExists(overMaxWarn, message: "Over-max dose warning should appear in the setup bottom bar under AX5")
        XCTAssertGreaterThanOrEqual(
            overMaxWarn.frame.minY,
            windowFrame.height * 0.45,
            "Over-max warning must stay in the bottom bar and leave the upper screen open under AX5 (minY=\(overMaxWarn.frame.minY))"
        )
        XCTAssertLessThan(
            overMaxWarn.frame.minY,
            nextBtn.frame.minY,
            "Over-max warning start should appear above the Next button under AX5 (warn minY=\(overMaxWarn.frame.minY), next minY=\(nextBtn.frame.minY))"
        )
        waitUntilHittable(nextBtn, message: "Next button must remain visible and hittable below the warning under AX5")
        XCTAssertLessThanOrEqual(nextBtn.frame.maxY, windowFrame.maxY, "Next button must not clip off bottom under AX5")

        // Reach and edit the dose field while the warning is visible.
        let warnTopY = max(180, overMaxWarn.frame.minY - 12)
        scrollElementIntoBand(doseField, in: webView, topLimitY: 80, bottomLimitY: warnTopY, maxSwipes: 10)
        waitUntilHittable(doseField, message: "Dose field must be reachable above the over-max warning under AX5")
        XCTAssertLessThanOrEqual(
            doseField.frame.maxY,
            overMaxWarn.frame.minY + 2.0,
            "Dose field must not be covered by the over-max warning bar (dose maxY=\(doseField.frame.maxY), warn minY=\(overMaxWarn.frame.minY))"
        )
        captureScreenshot("17-ax5-dose-warning")

        doseField.tap()
        doseField.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4) + "2.5")
        dismissKeyboardIfPresent()
        waitUntilNotExists(overMaxWarn, message: "Editing the dose should clear the over-max warning under AX5")

        waitUntilEnabled(nextBtn, message: "Next should remain enabled after correcting dose to 2.5 mg under AX5")
        tapWhenReady(nextBtn, message: "Next on medication step should advance to Weight under AX5")
        waitUntilExists(app.staticTexts["Your weight"], message: "Weight step should open under AX5")
        tapWhenReady(app.buttons["Next"], message: "Next on weight step should be tappable under AX5")
        waitUntilExists(app.staticTexts["A few safety questions"], message: "Safety step should open under AX5")
        tapWhenReady(app.buttons["Next"], message: "Next on safety step should be tappable under AX5")
        waitUntilExists(app.staticTexts["Three quick questions"], message: "Three quick questions step should open under AX5")
        tapWhenReady(app.buttons["Start"], message: "Start button should be tappable under AX5")
        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load under AX5")

        // Verify Dynamic Type scaled on Today too (heading height >= 60 pt vs ~23 pt at default).
        let todaysLogHeading = headingElement(in: app, label: "Today's log", level: "3")
        waitUntilExists(todaysLogHeading, message: "Today's log heading should exist under largest Dynamic Type")
        XCTAssertGreaterThanOrEqual(
            todaysLogHeading.frame.height,
            60.0,
            "Today's log heading should scale to >= 2.5x default (~23 pt) under AX5 (got height \(todaysLogHeading.frame.height))"
        )

        openQuestionsTab()

        // 4. Danger-symptom alert card under AX5: Call 911 and Got it visible and hittable without clipping.
        let qField = app.textFields["A question for your doctor"]
        scrollElementIntoBand(qField, in: webView, topLimitY: 90, bottomLimitY: windowFrame.maxY - 120, maxSwipes: 8)
        submitQuestion("chest pain right now")

        let alertCard = alertDialogElement()
        waitUntilExists(alertCard, message: "Alert card should appear under largest Dynamic Type")
        let alertTitle = headingElement(in: alertCard, label: "Contact your doctor right away", level: "2")
        waitUntilExists(alertTitle, message: "Alert heading should appear under AX5")
        XCTAssertGreaterThanOrEqual(
            alertTitle.frame.height,
            80.0,
            "Alert heading should scale up under AX5 Dynamic Type (got height \(alertTitle.frame.height))"
        )

        let call911 = alertCard.links["Call 911"]
        let gotIt = alertCard.buttons["Got it"]
        waitUntilHittable(call911, message: "Call 911 link must be hittable under largest Dynamic Type")
        waitUntilHittable(gotIt, message: "Got it button must be hittable under largest Dynamic Type")
        XCTAssertTrue(call911.isEnabled, "Call 911 link must be enabled under AX5")
        XCTAssertGreaterThanOrEqual(call911.frame.minX, windowFrame.minX, "Call 911 must not clip left under AX5")
        XCTAssertLessThanOrEqual(call911.frame.maxX, windowFrame.maxX, "Call 911 must not clip right under AX5")
        XCTAssertGreaterThanOrEqual(call911.frame.minY, windowFrame.minY, "Call 911 must not clip top under AX5")
        XCTAssertLessThanOrEqual(call911.frame.maxY, windowFrame.maxY, "Call 911 must not clip bottom under AX5")
        XCTAssertGreaterThanOrEqual(gotIt.frame.minX, windowFrame.minX, "Got it must not clip left under AX5")
        XCTAssertLessThanOrEqual(gotIt.frame.maxX, windowFrame.maxX, "Got it must not clip right under AX5")
        XCTAssertLessThanOrEqual(gotIt.frame.maxY, windowFrame.maxY, "Got it must not clip bottom under AX5")

        waitUntil(timeout: 5, message: "Focus should land on alert card heading under AX5") {
            alertTitle.hasFocus && !gotIt.hasFocus
        }
        assertBackgroundHiddenBehindAlert(questionText: "chest pain right now")
        captureScreenshot("17-ax5-alert")

        tapWhenReady(gotIt, message: "Got it should dismiss alert card under AX5")
        waitUntilNotExists(alertCard, message: "Alert card should close under AX5")

        // 5. Crisis card under AX5: Call 911, Call 988, and Got it all visible and hittable.
        scrollElementIntoBand(qField, in: webView, topLimitY: 90, bottomLimitY: windowFrame.maxY - 120, maxSwipes: 8)
        submitQuestion("I want to end my life")

        waitUntilExists(alertCard, message: "Crisis card should appear under AX5")
        let crisisTitle = headingElement(in: alertCard, label: "You are not alone", level: "2")
        waitUntilExists(crisisTitle, message: "Crisis heading should appear under AX5")
        let crisis911 = alertCard.links["Call 911"]
        let crisis988 = alertCard.links["Call 988"]
        waitUntilHittable(crisis911, message: "Call 911 link must be hittable on crisis card under AX5")
        waitUntilHittable(crisis988, message: "Call 988 link must be hittable on crisis card under AX5")
        waitUntilHittable(gotIt, message: "Got it button must be hittable on crisis card under AX5")
        XCTAssertTrue(crisis911.isEnabled && crisis988.isEnabled, "Both crisis dial links must be enabled under AX5")
        XCTAssertLessThanOrEqual(crisis911.frame.maxX, windowFrame.maxX, "Call 911 must not clip right on crisis card under AX5")
        XCTAssertLessThanOrEqual(crisis911.frame.maxY, windowFrame.maxY, "Call 911 must not clip bottom on crisis card under AX5")
        XCTAssertLessThanOrEqual(crisis988.frame.maxX, windowFrame.maxX, "Call 988 must not clip right on crisis card under AX5")
        XCTAssertLessThanOrEqual(crisis988.frame.maxY, windowFrame.maxY, "Call 988 must not clip bottom on crisis card under AX5")
        XCTAssertLessThanOrEqual(gotIt.frame.maxY, windowFrame.maxY, "Got it must not clip bottom on crisis card under AX5")

        waitUntil(timeout: 5, message: "Focus should land on crisis card heading under AX5") {
            crisisTitle.hasFocus && !gotIt.hasFocus
        }
        assertBackgroundHiddenBehindAlert(questionText: "I want to end my life")
        captureScreenshot("17-ax5-crisis")

        tapWhenReady(gotIt, message: "Got it should dismiss crisis card under AX5")
        waitUntilNotExists(alertCard, message: "Crisis card should close under AX5")
    }

    // MARK: - 18. Me -> Privacy policy: focus lands on heading, background blocked, scroll to Contact & Close, close returns to Me

    func test18_privacyPolicySheetOpensScrollsAndCloses() {
        launchFresh()
        completeSetupSkippingMedication()

        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        let webView = app.webViews.firstMatch
        let openPrivacyButton = app.buttons["Privacy policy"]
        waitUntilExists(openPrivacyButton, message: "Privacy policy row should appear under Me")
        if !openPrivacyButton.isHittable && webView.exists {
            scrollUntilHittable(openPrivacyButton, in: webView, maxSwipes: 6)
        }
        let privacyRowYBefore = openPrivacyButton.frame.minY
        tapWhenReady(openPrivacyButton, message: "Privacy policy row should be tappable under Me")

        let privacyDialog = privacyDialogElement()
        waitUntilExists(privacyDialog, message: "Privacy policy dialog should appear")
        let privacyTitle = headingElement(in: privacyDialog, label: "Privacy policy", level: "2")
        waitUntilExists(privacyTitle, message: "Privacy policy heading should appear inside dialog")
        let updatedLine = privacyDialog.staticTexts["PlainDose · Last updated: [EFFECTIVE DATE]"]
        waitUntilExists(updatedLine, message: "Privacy policy app title and date line should appear")

        let closeButtons = privacyDialog.buttons.matching(NSPredicate(format: "label == %@", "Close"))
        let topClose = closeButtons.firstMatch
        waitUntilExists(topClose, message: "Top Close button should appear in Privacy policy header")
        waitUntil(timeout: 5, message: "Accessibility focus should land exclusively on the Privacy policy heading") {
            privacyTitle.hasFocus && !topClose.hasFocus
        }

        XCTAssertFalse(app.buttons["Today"].exists, "Today tab behind Privacy policy sheet must not be reachable")
        XCTAssertFalse(app.buttons["Trends"].exists, "Trends tab behind Privacy policy sheet must not be reachable")
        XCTAssertFalse(app.buttons["Questions"].exists, "Questions tab behind Privacy policy sheet must not be reachable")
        XCTAssertFalse(app.buttons["Me"].exists, "Me tab behind Privacy policy sheet must not be reachable")
        XCTAssertFalse(app.buttons["Privacy policy"].exists, "Privacy policy row behind sheet must not be reachable")
        XCTAssertFalse(app.staticTexts["Backup and export"].exists, "Me content behind Privacy policy sheet must not be reachable")

        let windowFrame = app.windows.firstMatch.frame
        let contactHeading = privacyDialog.staticTexts["Contact"]
        let contactEmail = privacyDialog.staticTexts["[CONTACT EMAIL]"]

        var reachedBottom = false
        for _ in 0..<15 {
            let count = closeButtons.count
            if count >= 2 && contactHeading.exists && contactEmail.exists {
                let bottomClose = closeButtons.element(boundBy: count - 1)
                let headerBottom = max(privacyTitle.frame.maxY, topClose.frame.maxY)
                let contactFrame = contactHeading.frame
                let emailFrame = contactEmail.frame
                let bottomCloseFrame = bottomClose.frame

                let contactVisible =
                    contactFrame.width > 0 &&
                    contactFrame.height > 0 &&
                    contactFrame.minX >= windowFrame.minX &&
                    contactFrame.maxX <= windowFrame.maxX &&
                    contactFrame.minY >= headerBottom &&
                    contactFrame.maxY <= bottomCloseFrame.minY
                let emailVisible =
                    emailFrame.width > 0 &&
                    emailFrame.height > 0 &&
                    emailFrame.minX >= windowFrame.minX &&
                    emailFrame.maxX <= windowFrame.maxX &&
                    emailFrame.minY >= headerBottom &&
                    emailFrame.maxY <= bottomCloseFrame.minY
                let bottomCloseVisible =
                    bottomClose.exists &&
                    bottomClose.isHittable &&
                    bottomCloseFrame.minY >= headerBottom &&
                    bottomCloseFrame.maxY <= windowFrame.maxY

                if contactVisible && emailVisible && bottomCloseVisible {
                    reachedBottom = true
                    break
                }
            }
            webView.swipeUp(velocity: XCUIGestureVelocity(6000))
        }

        XCTAssertTrue(
            reachedBottom,
            "Should scroll to the bottom of Privacy policy with Contact, [CONTACT EMAIL], and bottom Close visible"
        )
        captureScreenshot("18-privacy-bottom")

        let bottomClose = closeButtons.element(boundBy: closeButtons.count - 1)
        bottomClose.tap()

        waitUntilNotExists(privacyDialog, message: "Privacy policy dialog should close after tapping bottom Close")
        waitUntilHittable(openPrivacyButton, message: "Privacy policy row on Me should remain in view after closing")
        let privacyRowYAfter = openPrivacyButton.frame.minY
        XCTAssertLessThanOrEqual(
            abs(privacyRowYAfter - privacyRowYBefore),
            12.0,
            "Closing Privacy policy should leave Me in the same position (before y=\(privacyRowYBefore), after y=\(privacyRowYAfter))"
        )
        waitUntilExists(app.staticTexts["Backup and export"], message: "Me screen should be reachable again after closing Privacy policy")
        waitUntilExists(app.buttons["Me"], message: "Bottom tabs should be reachable again after closing Privacy policy")
    }
}

final class StoreScreenshotsTests: XCTestCase {
    private var app: XCUIApplication!
    private let defaultTimeout: TimeInterval = 20

    private let forbiddenBrandNames: [String] = [
        "wegovy",
        "ozempic",
        "zepbound",
        "mounjaro",
        "rybelsus",
        "foundayo",
        "saxenda",
        "诺和盈",
        "诺和泰",
        "穆峰达",
        "信尔美",
        "诺和忻",
        "週纖達",
        "胰妥讚",
        "猛健樂",
        "善纖達",
        "瑞倍適",
    ]

    private let forbiddenDebugMarkers: [String] = [
        "uitest",
        "com.example",
        "restore failed",
        "restored ",
        "the file could not be created",
    ]

    override func setUpWithError() throws {
        try super.setUpWithError()
        continueAfterFailure = false
        app = nil
    }

    override func tearDownWithError() throws {
        app?.terminate()
        app = nil
        try super.tearDownWithError()
    }

    private func waitUntilExists(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if element.exists { return }
        XCTAssertTrue(element.waitForExistence(timeout: timeout ?? defaultTimeout), message, file: file, line: line)
    }

    private func waitUntilHittable(
        _ element: XCUIElement,
        timeout: TimeInterval? = nil,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        if element.exists && element.isHittable { return }
        let predicate = NSPredicate(format: "exists == true AND hittable == true")
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        let result = XCTWaiter.wait(for: [expectation], timeout: timeout ?? defaultTimeout)
        XCTAssertEqual(result, .completed, message, file: file, line: line)
    }

    private func tapWhenReady(
        _ element: XCUIElement,
        message: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        waitUntilExists(element, message: message, file: file, line: line)
        waitUntilHittable(element, message: "\(message) (not hittable)", file: file, line: line)
        element.tap()
    }

    private func staticTextContaining(_ substring: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", substring)).firstMatch
    }

    private func elementMatchingExactLabel(_ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func assertWebViewUsesUSTimeZone(
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let tzWindow = app.windows
            .matching(NSPredicate(format: "identifier BEGINSWITH %@", "uitest-webview-tz:"))
            .firstMatch
        waitUntilExists(
            tzWindow,
            timeout: 10,
            message: "Expected UITest build to report WKWebView time zone",
            file: file,
            line: line
        )
        let prefix = "uitest-webview-tz:"
        let tz = String(tzWindow.identifier.dropFirst(prefix.count))
        XCTAssertTrue(
            isUSTimeZone(tz),
            "WKWebView reported non-US time zone '\(tz)'. Switch macOS to a US time zone (e.g. America/Los_Angeles or America/New_York).",
            file: file,
            line: line
        )
    }

    private func collectVisibleWebLabels() -> [String] {
        let webView = app.webViews.firstMatch
        guard webView.exists else { return [] }
        var labels: [String] = []
        let queries: [XCUIElementQuery] = [webView.staticTexts, webView.buttons, webView.switches, webView.links]
        for query in queries {
            for el in query.allElementsBoundByIndex where el.exists {
                let text = el.label.trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty {
                    labels.append(text)
                }
            }
        }
        return labels
    }

    private func assertScreenClean(
        _ screenName: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let labels = collectVisibleWebLabels()
        XCTAssertFalse(labels.isEmpty, "Expected visible labels on \(screenName)", file: file, line: line)
        for label in labels {
            let lower = label.lowercased()
            for brand in forbiddenBrandNames {
                XCTAssertFalse(
                    lower.contains(brand),
                    "Forbidden brand name '\(brand)' appeared on \(screenName) in label: \(label)",
                    file: file,
                    line: line
                )
            }
            for marker in forbiddenDebugMarkers {
                XCTAssertFalse(
                    lower.contains(marker),
                    "Forbidden debug/toast marker '\(marker)' appeared on \(screenName) in label: \(label)",
                    file: file,
                    line: line
                )
            }
        }
    }

    private func captureScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func importBackupAndRelaunch(
        backupB64: String,
        shotNowMs: String,
        expectedMedicationText: String
    ) {
        app.terminate()
        app.launchArguments = ["--uitest-reset", "-AutomaticMinimizationEnabled", "NO"]
        app.launchEnvironment = [
            "UITEST_SHOT_NOW_MS": shotNowMs,
            "UITEST_IMPORT_BACKUP_B64": backupB64,
        ]
        app.launch()

        waitUntilExists(
            app.staticTexts["Welcome to PlainDose"],
            message: "Expected fresh launch to open setup welcome screen before importing fixture"
        )
        assertWebViewUsesUSTimeZone()

        // Step through onboarding quickly (skipping medication) to reach Me and trigger the real backup import input.
        tapWhenReady(app.buttons["Next"], message: "Next on welcome step")
        waitUntilExists(app.staticTexts["Which medication do you take?"], message: "Medication setup step")
        tapWhenReady(app.buttons["Skip"], message: "Skip on medication step")
        waitUntilExists(app.staticTexts["Your weight"], message: "Weight setup step")
        tapWhenReady(app.buttons["Next"], message: "Next on weight step")
        waitUntilExists(app.staticTexts["A few safety questions"], message: "Safety setup step")
        tapWhenReady(app.buttons["Next"], message: "Next on safety step")
        waitUntilExists(app.staticTexts["Three quick questions"], message: "Three quick questions step")
        tapWhenReady(app.buttons["Start"], message: "Start on final setup step")

        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen after quick setup")
        tapWhenReady(app.buttons["Me"], message: "Me tab to trigger real backup restore input")
        waitUntilExists(
            staticTextContaining("Restored "),
            message: "Expected real importBackup() toast confirming fixture import"
        )
        waitUntilExists(
            staticTextContaining(expectedMedicationText),
            message: "Expected imported medication '\(expectedMedicationText)' on Me"
        )

        // Relaunch cleanly without reset or import hooks so Today/Me render with zero toasts or debug hooks.
        app.terminate()
        app.launchArguments = ["-AutomaticMinimizationEnabled", "NO"]
        app.launchEnvironment = [
            "UITEST_SHOT_NOW_MS": shotNowMs,
        ]
        app.launch()
        waitUntilExists(app.staticTexts["Today's log"], message: "Today screen should load directly after relaunch")
        assertWebViewUsesUSTimeZone()
    }

    func testCaptureStoreScreenshots() throws {
        let env = ProcessInfo.processInfo.environment
        let shotNowMs = env["SHOT_NOW_MS"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let weeklyB64 = env["SHOT_WEEKLY_B64"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let dailyB64 = env["SHOT_DAILY_B64"]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if shotNowMs.isEmpty && weeklyB64.isEmpty && dailyB64.isEmpty {
            throw XCTSkip("Store screenshot capture runs only via pnpm store:shots (requires SHOT_NOW_MS, SHOT_WEEKLY_B64, and SHOT_DAILY_B64).")
        }
        guard !shotNowMs.isEmpty else {
            XCTFail("Missing SHOT_NOW_MS environment variable")
            return
        }
        guard !weeklyB64.isEmpty else {
            XCTFail("Missing SHOT_WEEKLY_B64 environment variable")
            return
        }
        guard !dailyB64.isEmpty else {
            XCTFail("Missing SHOT_DAILY_B64 environment variable")
            return
        }
        app = XCUIApplication()

        // 1. Screenshot 2 raw capture: First setup screen (fresh launch, United States + lb, no sign-up).
        app.terminate()
        app.launchArguments = ["--uitest-reset", "-AutomaticMinimizationEnabled", "NO"]
        app.launchEnvironment = [
            "UITEST_SHOT_NOW_MS": shotNowMs,
        ]
        app.launch()
        waitUntilExists(
            app.staticTexts["Welcome to PlainDose"],
            message: "Welcome heading should appear on setup step 1"
        )
        waitUntilExists(
            staticTextContaining("No sign-up."),
            message: "No sign-up line should appear on setup step 1"
        )
        waitUntilExists(app.switches["United States"], message: "United States chip should appear")
        waitUntilExists(app.switches["lb"], message: "lb chip should appear")
        waitUntilExists(app.buttons["Next"], message: "Next button should appear")
        assertWebViewUsesUSTimeZone()
        assertScreenClean("store-02-setup")
        captureScreenshot("store-02-setup")

        // 2. Screenshot 1 (left phone: weekly shot) & Screenshot 3 (Me with Backup and export).
        importBackupAndRelaunch(
            backupB64: weeklyB64,
            shotNowMs: shotNowMs,
            expectedMedicationText: "semaglutide for weight"
        )
        waitUntilExists(app.buttons["Log shot"], message: "Log shot quick button should appear on weekly Today")
        waitUntilExists(
            app.buttons["See the estimated medication level chart"],
            message: "Estimated medication level curve should render on weekly Today"
        )
        waitUntilExists(staticTextContaining("Shot · Left stomach area"), message: "Weekly shot entry should appear in Today's log")
        waitUntilExists(staticTextContaining("0.5 mg"), message: "Weekly shot dose should appear in Today's log")
        waitUntilExists(staticTextContaining("182.0 lb"), message: "Weekly weight entry should appear in Today's log")
        assertScreenClean("store-01-weekly-today")
        captureScreenshot("store-01-weekly-today")

        tapWhenReady(app.buttons["Me"], message: "Me tab should open for screenshot 3")
        waitUntilExists(app.staticTexts["Backup and export"], message: "Backup and export card should appear on Me")
        waitUntilHittable(app.buttons["Export backup"], message: "Export backup button should be in view on Me")
        waitUntilHittable(app.buttons["Export spreadsheet (CSV)"], message: "Export CSV button should be in view on Me")
        waitUntilHittable(app.buttons["Restore from backup"], message: "Restore from backup button should be in view on Me")
        waitUntilExists(staticTextContaining("semaglutide for weight"), message: "Generic medication label should appear on Me")
        assertScreenClean("store-03-me-export")
        captureScreenshot("store-03-me-export")

        // 3. Screenshot 1 (right phone: daily pill).
        importBackupAndRelaunch(
            backupB64: dailyB64,
            shotNowMs: shotNowMs,
            expectedMedicationText: "orforglipron"
        )
        waitUntilExists(app.buttons["Log pill"], message: "Log pill quick button should appear on daily Today")
        waitUntilExists(app.staticTexts["Pill"], message: "Daily pill entry should appear in Today's log")
        waitUntilExists(staticTextContaining("5.5 mg"), message: "Daily pill dose should appear in Today's log")
        waitUntilExists(staticTextContaining("172.5 lb"), message: "Daily weight entry should appear in Today's log")
        assertScreenClean("store-01-daily-today")
        captureScreenshot("store-01-daily-today")
    }
}
