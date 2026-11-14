import UIKit
import Capacitor
import WebKit

class WebCastBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WebCastBrowserPlugin())
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

@objc(WebCastBrowserPlugin)
public class WebCastBrowserPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WebCastBrowserPlugin"
    public let jsName = "WebCastBrowser"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise)
    ]
    private var browser: WebCastBrowserController?

    @objc public func open(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw),
              ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
            call.reject("请输入有效的 http 或 https 地址")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.bridge?.viewController else { call.reject("无法打开网页"); return }
            let controller = WebCastBrowserController(url: url) { [weak self] item in
                self?.notifyListeners("mediaSelected", data: item)
            }
            controller.onCandidates = { [weak self] items in
                self?.notifyListeners("mediaCandidates", data: ["items": items, "url": controller.currentURL])
            }
            self.browser = controller
            host.present(controller, animated: true)
            call.resolve()
        }
    }

    @objc public func close(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.browser?.dismiss(animated: true); self.browser = nil; call.resolve() }
    }
}

private class WebCastBrowserController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler {
    private let startURL: URL
    private let onSelect: ([String: Any]) -> Void
    private var webView: WKWebView!
    private var mediaItems: [[String: Any]] = []
    var onCandidates: (([[String: Any]]) -> Void)?
    var currentURL: String { webView.url?.absoluteString ?? startURL.absoluteString }

    init(url: URL, onSelect: @escaping ([String: Any]) -> Void) { self.startURL = url; self.onSelect = onSelect; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.userContentController.add(self, name: "webCastMedia")
        config.userContentController.addUserScript(WKUserScript(source: Self.scanner, injectionTime: .atDocumentEnd, forMainFrameOnly: false))
        webView = WKWebView(frame: .zero, configuration: config); webView.navigationDelegate = self; webView.allowsBackForwardNavigationGestures = true
        let close = UIButton(type: .system); close.setTitle("关闭", for: .normal); close.addTarget(self, action: #selector(closeBrowser), for: .touchUpInside)
        let scan = UIButton(type: .system); scan.setTitle("选择视频", for: .normal); scan.addTarget(self, action: #selector(scanVideos), for: .touchUpInside)
        let bar = UIStackView(arrangedSubviews: [close, UIView(), scan]); bar.axis = .horizontal; bar.alignment = .center; bar.layoutMargins = UIEdgeInsets(top: 8, left: 18, bottom: 8, right: 18); bar.isLayoutMarginsRelativeArrangement = true
        let stack = UIStackView(arrangedSubviews: [bar, webView]); stack.axis = .vertical; stack.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(stack)
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), stack.bottomAnchor.constraint(equalTo: view.bottomAnchor), stack.leadingAnchor.constraint(equalTo: view.leadingAnchor), stack.trailingAnchor.constraint(equalTo: view.trailingAnchor), bar.heightAnchor.constraint(equalToConstant: 48)])
        webView.load(URLRequest(url: startURL))
    }
    @objc private func closeBrowser() { dismiss(animated: true) }
    @objc private func scanVideos() {
        webView.evaluateJavaScript("window.__webCastScan && window.__webCastScan()") { [weak self] _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self?.showMediaChoices() }
        }
    }
    private func showMediaChoices() {
        guard !mediaItems.isEmpty else {
            let alert = UIAlertController(title: "暂未发现视频", message: "请在网页中播放视频后再点“选择视频”。", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "知道了", style: .default)); present(alert, animated: true); return
        }
        let sheet = UIAlertController(title: "选择网页视频", message: "检测到 \(mediaItems.count) 个视频", preferredStyle: .actionSheet)
        for item in mediaItems {
            let title = item["title"] as? String ?? "网页视频"
            let duration = item["duration"] as? Double ?? 0
            sheet.addAction(UIAlertAction(title: title + (duration > 0 ? " · \(Int(duration / 60)) 分钟" : ""), style: .default) { [weak self] _ in
                guard let self = self, let url = item["url"] as? String else { return }
                self.onSelect(["url": url, "title": title, "duration": duration, "pageURL": self.currentURL])
            })
        }
        sheet.addAction(UIAlertAction(title: "取消", style: .cancel))
        if let popover = sheet.popoverPresentationController { popover.sourceView = view; popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 70, width: 1, height: 1) }
        present(sheet, animated: true)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        if type == "list", let items = body["items"] as? [[String: Any]] { mediaItems = items; onCandidates?(items) }
        if type == "select", let url = body["url"] as? String { onSelect(["url": url, "title": body["title"] as? String ?? "网页视频", "pageURL": currentURL]) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { scanVideos() }
    private static let scanner = #"(function(){function scan(){var a=[...document.querySelectorAll('video')].map(function(v,i){return {url:v.currentSrc||v.src,title:v.getAttribute('aria-label')||v.title||document.title||('视频 '+(i+1)),duration:Number.isFinite(v.duration)?v.duration:0}}).filter(function(x){return x.url});window.webkit.messageHandlers.webCastMedia.postMessage({type:'list',items:a})}window.__webCastScan=scan;document.addEventListener('loadedmetadata',scan,true);document.addEventListener('play',scan,true);document.addEventListener('click',function(e){var v=e.target.closest&&e.target.closest('video');if(v){e.preventDefault();window.webkit.messageHandlers.webCastMedia.postMessage({type:'select',url:v.currentSrc||v.src,title:v.title||document.title})}},true);setInterval(scan,2500);scan()})()"#
}
