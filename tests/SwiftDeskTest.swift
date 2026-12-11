// Manual foreground smoke test for the production macOS practice WebView.
// Nothing is injected into the shipping shell. Only inspect the public fixture.
import AppKit
import WebKit
@testable import SafeVoteDesk

@main
@MainActor
final class SwiftDeskTest: NSObject, NSApplicationDelegate {
    private let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 390, height: 700),
        styleMask: [.titled, .closable], backing: .buffered, defer: false)
    private let desk = DeskController(
        index: Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web")!)
    private lazy var web = desk.makeView()

    static func main() {
        let app = NSApplication.shared
        let delegate = SwiftDeskTest()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.title = "SafeVote practice test"
        window.contentView = web
        window.center()
        show()
        // A suspended web content process may never answer an evaluation.
        DispatchQueue.main.asyncAfter(deadline: .now() + 420) {
            print("Timed out waiting for the practice WebView.")
            fflush(stdout)
            NSApp.terminate(nil)
        }
        Task {
            do {
                try await exercise()
                print("Cleared review on hide, edited yes to skip, finished practice and reopened a blank ballot.")
            } catch Failure.noForeground {
                print("No visible start screen. Run with the display awake and the test window in front.")
            } catch {
                print("Practice check failed.")
            }
            fflush(stdout)
            NSApp.terminate(nil)
        }
    }

    private func show() {
        NSApp.unhide(nil)
        window.makeKeyAndOrderFront(nil)
        if #available(macOS 14, *) { NSApp.activate() }
    }

    private enum Failure: Error { case timeout, refused, noForeground }

    private func wait(
        _ phase: String, initial: Bool = false, hidden: Bool = false, check: String = "true"
    ) async throws {
        let until = ContinuousClock.now + .seconds(phase == "opening" ? 15 : 120)
        repeat {
            if web.url == nil || web.isLoading {
                try await Task.sleep(for: .milliseconds(100))
                continue
            }
            let matched = try await web.evaluateJavaScript("""
                (() => {
                    const phase = document.querySelector('[data-status]')?.dataset.status;
                    if (phase === 'error') return 'error';
                    if (phase !== '\(phase)' || document.hidden !== \(hidden)) return 'waiting';
                    return (\(check)) ? 'ready' : 'waiting';
                })()
                """) as? String
            if matched == "error" { throw Failure.refused }
            let foreground = NSApp.isActive && window.isKeyWindow && window.occlusionState.contains(.visible)
            if matched == "ready" && (hidden ? NSApp.isHidden : foreground) {
                print("Observed \(phase) while \(hidden ? "hidden" : "visible").")
                return
            }
            try await Task.sleep(for: .milliseconds(100))
        } while .now < until
        let visibility = try await web.evaluateJavaScript("document.visibilityState") as? String
        print("Timed out waiting for \(phase). Visibility \(visibility ?? "unknown"), active \(NSApp.isActive), exposed \(window.occlusionState.contains(.visible)).")
        if initial, visibility == "hidden",
           try await web.evaluateJavaScript("!!document.querySelector('[data-status=opening]')") as? Bool == true {
            throw Failure.noForeground
        }
        throw Failure.timeout
    }

    private func click(_ control: String) async throws {
        _ = try await web.evaluateJavaScript("document.querySelector('[data-testid=\"\(control)\"]').click()")
    }

    private func exercise() async throws {
        try await wait("opening", initial: true)
        try await click("start")
        try await wait("choosing")
        try await click("toggle/city/yes")
        try await click("prepare")
        try await wait("review", check: #"document.querySelector('[data-testid="answer/city"] strong')"#)
        NSApp.hide(nil)
        try await wait("opening", hidden: true, check: #"!document.querySelector('input,[data-testid^="answer/"]')"#)
        // Reopen the existing test application as a voter returning from the Dock would.
        let app = try await NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL,
                                                                configuration: .init())
        guard app.processIdentifier == ProcessInfo.processInfo.processIdentifier else { throw Failure.refused }
        show()
        try await wait("opening")
        try await click("start")
        try await wait("choosing", check: "document.querySelector('input') && !document.querySelector('input:checked')")
        try await finishPracticeWalkthrough(click: click) { phase, condition in
            try await self.wait(phase, check: condition)
        }
    }
}
