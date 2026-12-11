// Simulator only. Exercise the real offline controller with a public sample.
// Only progress markers cross the app boundary. Never inspect worker messages.
import UIKit
import WebKit
@testable import SafeVoteDesk

@main
final class DeskTest: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: nil, sessionRole: session.role)
        config.delegateClass = PracticeScene.self
        return config
    }
}

@MainActor
final class PracticeScene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let desk = DeskController(
        index: Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web")!)
    private lazy var web = desk.makeView()
    private enum Step: String { case opening, cancel, review, hide, hidden, reset, passed, failed }
    private var step = Step.opening
    private let marker = URL.documentsDirectory.appending(path: "progress")

    private func report(_ next: Step) {
        step = next
        try? next.rawValue.write(to: marker, atomically: true, encoding: .utf8)
    }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene, !FileManager.default.fileExists(atPath: marker.path)
        else { report(.failed); return }
        let host = UIViewController()
        host.view = web
        window = UIWindow(windowScene: scene)
        window?.rootViewController = host
        window?.makeKeyAndVisible()
        report(.opening)
        Task {
            do { try await exercise() }
            catch { report(.failed) }
        }
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        report(step == .hide ? .hidden : .failed)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        guard step == .hidden else { return }
        report(.reset)
        Task {
            do {
                try await empty()
                guard try await web.evaluateJavaScript("window.deskClearedOnHide") as? Bool == true
                else { throw Failure.refused }
                try await start()
                try await finishPracticeWalkthrough(click: click, wait: wait)
                report(.passed)
            } catch { report(.failed) }
        }
    }

    private enum Failure: Error { case refused }

    private func wait(_ phase: String, check: String = "true") async throws {
        let until = ContinuousClock.now + .seconds(90)
        repeat {
            if step == .failed { throw Failure.refused }
            if !web.isLoading, web.url?.standardizedFileURL == desk.index,
               window?.windowScene?.activationState == .foregroundActive {
                let status = try await web.evaluateJavaScript("""
                    (() => {
                        const phase = document.querySelector('[data-status]')?.dataset.status;
                        if (phase === 'error') return 'failed';
                        return !document.hidden && phase === '\(phase)' && (\(check)) ? 'ok' : 'waiting';
                    })()
                    """) as? String
                if status == "ok" { return }
                if status == "failed" { throw Failure.refused }
            }
            try await Task.sleep(for: .milliseconds(50))
        } while .now < until
        throw Failure.refused
    }

    private func click(_ id: String) async throws {
        _ = try await web.evaluateJavaScript("document.querySelector('[data-testid=\"\(id)\"]').click()")
    }

    private func empty() async throws {
        // A reload loses the probe and must not count as clearing.
        try await wait("opening", check: """
            window.deskWorkers.size === 0 && !document.querySelector('input,[data-testid^="answer/"]')
            """)
    }

    private func start() async throws {
        try await click("start")
        try await wait("choosing", check: """
            document.querySelector('input') && !document.querySelector('input:checked') &&
            document.querySelector('[data-testid="prepare"]').disabled && window.deskWorkers.size === 0
            """)
    }

    private func exercise() async throws {
        try await wait("opening")
        _ = try await web.evaluateJavaScript("""
            window.deskWorkers = new Set();
            window.Worker = class extends Worker {
                constructor(...args) { super(...args); window.deskWorkers.add(this); }
                terminate() { super.terminate(); window.deskWorkers.delete(this); }
            };
            void 0
            """)
        report(.cancel)
        try await start()
        try await click("toggle/city/no")
        try await click("prepare")
        // Observe and cancel in one task so a fast reply cannot slip in between.
        try await wait("preparing", check: """
            window.deskWorkers.size === 1 && (document.querySelector('[data-testid="cancel"]').click(), true)
            """)
        try await empty()
        report(.review)
        try await start()
        try await click("toggle/city/yes")
        try await click("prepare")
        try await wait("review", check: """
            document.querySelector('[data-testid="answer/city"] strong')?.textContent === 'yes'
              && window.deskWorkers.size === 1
            """)
        // Register last, after both the page and worker have installed their
        // own listeners. Check what cleared while hidden, before foregrounding.
        _ = try await web.evaluateJavaScript("""
            document.addEventListener('visibilitychange', () => {
                window.deskClearedOnHide = document.hidden && window.deskWorkers.size === 0
                    && !!document.querySelector('[data-status="opening"]')
                    && !document.querySelector('input,[data-testid^="answer/"]');
            }, { once: true })
            """)
        report(.hide)
    }
}
