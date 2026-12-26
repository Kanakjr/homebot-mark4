import CryptoKit
import UIKit

/// What HomeBot last said, on disk, so the app never opens empty. Raw replies, one file for each question, a folder for each server.
final class DiskCache {
    let root: URL
    private let limit: Int
    private let queue = DispatchQueue(label: "dev.homebot.cache", qos: .utility) // one at a time, so a wipe comes after every write before it
    static var standard: DiskCache? { FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first.map { DiskCache($0) } }

    init(_ root: URL, limit: Int = 24 << 20) { self.root = root; self.limit = limit }

    private var pages: URL { root.appendingPathComponent("homebot-pages") }
    private var home: URL { root.appendingPathComponent("home.json") }
    private static func name(_ s: String) -> String { SHA256.hash(data: Data(s.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined() }
    func file(_ key: String, _ origin: URL) -> URL { pages.appendingPathComponent(Self.name(origin.absoluteString)).appendingPathComponent(Self.name(key)) }

    func read(_ key: String, _ origin: URL) -> (data: Data, at: Date)? {
        let u = file(key, origin)
        guard let at = changed(u), let d = try? Data(contentsOf: u) else { return nil }
        return (d, at)
    }
    /// How long ago this was last heard.
    func age(_ key: String, _ origin: URL) -> TimeInterval? { changed(file(key, origin)).map { Date().timeIntervalSince($0) } }
    private func changed(_ u: URL) -> Date? { (try? FileManager.default.attributesOfItem(atPath: u.path))?[.modificationDate] as? Date }

    func write(_ data: Data, _ key: String, _ origin: URL) {
        let u = file(key, origin)
        queue.async { [self] in put(data, u); trim() }
    }
    func remove(_ key: String, _ origin: URL) { let u = file(key, origin); queue.sync { try? FileManager.default.removeItem(at: u) } }

    func readHome() -> Data? { try? Data(contentsOf: home) }
    func writeHome(_ data: Data) { queue.async { [self] in put(data, home) } }

    func wipe() { queue.sync { try? FileManager.default.removeItem(at: pages); try? FileManager.default.removeItem(at: home) } }
    /// Waits for the writes so far, before the app is put to sleep.
    func flush() { queue.sync {} }

    private func put(_ data: Data, _ u: URL) {
        try? FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: u, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    /// Past reports pile up, so the oldest go first once it is all too big.
    private func trim() {
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey]
        guard let all = FileManager.default.enumerator(at: pages, includingPropertiesForKeys: Array(keys))?.allObjects as? [URL] else { return }
        var files = all.compactMap { u -> (url: URL, size: Int, at: Date)? in
            guard let v = try? u.resourceValues(forKeys: keys), v.isRegularFile == true else { return nil }
            return (u, v.fileSize ?? 0, v.contentModificationDate ?? .distantPast)
        }
        var total = files.reduce(0) { $0 + $1.size }
        guard total > limit else { return }
        files.sort { $0.at < $1.at }
        for f in files where total > limit { try? FileManager.default.removeItem(at: f.url); total -= f.size }
    }
}

/// One question for HomeBot and how to read the answer. A kept answer is read the same way as a live one.
struct Ask<T> {
    let path: String
    var query: [String: String] = [:]
    var tag = "" // part of the name it is kept under but not of the request: "today" means another day tomorrow
    var timeout: TimeInterval = 8
    let read: (Data) throws -> T

    var items: [URLQueryItem] { query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
    var key: String { path + "?" + items.map { "\($0.name)=\($0.value ?? "")" }.joined(separator: "&") + (tag.isEmpty ? "" : "#" + tag) }
    var erased: Ask<Any> { Ask<Any>(path: path, query: query, tag: tag, timeout: timeout) { try read($0) } }
}

extension Ask where T: Decodable {
    init(_ path: String, _ query: [String: String] = [:], tag: String = "", timeout: TimeInterval = 8, snake: Bool = false) {
        self.init(path: path, query: query, tag: tag, timeout: timeout) { data in
            let d = JSONDecoder(); if snake { d.keyDecodingStrategy = .convertFromSnakeCase }
            return try d.decode(T.self, from: data)
        }
    }
}

/// A report made of one or more answers.
struct Source<T> {
    let asks: [Ask<Any>]
    var keep: TimeInterval = 86400 // older than this is not worth showing
    let sample: () -> T
    /// One value for each question, nil where it went unanswered.
    let build: ([Any?]) throws -> T
    var id: String { asks.map(\.key).joined(separator: " ") }
}

extension Source {
    init(_ ask: Ask<T>, keep: TimeInterval = 86400, sample: @escaping () -> T) {
        self.init(asks: [ask.erased], keep: keep, sample: sample) { guard let v = $0[0] as? T else { throw HomeError.unreachable }; return v }
    }
}

extension HomeStore {
    /// Decoding happens here, away from the screen.
    nonisolated static func off<T>(_ read: (Data) throws -> T, _ data: Data) async throws -> T { try read(data) }

    /// The answer kept from last time. A file that no longer reads is deleted and forgotten.
    func saved<T>(_ ask: Ask<T>, within: TimeInterval = .infinity) -> (value: T, at: Date)? {
        guard !demo, let disk, let origin = client?.server.origin, let kept = disk.read(ask.key, origin), Date().timeIntervalSince(kept.at) <= within else { return nil }
        do { return (try ask.read(kept.data), kept.at) } catch { disk.remove(ask.key, origin); return nil }
    }

    /// Asks HomeBot, and keeps the answer once it has proved readable. An answer for a server that has since been left is dropped.
    func get<T>(_ ask: Ask<T>, keep: Bool = true) async throws -> T {
        guard let client else { throw HomeError.unreachable }
        fetching.insert(ask.key); defer { fetching.remove(ask.key) }
        let data = try await client.get(ask.path, ask.items, timeout: ask.timeout)
        let value = try await Self.off(ask.read, data)
        guard self.client?.server == client.server else { throw CancellationError() }
        if keep { disk?.write(data, ask.key, client.server.origin) }
        return value
    }
    /// Keeps an answer that came back from a change.
    func keep<T>(_ data: Data, as ask: Ask<T>) { if !demo, let origin = client?.server.origin { disk?.write(data, ask.key, origin) } }
    func drop<T>(_ ask: Ask<T>) { if !demo, let origin = client?.server.origin { disk?.remove(ask.key, origin) } }
    /// Whether this was heard in the last few minutes, or is being asked right now.
    func isFresh(_ key: String, _ seconds: TimeInterval = 300) -> Bool {
        if fetching.contains(key) { return true }
        guard let disk, let origin = client?.server.origin, let age = disk.age(key, origin) else { return false }
        return age < seconds
    }

    /// A report as it was last seen: from memory, else from disk.
    func known<T>(_ s: Source<T>) -> T? {
        guard !demo else { return nil }
        if let m = memo[s.id], Date().timeIntervalSince(m.at) <= s.keep { return m.value as? T }
        let parts = s.asks.map { saved($0, within: s.keep) }
        guard !parts.contains(where: { $0 == nil }), let value = try? s.build(parts.map { $0?.value }) else { return nil }
        memo[s.id] = (value, parts.compactMap { $0?.at }.min() ?? Date())
        return value
    }

    /// A report from HomeBot. Its questions go out together; a part this server does not have is simply empty.
    func fetch<T>(_ s: Source<T>) async throws -> T {
        if demo { return s.sample() }
        let server = client?.server
        let tasks = s.asks.map { ask in Task { @MainActor in try await get(ask) } }
        var parts: [Any?] = [], failure: Error?
        for t in tasks {
            var part: Any? = nil
            do { let v: Any = try await withTaskCancellationHandler(operation: { try await t.value }, onCancel: { t.cancel() }); part = v } catch { failure = failure ?? error }
            parts.append(part)
        }
        if let failure, parts.allSatisfy({ $0 == nil }) { throw failure }
        let value: T
        do { value = try s.build(parts) } catch { throw failure ?? error } // why it could not be built is what matters
        guard client?.server == server else { throw CancellationError() } // left or forgotten meanwhile
        memo[s.id] = (value, Date())
        return value
    }
}

/// Every question whose answer is kept for next time.
enum Asks {
    static let modes = Ask<ModesReply>("/api/modes")
    static let colours = Ask<ColoursReply>("/api/colours")
    static let energy = Ask<EnergyReply>("/api/energy", ["hours": "24"])
    static let needs = Ask<NeedsReply>("/api/history/attention", timeout: 25, snake: true)
    static let check = Ask<HomeCheck>("/api/home-check", timeout: 60)
    static let shelves = Ask<Shelves>("/api/music", timeout: 30)
    static let cinema = Ask<CinemaStore.Shelf>("/api/cinema/home", timeout: 25)
    static let kitchen = Ask<KitchenState>("/api/kitchen")
    static let book = Ask<KitchenBook>("/api/kitchen/book", timeout: 12)
    static let routines = Ask<RoutinesReply>("/api/routines")
    static let prints = Ask<PrintsReply>("/api/printer/prints", timeout: 5)
    static func titles(_ mood: String, _ type: String? = nil, _ query: String = "") -> Ask<TitlesReply> {
        var q = ["mood": mood]
        q["type"] = type
        if !query.isEmpty { q["q"] = query }
        return Ask("/api/cinema/titles", q, timeout: 25)
    }
    static func picture(_ id: String) -> Ask<UIImage> {
        Ask(path: "/api/printer/prints/\(id)/picture.png") { guard let i = UIImage(data: $0) else { throw HomeError.server(0) }; return i }
    }
}
