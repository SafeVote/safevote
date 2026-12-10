import SwiftUI
import WebKit

// One self-contained practice ballot. Its own policy permits the bundled
// script, fonts and local Wasm worker. The shell exposes no native operations.
@MainActor
final class DeskController: NSObject, WKNavigationDelegate {
    let index: URL

    init(index: URL) {
        self.index = index.standardizedFileURL
    }

    func makeView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: configuration)

        // Navigation policy alone would leave subresource requests unchecked.
        // Install the blocker before opening the file, or leave the page closed.
        let rules = """
        [{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
         {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}}]
        """
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "SafeVoteOffline", encodedContentRuleList: rules
        ) { [weak web, weak self] list, _ in
            guard let web, let self else { return }
            guard let list else {
                web.loadHTMLString("<p>Offline protection unavailable. Practice could not start.</p>", baseURL: nil)
                return
            }
            web.navigationDelegate = self
            web.configuration.userContentController.add(list)
            web.loadFileURL(self.index, allowingReadAccessTo: self.index)
        }
        return web
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let allowed = navigationAction.targetFrame?.isMainFrame == true &&
            url?.isFileURL == true && url?.standardizedFileURL == index
        decisionHandler(allowed ? .allow : .cancel)
    }
}

#if os(macOS)
struct LocalDesk: NSViewRepresentable {
    let index: URL
    func makeCoordinator() -> DeskController { DeskController(index: index) }
    func makeNSView(context: Context) -> WKWebView { context.coordinator.makeView() }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#else
struct LocalDesk: UIViewRepresentable {
    let index: URL
    func makeCoordinator() -> DeskController { DeskController(index: index) }
    func makeUIView(context: Context) -> WKWebView { context.coordinator.makeView() }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#endif

@main
struct VotingDesk: App {
    var body: some Scene {
        WindowGroup {
            if let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") {
                LocalDesk(index: url)
            } else {
                Text("The offline practice ballot could not be opened.")
            }
        }
    }
}
