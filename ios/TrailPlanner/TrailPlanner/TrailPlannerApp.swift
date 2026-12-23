import SwiftUI

@main
struct TrailPlannerApp: App {
    @StateObject private var engine = MapEngine()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView(engine: engine)
                .onOpenURL { engine.open(file: $0) }
        }
        .onChange(of: phase) { _, now in
            switch now {
            case .active: engine.wake()
            case .background: engine.sleep()
            default: break
            }
        }
    }
}
