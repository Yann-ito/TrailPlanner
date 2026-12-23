import SwiftUI
import UIKit
import WebKit

/// Fait le lien entre la carte (index.html, embarqué dans l'application) et l'iPhone :
/// position, partage de fichiers, vibrations, sauvegarde des lieux et des tracés.
///
/// Messages reçus de la carte : `window.webkit.messageHandlers.trail.postMessage({cmd: …})`
/// Appels envoyés à la carte : `window.trailNative.…`
@MainActor
final class MapEngine: NSObject, ObservableObject {
    @Published private(set) var isReady = false
    @Published private(set) var problem: String?

    let webView: WKWebView
    private let location = LocationService()
    private let vault = Vault()
    private var waitingFile: (name: String, text: String)?
    private static let start = URL(string: "trailplanner://app/index.html")!

    override init() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: "trailplanner")
        config.websiteDataStore = .default() // cartes hors ligne, réglages
        config.userContentController.addUserScript(
            WKUserScript(source: vault.bootScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()

        config.userContentController.add(WeakHandler(self), name: "trail")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.allowsLinkPreview = false
        #if DEBUG
        webView.isInspectable = true // Safari ▸ Développement ▸ iPhone
        #endif

        location.onFix = { [weak self] fix in self?.call("fix", fix) }
        location.onHeading = { [weak self] degrees in self?.call("heading", degrees) }
        location.onStatus = { [weak self] status, limited in self?.call("status", status, limited) }
        load()
    }

    func load() {
        problem = nil
        isReady = false
        webView.load(URLRequest(url: Self.start))
    }

    // MARK: Vie de l'application

    func wake() {
        location.appIsActive(true)
        call("wake")
    }

    func sleep() {
        vault.flush()
        location.appIsActive(false)
    }

    /// Fichier GPX ouvert depuis Fichiers, Mail ou AirDrop
    func open(file url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        waitingFile = (url.lastPathComponent, String(decoding: data, as: UTF8.self))
        sendWaitingFile()
    }

    private func sendWaitingFile() {
        guard isReady, let file = waitingFile else { return }
        waitingFile = nil
        call("openFile", file.name, file.text)
    }

    // MARK: Appels vers la carte

    private func call(_ method: String, _ arguments: Any...) {
        guard let data = try? JSONSerialization.data(withJSONObject: arguments),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.trailNative?.\(method)(...\(json.safeForScript));0", completionHandler: nil)
    }

    // MARK: Messages de la carte

    fileprivate func receive(_ body: Any) {
        guard let message = body as? [String: Any], let command = message["cmd"] as? String else { return }
        switch command {
        case "ready":
            isReady = true
            sendWaitingFile()
        case "start":
            location.start()
        case "stop":
            location.stop()
        case "compass":
            location.setCompass(message["on"] as? Bool ?? false)
        case "record":
            location.record(message["on"] as? Bool ?? false, id: message["id"] as? String ?? "")
        case "since":
            call("batch", location.fixes(after: (message["seq"] as? NSNumber)?.intValue ?? 0))
        case "haptic":
            vibrate(message["kind"] as? String ?? "light")
        case "share":
            share(message)
        case "save":
            if let key = message["key"] as? String { vault.set(message["value"] as? String, for: key) }
        case "settings":
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url, options: [:], completionHandler: nil) }
        default:
            break
        }
    }

    private func vibrate(_ kind: String) {
        switch kind {
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    /// GPX, PDF ou image : feuille de partage du système (Fichiers, AirDrop, Imprimer…)
    private func share(_ message: [String: Any]) {
        guard let name = message["name"] as? String,
              let base64 = message["base64"] as? String,
              let data = Data(base64Encoded: base64) else { return }
        let safeName = name.replacingOccurrences(of: "/", with: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
        do { try data.write(to: url, options: .atomic) } catch { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = webView
        topController?.present(sheet, animated: true)
    }

    private var topController: UIViewController? {
        var top = webView.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}

// MARK: - Navigation

extension MapEngine: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else { return .cancel }
        guard ["http", "https", "mailto", "tel"].contains(scheme) else { return .allow }
        UIApplication.shared.open(url, options: [:], completionHandler: nil) // les liens s'ouvrent hors de l'application
        return .cancel
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        problem = error.localizedDescription
    }

    /// iOS a libéré la mémoire de la carte : on la recharge, la sortie en cours reprend là où elle en était
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        load()
    }
}

// MARK: - Fenêtres demandées par la carte

extension MapEngine: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { UIApplication.shared.open(url, options: [:], completionHandler: nil) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        guard let top = topController else { return }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done.resume() })
            top.present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        guard let top = topController else { return false }
        let danger = ["Supprimer", "Abandonner"].first { message.contains($0) }
        return await withCheckedContinuation { done in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Annuler", style: .cancel) { _ in done.resume(returning: false) })
            alert.addAction(UIAlertAction(title: danger ?? "Continuer", style: danger == nil ? .default : .destructive) { _ in done.resume(returning: true) })
            top.present(alert, animated: true)
        }
    }
}

/// WKUserContentController retient fortement son destinataire : ce relais évite une fuite de mémoire
@MainActor
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    private weak var engine: MapEngine?
    init(_ engine: MapEngine) { self.engine = engine }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        engine?.receive(message.body)
    }
}

/// Sert les fichiers embarqués sous une adresse fixe : les données enregistrées par la carte restent d'une version à l'autre
private final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.lastPathComponent == "index.html",
              let file = Bundle.main.url(forResource: "index", withExtension: "html"),
              let data = try? Data(contentsOf: file),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                "Content-Type": "text/html; charset=utf-8",
                "Content-Length": "\(data.count)",
                "Cache-Control": "no-store",
              ]) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

extension String {
    /// Ces deux séparateurs sont permis en JSON mais pas dans du code JavaScript
    var safeForScript: String {
        replacingOccurrences(of: "\u{2028}", with: "\\u2028").replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }
}
