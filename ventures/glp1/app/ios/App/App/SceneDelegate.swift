import UIKit
import Capacitor
#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
import UserNotifications
import WebKit
#endif

#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
private final class UITestBridgeViewController: CAPBridgeViewController {
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        if Bundle.main.bundleIdentifier == "com.example.glp1companion.uitest" {
            let env = ProcessInfo.processInfo.environment
            if let rawNow = env["UITEST_SHOT_NOW_MS"], let fixedMs = Int64(rawNow) {
                let clockScript = """
                (() => {
                  const FIXED = \(fixedMs);
                  const RealDate = Date;
                  function FixedDate(...args) {
                    if (!(this instanceof FixedDate)) return new RealDate(FIXED).toString();
                    if (args.length === 0) return new RealDate(FIXED);
                    return new RealDate(...args);
                  }
                  FixedDate.prototype = RealDate.prototype;
                  FixedDate.now = () => FIXED;
                  FixedDate.parse = RealDate.parse;
                  FixedDate.UTC = RealDate.UTC;
                  window.Date = FixedDate;
                })();
                """
                configuration.userContentController.addUserScript(
                    WKUserScript(source: clockScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
                )
            }
            if let backupB64 = env["UITEST_IMPORT_BACKUP_B64"], !backupB64.isEmpty,
               let encodedJson = try? JSONSerialization.data(withJSONObject: [backupB64]),
               let encodedArray = String(data: encodedJson, encoding: .utf8) {
                let importScript = """
                (() => {
                  const b64 = (\(encodedArray))[0];
                  let triggered = false;
                  const tryImport = () => {
                    if (triggered) return;
                    const input = document.querySelector('input[type="file"][accept*="json"]');
                    if (!input) return;
                    triggered = true;
                    setTimeout(() => {
                      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                      const jsonText = new TextDecoder('utf-8').decode(bytes);
                      const dt = new DataTransfer();
                      dt.items.add(new File([jsonText], 'sample-backup.json', { type: 'application/json' }));
                      input.files = dt.files;
                      input.dispatchEvent(new Event('change', { bubbles: true }));
                    }, 50);
                  };
                  const observer = new MutationObserver(tryImport);
                  observer.observe(document.documentElement, { childList: true, subtree: true });
                  if (document.readyState === 'loading') {
                    document.addEventListener('DOMContentLoaded', tryImport, { once: true });
                  } else {
                    tryImport();
                  }
                })();
                """
                configuration.userContentController.addUserScript(
                    WKUserScript(source: importScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
                )
            }
        }
        return super.webView(with: frame, configuration: configuration)
    }
}
#endif

/// Pins the web view's top edge below the status bar / Dynamic Island while keeping
/// the bottom edge flush with the screen so CSS `env(safe-area-inset-bottom)` handles
/// the home indicator without modifying `src/`.
private final class SafeTopContainerViewController: UIViewController {
#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
    private let bridgeViewController: CAPBridgeViewController = UITestBridgeViewController()
#else
    private let bridgeViewController = CAPBridgeViewController()
#endif
#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
    private var webViewLoadingObservation: NSKeyValueObservation?
    private var pendingProbeView: UIView?
    private var pendingProbeTimer: Timer?
    private var exportsProbeView: UIView?
    private var exportsProbeTimer: Timer?
#endif

    fileprivate static let adaptiveBackground = UIColor { traits in
        if traits.userInterfaceStyle == .dark {
            return UIColor(red: 0x1D / 255.0, green: 0x1A / 255.0, blue: 0x17 / 255.0, alpha: 1.0)
        }
        return UIColor(red: 0xF6 / 255.0, green: 0xF1 / 255.0, blue: 0xEA / 255.0, alpha: 1.0)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        return .portrait
    }

    override var childForStatusBarStyle: UIViewController? {
        return bridgeViewController
    }

    override var childForStatusBarHidden: UIViewController? {
        return bridgeViewController
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.adaptiveBackground

        addChild(bridgeViewController)
        guard let childView = bridgeViewController.view else { return }
        childView.translatesAutoresizingMaskIntoConstraints = false
        childView.backgroundColor = Self.adaptiveBackground
        bridgeViewController.webView?.scrollView.backgroundColor = Self.adaptiveBackground
        view.addSubview(childView)

        NSLayoutConstraint.activate([
            childView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            childView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            childView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            childView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])

        bridgeViewController.didMove(toParent: self)

#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
        if Bundle.main.bundleIdentifier == "com.example.glp1companion.uitest",
           let webView = bridgeViewController.webView {
            webViewLoadingObservation = webView.observe(\.isLoading, options: [.initial, .new]) { [weak self] _, _ in
                self?.publishWebViewTimeZoneIfNeeded()
            }
            if ProcessInfo.processInfo.arguments.contains("--uitest-probe-notifications") {
                installPendingNotificationsProbe()
            }
            if ProcessInfo.processInfo.arguments.contains("--uitest-probe-exports") {
                installExportsProbe()
            }
        }
#endif
    }

#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
    deinit {
        pendingProbeTimer?.invalidate()
        exportsProbeTimer?.invalidate()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        publishWebViewTimeZoneIfNeeded()
        if pendingProbeView != nil {
            refreshPendingNotificationsProbe()
        }
        if exportsProbeView != nil {
            refreshExportsProbe()
        }
    }

