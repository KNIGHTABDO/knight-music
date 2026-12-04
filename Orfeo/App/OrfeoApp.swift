import SwiftUI
import UIKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    private static let backgroundHandlerLock = NSLock()
    private static var backgroundHandlers: [String: () -> Void] = [:]

    static func finishBackgroundEvents(identifier: String?) {
        guard let identifier else { return }
        backgroundHandlerLock.lock()
        let handler = backgroundHandlers.removeValue(forKey: identifier)
        backgroundHandlerLock.unlock()
        handler?()
    }
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Before launch returns, so a tap or inline reply that launched the app is delivered to the delegate.
        AppNotifications.shared.install()
        // Launches without a phone window (CarPlay, steering-wheel play, Siri) never run RootView's .task.
        AppModel.shared?.startIfNeeded()
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        if connectingSceneSession.role == .carTemplateApplication {
            let config = UISceneConfiguration(name: "CarPlay", sessionRole: connectingSceneSession.role)
            config.delegateClass = CarPlaySceneDelegate.self
            return config
        }
        let config = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        config.delegateClass = QuickActionSceneDelegate.self
        return config
    }

    func application(
        _ application: UIApplication,
        handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        guard identifier == DownloadManager.sessionIdentifier else {
            completionHandler()
            return
        }
        Self.backgroundHandlerLock.lock()
        Self.backgroundHandlers[identifier] = completionHandler
        Self.backgroundHandlerLock.unlock()
    }
}

@main
struct OrfeoApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var app: AppModel
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let model = AppModel()
        AppModel.shared = model
        QuickActionIntentBridge.handle = { AppActionRouter.shared.submit($0) }
        AppActionRouter.installShortcuts()
        _app = State(initialValue: model)
        // BGTaskScheduler registration must happen before launch finishes.
        BackgroundSync.register(
            work: { await model.performBackgroundSync() },
            cancel: { Task { @MainActor in model.cancelBackgroundSync() } }
        )
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(app.player)
                .environment(app.library)
                .environment(app.downloads)
                .environment(app.artwork)
                .environment(app.settings)
                .environment(app.network)
                .environment(app.syncStatus)
                .environment(app.hermes)
                .environment(app.discord)
                .environment(app.updates)
                .environment(LookStore.shared)
                .fontDesign(LookStore.shared.current.typeface.design)
                .fontWidth(LookStore.shared.current.typeWidth.width)
                .preferredColorScheme(DebugLaunch.appearanceOverride ?? LookStore.shared.current.appearance.colorScheme)

                .task { app.startIfNeeded() }
        }
        .commands { PlaybackCommands(player: app.player) }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active: app.handleForeground()
            case .background:
                app.scheduleBackgroundSync()
                app.backup.flushInBackground()
                AppActionRouter.installShortcuts()
            default: break
            }
        }
    }
}
