// iGo for iPhone: a small native shell around the iGo web app.
// It loads the live site, so web updates arrive without signing the app again.
// The shell adds what a plain web view can't do: Google sign-in, install / Shortcuts links,
// saving files, and coming back from Shortcuts.
import AuthenticationServices
import QuickLook
import UIKit
import WebKit

let appScheme = "igoapp"

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: nil, sessionRole: session.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let web = WebViewController()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        if let url = options.urlContexts.first?.url { web.handle(url) }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = web
        window.makeKeyAndVisible()
        self.window = window
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let url = contexts.first?.url { web.handle(url) }
    }
}

final class WebViewController: UIViewController {
    private let site: URL = {
        let text = Bundle.main.object(forInfoDictionaryKey: "IGOStartURL") as? String ?? ""
        return URL(string: text) ?? URL(string: "about:blank")!
    }()
    private var webView: WKWebView!
    private var offline: UIView?
    private var loaded = false
    private var pendingHash: String?
    private var authSession: ASWebAuthenticationSession?
    private var downloads: [ObjectIdentifier: URL] = [:]
    private var previewURL: URL?

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "?"
        let build = info["CFBundleVersion"] as? String ?? "?"

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "iGoApp/\(version)"
        config.userContentController.addUserScript(WKUserScript(
            source: "window.IGO_NATIVE = Object.freeze({ version: '\(version)', build: '\(build)' });",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "igo")

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        view.addSubview(webView)
        loadSite()
    }

    private func loadSite() {
        offline?.removeFromSuperview()
        offline = nil
        loaded = false
        var parts = URLComponents(url: site, resolvingAgainstBaseURL: false)
        parts?.fragment = pendingHash
        pendingHash = nil
        webView.load(URLRequest(url: parts?.url ?? site, cachePolicy: .reloadRevalidatingCacheData))
    }

    // igoapp://open-setup/<app id>: Shortcuts comes back here when a shortcut doesn't exist yet
    func handle(_ url: URL) {
        guard url.scheme == appScheme, url.host == "open-setup" else { return }
        let id = url.lastPathComponent
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
        guard !id.isEmpty, id.unicodeScalars.allSatisfy({ allowed.contains($0) }) else { return }
        if loaded {
            webView.evaluateJavaScript("location.hash = 'open-setup=\(id)'", completionHandler: nil)
        } else {
            pendingHash = "open-setup=\(id)"
        }
    }

    // the iGo site itself (github.io hosts many sites, so the folder counts too)
    private func isSite(_ url: URL) -> Bool {
        url.scheme == site.scheme && url.host == site.host && url.path.hasPrefix(site.path)
    }

    private func openOutside(_ url: URL) {
        UIApplication.shared.open(url, options: [:]) { [weak self] ok in
            if !ok { self?.say("Could not open the link", url.scheme == "shortcuts" ? "Is the Shortcuts app installed?" : url.absoluteString) }
        }
    }

    private func say(_ title: String, _ message: String) {
        let box = UIAlertController(title: title, message: message, preferredStyle: .alert)
        box.addAction(UIAlertAction(title: "OK", style: .default))
        (presentedViewController ?? self).present(box, animated: true)
    }

    private func showOffline(_ error: Error) {
        guard offline == nil else { return }
        let title = UILabel()
        title.text = "iGo can't connect"
        title.font = .preferredFont(forTextStyle: .title2)
        title.textColor = .white
        let detail = UILabel()
        detail.text = error.localizedDescription
        detail.font = .preferredFont(forTextStyle: .subheadline)
        detail.textColor = .lightGray
        detail.numberOfLines = 0
        detail.textAlignment = .center
        let retry = UIButton(configuration: .filled(), primaryAction: UIAction(title: "Try again") { [weak self] _ in self?.loadSite() })
        let stack = UIStackView(arrangedSubviews: [title, detail, retry])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        let cover = UIView(frame: view.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.backgroundColor = .black
        cover.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: cover.widthAnchor, constant: -48),
        ])
        view.addSubview(cover)
        offline = cover
    }
}

// MARK: - Pages and links
extension WebViewController: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload { return .download }
        if let frame = action.targetFrame, !frame.isMainFrame { return .allow }
        switch url.scheme?.lowercased() ?? "" {
        case "about", "blob":
            return .allow
        case "http", "https":
            if isSite(url) { return .allow }
        default:
            break // itms-services://, shortcuts://, mailto: … belong to iOS
        }
        openOutside(url)
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        response.canShowMIMEType ? .allow : .download
    }

    // links that open a new tab (target="_blank") go to Safari
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" || url.scheme == "http" { openOutside(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        if let hash = pendingHash {
            pendingHash = nil
            webView.evaluateJavaScript("location.hash = '\(hash)'", completionHandler: nil)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        if e.code == NSURLErrorCancelled || e.domain == "WebKitErrorDomain" { return } // a link handed to iOS, not a failure
        showOffline(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadSite() }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

// MARK: - Google sign-in (Google refuses to sign in inside a web view, so it runs in iOS's own sign-in sheet)
extension WebViewController: WKScriptMessageHandlerWithReply, ASWebAuthenticationPresentationContextProviding {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == site.host,
              let body = message.body as? [String: Any], body["type"] as? String == "auth",
              let text = body["url"] as? String, let url = URL(string: text), url.scheme == "https"
        else { return (nil, "Not supported") }
        let result = await signIn(url)
        return (result.0, result.1)
    }

    // (address Google came back to, nil) · ("", nil) when the sheet was closed · (nil, what went wrong)
    private func signIn(_ url: URL) async -> (String?, String?) {
        await withCheckedContinuation { (done: CheckedContinuation<(String?, String?), Never>) in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: appScheme) { callback, error in
                if let callback = callback {
                    done.resume(returning: (callback.absoluteString, nil))
                } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                    done.resume(returning: ("", nil))
                } else {
                    done.resume(returning: (nil, error?.localizedDescription ?? "Sign-in did not finish"))
                }
            }
            session.presentationContextProvider = self
            authSession = session
            session.start()
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        view.window ?? ASPresentationAnchor()
    }
}

// MARK: - Saving files (app export, calendar reminders)
extension WebViewController: WKDownloadDelegate, QLPreviewControllerDataSource {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent((suggestedFilename as NSString).lastPathComponent)
        downloads[ObjectIdentifier(download)] = file
        return file
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        if file.pathExtension.lowercased() == "ics" { // the preview can add the events to Calendar
            previewURL = file
            let preview = QLPreviewController()
            preview.dataSource = self
            present(preview, animated: true)
            return
        }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        present(share, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
        say("Could not save the file", error.localizedDescription)
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { previewURL == nil ? 0 : 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { previewURL! as NSURL }
}
