import SwiftUI
import WebKit

/// La carte occupe tout l'écran. Le logo reste affiché jusqu'à ce qu'elle soit prête.
struct RootView: View {
    @ObservedObject var engine: MapEngine
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Color("LaunchBackground").ignoresSafeArea()
            WebContainer(webView: engine.webView)
                .ignoresSafeArea()
                .opacity(engine.isReady ? 1 : 0)
            if let problem = engine.problem {
                ContentUnavailableView {
                    Label("La carte ne s'ouvre pas", systemImage: "map")
                } description: {
                    Text(problem)
                } actions: {
                    Button("Réessayer") { engine.load() }
                        .buttonStyle(.borderedProminent)
                }
            } else if !engine.isReady {
                VStack(spacing: 20) {
                    Image("Logo")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 104, height: 104)
                        .accessibilityHidden(true)
                    ProgressView()
                        .accessibilityLabel("Chargement de la carte")
                }
            }
        }
        .tint(Color("AccentColor"))
        .animation(reduceMotion ? nil : .easeOut(duration: 0.35), value: engine.isReady)
    }
}

private struct WebContainer: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
