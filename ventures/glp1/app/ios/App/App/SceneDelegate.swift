import UIKit
import Capacitor
#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
import WebKit
#endif

/// Pins the web view's top edge below the status bar / Dynamic Island while keeping
/// the bottom edge flush with the screen so CSS `env(safe-area-inset-bottom)` handles
/// the home indicator without modifying `src/`.
private final class SafeTopContainerViewController: UIViewController {
    private let bridgeViewController = CAPBridgeViewController()
#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
    private var webViewLoadingObservation: NSKeyValueObservation?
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
        }
#endif
    }

#if DEBUG && targetEnvironment(simulator) && UITEST_RESET
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        publishWebViewTimeZoneIfNeeded()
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