    private func publishWebViewTimeZoneIfNeeded() {
        guard Bundle.main.bundleIdentifier == "com.example.glp1companion.uitest",
              let webView = bridgeViewController.webView,
              !webView.isLoading else { return }
        webView.evaluateJavaScript("Intl.DateTimeFormat().resolvedOptions().timeZone || ''") { [weak self] value, _ in
            guard let tz = value as? String, !tz.isEmpty else { return }
            DispatchQueue.main.async {
                self?.view.window?.accessibilityIdentifier = "uitest-webview-tz:\(tz)"
            }
        }
    }

    private func installPendingNotificationsProbe() {
        let probe = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        probe.backgroundColor = .clear
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = true
        probe.accessibilityIdentifier = "uitest-pending-probe"
        probe.accessibilityValue = "{\"count\":-1,\"items\":[]}"
        view.addSubview(probe)
        pendingProbeView = probe
        refreshPendingNotificationsProbe()
        pendingProbeTimer = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { [weak self] _ in
            self?.refreshPendingNotificationsProbe()
        }
    }

    private func refreshPendingNotificationsProbe() {
        guard Bundle.main.bundleIdentifier == "com.example.glp1companion.uitest" else { return }
        UNUserNotificationCenter.current().getPendingNotificationRequests { [weak self] requests in
            let sorted = requests.sorted { (Int($0.identifier) ?? 0) < (Int($1.identifier) ?? 0) }
            let items: [[String: Any]] = sorted.map { req in
                var fireAtMs: Int64 = 0
                if let trigger = req.trigger as? UNTimeIntervalNotificationTrigger,
                   let date = trigger.nextTriggerDate() {
                    fireAtMs = Int64((date.timeIntervalSince1970 * 1000.0).rounded())
                } else if let trigger = req.trigger as? UNCalendarNotificationTrigger,
                          let date = trigger.nextTriggerDate() {
                    fireAtMs = Int64((date.timeIntervalSince1970 * 1000.0).rounded())
                }
                var entry: [String: Any] = [
                    "id": req.identifier,
                    "title": req.content.title,
                    "body": req.content.body,
                    "hasSound": req.content.sound != nil,
                    "attachments": req.content.attachments.count,
                    "category": req.content.categoryIdentifier,
                    "repeats": req.trigger?.repeats ?? false,
                    "fireAtMs": fireAtMs,
                ]
                if let badge = req.content.badge {
                    entry["badge"] = badge.intValue
                }
                return entry
            }
            let payload: [String: Any] = [
                "count": sorted.count,
                "items": items,
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
                  let json = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                self?.pendingProbeView?.accessibilityValue = json
            }
        }
    }

    private func installExportsProbe() {
        let probe = UIView(frame: CGRect(x: 1, y: 0, width: 1, height: 1))
        probe.backgroundColor = .clear
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = true
        probe.accessibilityIdentifier = "uitest-exports-probe"
        probe.accessibilityValue = "{\"checkedAtMs\":0,\"exists\":false,\"files\":[]}"
        view.addSubview(probe)
        exportsProbeView = probe
        refreshExportsProbe()
        exportsProbeTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            self?.refreshExportsProbe()
        }
    }

    private func refreshExportsProbe() {
        guard Bundle.main.bundleIdentifier == "com.example.glp1companion.uitest" else { return }
        let fm = FileManager.default
        let exportsDir = fm.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appendingPathComponent("exports", isDirectory: true)
        var exists = false
        var files: [String] = []
        if let dir = exportsDir {
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: dir.path, isDirectory: &isDir) {
                exists = true
                if isDir.boolValue {
                    files = ((try? fm.contentsOfDirectory(atPath: dir.path)) ?? []).sorted()
                }
            }
        }
        let checkedAtMs = Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
        let payload: [String: Any] = [
            "checkedAtMs": checkedAtMs,
            "exists": exists,
            "files": files,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
              let json = String(data: data, encoding: .utf8) else { return }
        exportsProbeView?.accessibilityValue = json
    }
#endif
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let window = UIWindow(windowScene: windowScene)
        self.window = window

#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
        if Bundle.main.bundleIdentifier == "com.example.glp1companion.uitest",
           ProcessInfo.processInfo.arguments.contains("--uitest-reset") {
            let placeholder = UIViewController()
            placeholder.view.backgroundColor = SafeTopContainerViewController.adaptiveBackground
            window.rootViewController = placeholder
            window.makeKeyAndVisible()

            if let bundleIdentifier = Bundle.main.bundleIdentifier {
                UserDefaults.standard.removePersistentDomain(forName: bundleIdentifier)
            }
            let center = UNUserNotificationCenter.current()
            center.removeAllPendingNotificationRequests()
            center.removeAllDeliveredNotifications()
            let dataTypes = WKWebsiteDataStore.allWebsiteDataTypes()
            WKWebsiteDataStore.default().removeData(ofTypes: dataTypes, modifiedSince: .distantPast) { [weak self] in
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.window?.rootViewController = SafeTopContainerViewController()
                    SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
                }
            }
            return
        }
#endif

        window.rootViewController = SafeTopContainerViewController()
        window.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
