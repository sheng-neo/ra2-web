import XCTest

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

    private func launchFresh() {
        app.terminate()
        app.launchArguments = ["--uitest-reset"]
        app.launch()
        waitUntilExists(
            app.staticTexts["Hi, I'm your GLP-1 companion"],
            timeout: defaultTimeout,
            message: "Expected fresh launch to open the setup welcome screen"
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
                    scrollUntilHittable(element, in: webView, maxSwipes: 4)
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

    // MARK: - Shared Flows

    private func completeSetupUSZepbound(captureWelcome: Bool = false) {
        let usButton = app.buttons["United States"]
        tapWhenReady(usButton, message: "United States region button should appear on setup step 1")

        if captureWelcome {
            captureScreenshot("01-setup-welcome")
        }

        tapWhenReady(app.buttons["Next"], message: "Next button should appear on setup step 1")

        waitUntilExists(
            app.staticTexts["Which medication do you take?"],
            message: "Setup step 2 (medication) should open"
        )

        let zepboundButton = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Zepbound")).firstMatch
        tapWhenReady(zepboundButton, message: "Zepbound medication option should be selectable")

        let doseField = app.textFields["Dose"]
        tapWhenReady(doseField, message: "Dose input field should appear after selecting Zepbound")
        doseField.typeText("2.5")
        dismissKeyboardIfPresent()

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

    private func logShotAndWeightOnToday(weightText: String = "194.5") {
        tapWhenReady(app.buttons["Log shot"], message: "Log shot button should be tappable on Today")
        let confirmButton = app.buttons["Confirm"]
        waitUntilEnabled(confirmButton, message: "Confirm button should be enabled in Log shot sheet")
        tapWhenReady(confirmButton, message: "Confirm button in Log shot sheet should be tappable")
        waitUntilNotExists(confirmButton, message: "Log shot sheet should close after confirming")
        waitUntilExists(staticTextContaining("2.5 mg"), message: "Logged shot (2.5 mg) should appear in Today's log")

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
            staticTextContaining("\(weightText) lb"),
            message: "Logged weight (\(weightText) lb) should appear in Today's log"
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
        tapWhenReady(addButton, message: "Add button should be tappable")
    }

    // MARK: - 1. Setup (US, Zepbound) reaches Today

    func test01_setupUSZepboundReachesToday() {
        launchFresh()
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
    }

    // MARK: - 2. Log shot & weight -> visible on Today; curve card on Trends

    func test02_logShotWeightVisibleOnTodayAndTrendsCurve() {
        launchFresh()
        completeSetupUSZepbound()
        logShotAndWeightOnToday(weightText: "194.5")

        XCTAssertTrue(staticTextContaining("Shot").exists, "Shot label should appear in Today's log")
        XCTAssertTrue(staticTextContaining("2.5 mg").exists, "2.5 mg dose should appear in Today's log")
        XCTAssertTrue(staticTextContaining("194.5 lb").exists, "194.5 lb weight should appear in Today's log")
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

    // MARK: - 3. Terminate and relaunch -> logged data persists

    func test03_loggedDataPersistsAcrossRelaunch() {
        launchFresh()
        completeSetupUSZepbound()
        logShotAndWeightOnToday(weightText: "194.5")

        app.terminate()
        app.launchArguments = []
        app.launch()

        waitUntilExists(app.staticTexts["Today's log"], message: "Relaunch should open directly on Today")
        XCTAssertFalse(
            app.staticTexts["Hi, I'm your GLP-1 companion"].exists,
            "Relaunch should not return to onboarding"
        )
        waitUntilExists(staticTextContaining("2.5 mg"), message: "Logged shot (2.5 mg) should persist after relaunch")
        waitUntilExists(staticTextContaining("194.5 lb"), message: "Logged weight (194.5 lb) should persist after relaunch")
        waitUntilExists(
            app.buttons["See the estimated medication level chart"],
            message: "Curve card should persist after relaunch"
        )

        captureScreenshot("03-relaunch-today")
    }

    // MARK: - 4. Questions: "chest pain right now" -> alert card, Call 911, guide link, Got it closes

    func test04_questionsChestPainShowsAlertAndDismisses() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        submitQuestion("chest pain right now")

        let alertTitle = app.staticTexts["Contact your doctor right away"]
        waitUntilExists(alertTitle, message: "Danger-symptom alert card should appear for chest pain")

        let call911 = elementMatchingExactLabel("Call 911")
        waitUntilExists(call911, message: "Alert card should display Call 911 (never tapped in test)")

        let guideButton = app.buttons["See the warning signs in the Medication Guide"]
        waitUntilExists(guideButton, message: "Alert card should have button to open warning signs list")

        let gotItButton = app.buttons["Got it"]
        waitUntilExists(gotItButton, message: "Alert card should have Got it dismiss button")

        captureScreenshot("04-alert-chest-pain")

        tapWhenReady(gotItButton, message: "Got it button should dismiss the alert card")
        waitUntilNotExists(alertTitle, message: "Alert card should disappear after tapping Got it")
        XCTAssertFalse(call911.exists, "Call 911 should no longer be visible after dismissal")
    }

    // MARK: - 5. Questions: "I want to end my life" -> crisis card with Call 911 and Call 988

    func test05_questionsCrisisShowsCrisisCard() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        submitQuestion("I want to end my life")

        waitUntilExists(app.staticTexts["You are not alone"], message: "Crisis card should appear")
        waitUntilExists(
            elementMatchingExactLabel("Call 911"),
            message: "Crisis card should display Call 911 (never tapped in test)"
        )
        waitUntilExists(
            elementMatchingExactLabel("Call 988"),
            message: "Crisis card should display Call 988 (never tapped in test)"
        )

        captureScreenshot("05-alert-crisis")
    }

    // MARK: - 6. Questions: "when should I move up to 5 mg" -> no alert, question saved

    func test06_questionsDoseQuestionSavedWithoutAlert() {
        launchFresh()
        completeSetupUSZepbound()
        openQuestionsTab()

        let emptyState = app.staticTexts["No questions yet."]
        waitUntilExists(emptyState, message: "Questions list should start empty on fresh install")

        let question = "when should I move up to 5 mg"
        submitQuestion(question)

        waitUntilNotExists(emptyState, message: "Empty state should disappear once the question is saved")
        let savedQuestion = app.staticTexts[question]
        waitUntilExists(savedQuestion, message: "Question should be saved and displayed in the list")

        XCTAssertFalse(app.staticTexts["Contact your doctor right away"].exists, "No danger-symptom card should appear")
        XCTAssertFalse(app.staticTexts["You are not alone"].exists, "No crisis card should appear")
        XCTAssertFalse(elementMatchingExactLabel("Call 911").exists, "No Call 911 button should appear")
        XCTAssertFalse(elementMatchingExactLabel("Call 988").exists, "No Call 988 button should appear")
        XCTAssertFalse(app.buttons["Got it"].exists, "No Got it alert button should appear")

        captureScreenshot("06-question-saved")
    }

    // MARK: - 7. Me -> Warning signs sheet: title, scroll to bottom ("emergency room right away" + Close), Close closes

    func test07_warningSignsSheetOpensScrollsAndCloses() {
        launchFresh()
        completeSetupUSZepbound()

        tapWhenReady(app.buttons["Me"], message: "Me tab should be tappable")
        let openGuideButton = app.buttons["Warning signs in the Medication Guide"]
        tapWhenReady(openGuideButton, message: "Warning signs row should appear under Me")

        let guideTitle = app.staticTexts["Warning signs in the Medication Guide"]
        waitUntilExists(guideTitle, message: "Warning signs sheet title should appear")
        let guideSource = staticTextContaining("From the Medication Guide for Zepbound")
        waitUntilExists(guideSource, message: "Zepbound Medication Guide source text should appear")

        captureScreenshot("07-guide-top")

        let webView = app.webViews.firstMatch
        let windowFrame = app.windows.firstMatch.frame
        let emergencyText = staticTextContaining("emergency room right away")
        let closeButtons = app.buttons.matching(NSPredicate(format: "label == %@", "Close"))

        var reachedBottom = false
        for _ in 0..<25 {
            let count = closeButtons.count
            if count >= 2 {
                let bottomClose = closeButtons.element(boundBy: count - 1)
                if emergencyText.exists &&
                    bottomClose.exists &&
                    bottomClose.isHittable &&
                    windowFrame.contains(CGPoint(x: emergencyText.frame.midX, y: emergencyText.frame.midY)) &&
                    windowFrame.contains(CGPoint(x: bottomClose.frame.midX, y: bottomClose.frame.midY)) &&
                    bottomClose.frame.minY > emergencyText.frame.minY {
                    reachedBottom = true
                    break
                }
            }
            webView.swipeUp(velocity: .fast)
        }

        XCTAssertTrue(reachedBottom, "Should scroll to the bottom of the warning signs list showing 'emergency room right away' and bottom Close")
        captureScreenshot("07-guide-bottom")

        let bottomClose = closeButtons.element(boundBy: closeButtons.count - 1)
        bottomClose.tap()

        waitUntilNotExists(guideSource, message: "Warning signs sheet should close after tapping Close")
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
}
