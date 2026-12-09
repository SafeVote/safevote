import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct ReceiptFile: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    var data: Data
    init(_ data: Data = Data()) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

@MainActor
final class ReceiptSaver: ObservableObject {
    @Published var showing = false
    @Published var exportFailed = false
    var document = ReceiptFile()
    var filename = "safevote-receipt"
}

@MainActor
final class DeskController: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    let saver: ReceiptSaver
    let index: URL

    init(saver: ReceiptSaver, index: URL) {
        self.saver = saver
        self.index = index.standardizedFileURL
    }

    func makeView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "saveEvidence")
        #if canImport(CSafeVote)
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "safeVote")
        #endif
        let web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.loadFileURL(index, allowingReadAccessTo: index.deletingLastPathComponent())
        return web
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        decisionHandler(url?.isFileURL == true && url?.standardizedFileURL.path == index.path ? .allow : .cancel)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.standardizedFileURL.path == index.path,
              let text = message.body as? String, text.utf8.count <= 1_048_576 else {
            replyHandler(nil, "invalid-local-request")
            return
        }
        let data = Data(text.utf8)
        if message.name == "saveEvidence" {
            guard let request = (try? JSONSerialization.jsonObject(with: data)) as? [Any],
                  request.count == 4, request[0] as? String == "safevote-1",
                  let op = request[1] as? String,
                  let filename = ["remote-receipt": "safevote-receipt", "remote-prefix": "safevote-closing-history"][op] else {
                replyHandler(nil, "wrong-evidence")
                return
            }
            saver.document = ReceiptFile(data)
            saver.filename = filename
            saver.showing = true
            replyHandler(true, nil)
            return
        }
        #if canImport(CSafeVote)
        Task {
            do {
                let bytes = try await Task.detached { try SafeVote.evaluate(data) }.value
                replyHandler(String(decoding: bytes, as: UTF8.self), nil)
            } catch { replyHandler(nil, "native-verifier-unavailable") }
        }
        #else
        replyHandler(nil, "native-verifier-unavailable")
        #endif
    }

    #if os(macOS)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.json]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.begin { answer in completionHandler(answer == .OK ? panel.urls : nil) }
    }
    #endif
}

#if os(macOS)
struct LocalDesk: NSViewRepresentable {
    let saver: ReceiptSaver
    let index: URL
    func makeCoordinator() -> DeskController { DeskController(saver: saver, index: index) }
    func makeNSView(context: Context) -> WKWebView { context.coordinator.makeView() }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#else
struct LocalDesk: UIViewRepresentable {
    let saver: ReceiptSaver
    let index: URL
    func makeCoordinator() -> DeskController { DeskController(saver: saver, index: index) }
    func makeUIView(context: Context) -> WKWebView { context.coordinator.makeView() }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#endif

@main
struct VotingDesk: App {
    @StateObject private var saver = ReceiptSaver()
    var body: some Scene {
        WindowGroup {
            Group {
                if let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") {
                    LocalDesk(saver: saver, index: url)
                } else {
                    Text("The local practice desk resources could not be opened.")
                }
            }.fileExporter(isPresented: $saver.showing, document: saver.document, contentType: .json,
                           defaultFilename: saver.filename) { outcome in
                if case .failure(let error) = outcome, (error as NSError).code != NSUserCancelledError {
                    saver.exportFailed = true
                }
            }.alert("Could not save the file", isPresented: $saver.exportFailed) {
                Button("OK", role: .cancel) {}
            } message: { Text("Choose another location and save the file again.") }
        }
    }
}
