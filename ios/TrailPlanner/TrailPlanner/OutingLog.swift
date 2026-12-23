import Foundation

/// Journal de la sortie en cours : une ligne JSON par position, écrite aussitôt.
/// Il survit à la mise en veille de la carte et à la fermeture de l'application.
@MainActor
final class OutingLog {
    private let file: URL
    private var id: String
    private var entries: [[String: Any]] = []
    private var handle: FileHandle?
    private static let idKey = "outing.id"

    init(folder: URL = .applicationSupportFolder) {
        file = folder.appendingPathComponent("outing.jsonl")
        id = UserDefaults.standard.string(forKey: Self.idKey) ?? ""
        guard !id.isEmpty, let text = try? String(contentsOf: file, encoding: .utf8) else { return }
        entries = text.split(separator: "\n").compactMap { line in
            (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any]
        }
    }

    func open(_ newID: String) {
        if newID != id {
            id = newID
            entries = []
            try? handle?.close()
            handle = nil
            try? FileManager.default.removeItem(at: file)
            UserDefaults.standard.set(newID, forKey: Self.idKey)
        }
        guard !id.isEmpty, handle == nil else { return }
        if !FileManager.default.fileExists(atPath: file.path) {
            // lisible écran verrouillé, sinon l'écriture échouerait dans la poche
            _ = FileManager.default.createFile(atPath: file.path, contents: nil, attributes: OutingLog.attributes)
        }
        handle = try? FileHandle(forWritingTo: file)
        _ = try? handle?.seekToEnd()
    }

    /// Numérote la position et l'ajoute au journal
    func append(_ fix: [String: Any]) -> [String: Any] {
        var numbered = fix
        numbered["seq"] = lastSeq + 1
        entries.append(numbered)
        if var data = try? JSONSerialization.data(withJSONObject: numbered) {
            data.append(0x0A)
            try? handle?.write(contentsOf: data)
        }
        return numbered
    }

    func fixes(after seq: Int) -> [[String: Any]] {
        entries.filter { Self.seq($0) > seq }
    }

    private var lastSeq: Int { entries.last.map(Self.seq) ?? 0 }
    nonisolated private static func seq(_ fix: [String: Any]) -> Int { (fix["seq"] as? NSNumber)?.intValue ?? fix["seq"] as? Int ?? 0 }

    #if os(iOS)
    private static let attributes: [FileAttributeKey: Any]? = [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    #else
    private static let attributes: [FileAttributeKey: Any]? = nil
    #endif
}
