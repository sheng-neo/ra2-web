import UIKit
import Capacitor

/// Pins the web view's top edge below the status bar / Dynamic Island while keeping
/// the bottom edge flush with the screen so CSS `env(safe-area-inset-bottom)` handles
/// the home indicator without modifying `src/`.
private final class SafeTopContainerViewController: UIViewController {
    private let bridgeViewController = CAPBridgeViewController()

    private static let adaptiveBackground = UIColor { traits in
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
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = SafeTopContainerViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
