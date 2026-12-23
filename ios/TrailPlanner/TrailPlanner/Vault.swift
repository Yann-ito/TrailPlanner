import Foundation

/// Double des lieux, tracés et réglages dans un fichier de l'application, inclus dans la sauvegarde de l'iPhone.
/// Si iOS vide le stockage de la carte, tout est remis en place au lancement suivant.
@MainActor
final class Vault {
    private let file: URL
    private var values: [String: String]
    private var pending: Task<Void, Never>?

    init(folder: URL = .applicationSupportFolder) {
        file = folder.appendingPathComponent("carnet.json")
        values = (try? JSONDecoder().decode([String: String].self, from: Data(contentsOf: file))) ?? [:]
    }

    /// Exécuté avant la carte : rétablit ce qui manque, puis recopie chaque enregistrement ici
    var bootScript: String {
        let json = (try? JSONEncoder().encode(values)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return """
        (() => {
          const saved = \(json.safeForScript);
          const ours = (k) => String(k).startsWith("trailplanner.");
          const post = (key, value) => window.webkit.messageHandlers.trail.postMessage({ cmd: "save", key, value });
          try {
            for (const [k, v] of Object.entries(saved)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
            const { setItem, removeItem } = Storage.prototype;
            Storage.prototype.setItem = function (k, v) { setItem.call(this, k, v); if (this === localStorage && ours(k)) post(String(k), String(v)); };
            Storage.prototype.removeItem = function (k) { removeItem.call(this, k); if (this === localStorage && ours(k)) post(String(k), null); };
          } catch (e) { console.warn(e); }
        })();
        """
    }

    func set(_ value: String?, for key: String) {
        guard values[key] != value else { return }
        values[key] = value
        pending?.cancel()
        pending = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 800_000_000)
            guard !Task.isCancelled else { return }
            self?.flush()
        }
    }

    func flush() {
        pending?.cancel()
        pending = nil
        guard let data = try? JSONEncoder().encode(values) else { return }
        try? data.write(to: file, options: .atomic)
    }
}

extension URL {
    static var applicationSupportFolder: URL {
        let manager = FileManager.default
        let base = manager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let folder = base.appendingPathComponent("TrailPlanner", isDirectory: true)
        try? manager.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }
}
