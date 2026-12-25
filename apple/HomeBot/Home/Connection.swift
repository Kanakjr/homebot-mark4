import Foundation
import Security

struct Server: Equatable {
    var origin: URL
    var key: String

    /// Accepts "my-mac.local:8321" or a full address. Plain http only inside the home network.
    static func parse(_ text: String) -> URL? {
        let raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return nil }
        let full = raw.contains("://") ? raw : (isHome(raw.split(separator: ":").first.map(String.init) ?? "") ? "http://" : "https://") + raw
        guard var c = URLComponents(string: full), let host = c.host, !host.isEmpty,
              c.scheme == "https" || (c.scheme == "http" && isHome(host)) else { return nil }
        c.path = ""; c.query = nil; c.fragment = nil; c.user = nil; c.password = nil
        return c.url
    }

    static func isHome(_ host: String) -> Bool {
        let h = host.lowercased()
        if h == "localhost" || h.hasSuffix(".local") { return true }
        let p = h.split(separator: ".").compactMap { Int($0) }
        guard p.count == 4 else { return false }
        return p[0] == 127 || p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && (16...31).contains(p[1]))
    }

    static var suggested: String { (Bundle.main.object(forInfoDictionaryKey: "HomeBotOrigin") as? String) ?? "" }

    /// For testing only: an address and key from the gitignored Private.xcconfig, used when nothing was typed in.
    static var builtIn: Server? {
        guard let k = Bundle.main.object(forInfoDictionaryKey: "HomeBotTestKey") as? String, !k.isEmpty, let u = parse(suggested) else { return nil }
        return Server(origin: u, key: k)
    }

    static func load() -> Server? { saved ?? builtIn }
    private static var saved: Server? {
        guard let s = UserDefaults.standard.string(forKey: "origin"), let u = URL(string: s), let k = Keychain.read() else { return nil }
        return Server(origin: u, key: k)
    }
    func save() { UserDefaults.standard.set(origin.absoluteString, forKey: "origin"); Keychain.write(key) }
    static func forget() { UserDefaults.standard.removeObject(forKey: "origin"); Keychain.delete() }
}

/// The API key lives only in the iPad's Keychain and never leaves this device in a backup.
enum Keychain {
    private static let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                              kSecAttrService as String: "dev.homebot.dashboard", kSecAttrAccount as String: "api-key"]
    static func read() -> String? {
        var q = base; q[kSecReturnData as String] = true
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func write(_ s: String) {
        delete()
        var q = base; q[kSecValueData as String] = Data(s.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
    static func delete() { SecItemDelete(base as CFDictionary) }
}

enum HomeError: Error, Equatable { case badKey, server(Int), unreachable, said(String) }

struct HomeClient {
    let server: Server
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 120 // each request sets its own, shorter limit
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    private func request(_ path: String, query: [URLQueryItem] = [], timeout: TimeInterval = 8) -> URLRequest {
        var c = URLComponents(url: server.origin, resolvingAgainstBaseURL: false)!
        c.path = path
        if !query.isEmpty { c.queryItems = query }
        var r = URLRequest(url: c.url!, timeoutInterval: timeout)
        r.setValue(server.key, forHTTPHeaderField: "X-API-Key")
        return r
    }

    private func send(_ r: URLRequest) async throws -> Data {
        let data: Data, resp: URLResponse
        do { (data, resp) = try await Self.session.data(for: r) } catch { throw HomeError.unreachable }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 { throw HomeError.badKey }
        guard (200..<300).contains(code) else {
            struct Refusal: Decodable { let detail: String }
            if [400, 409, 502, 503].contains(code), let r = try? JSONDecoder().decode(Refusal.self, from: data) { throw HomeError.said(r.detail) }
            throw HomeError.server(code)
        }
        return data
    }

    func get(_ path: String, _ query: [URLQueryItem] = [], timeout: TimeInterval = 8) async throws -> Data { try await send(request(path, query: query, timeout: timeout)) }
    func entities() async throws -> [Entity] {
        try JSONDecoder().decode(EntitiesReply.self, from: try await send(request("/api/entities"))).all
    }
    func energy() async throws -> [EnergyReply.Point] {
        try JSONDecoder().decode(EnergyReply.self, from: try await send(request("/api/energy", query: [.init(name: "hours", value: "24")]))).history
    }
    func post(_ path: String, _ body: [String: JSONValue], timeout: TimeInterval = 12) async throws -> Data {
        var r = request(path, timeout: timeout)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try JSONEncoder().encode(body)
        return try await send(r)
    }
    /// Speech to text on the Mac at home.
    func transcribe(_ m4a: Data) async throws -> String {
        struct Reply: Decodable { let text: String }
        var r = request("/api/transcribe", timeout: 30)
        r.httpMethod = "POST"; r.setValue("audio/mp4", forHTTPHeaderField: "Content-Type"); r.httpBody = m4a
        return try JSONDecoder().decode(Reply.self, from: try await send(r)).text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    func delete(_ path: String) async throws -> Data { var r = request(path); r.httpMethod = "DELETE"; return try await send(r) }
    func prints() async throws -> Data { try await send(request("/api/printer/prints", timeout: 5)) }
    func printPicture(_ id: String) async throws -> Data { try await send(request("/api/printer/prints/\(id)/picture.png", timeout: 8)) }
    func printModel(_ id: String) async throws -> Data { try await send(request("/api/printer/prints/\(id)/model", timeout: 20)) }
    /// The latest still picture of a camera.
    func frame(_ camera: String) async throws -> Data { try await send(request("/api/cameras/\(camera)/frame.jpeg", timeout: 5)) }
    func speakers() async throws -> [Speaker] {
        struct Reply: Decodable { let devices: [Speaker] }
        return try JSONDecoder().decode(Reply.self, from: try await send(request("/api/spotify/devices"))).devices.filter { $0.id != nil && $0.is_restricted != true }
    }
    /// Swaps connection details for live video; the picture then flows straight from the Mac.
    func video(_ stream: String, offer: String) async throws -> String {
        var r = request("/api/webrtc/\(stream)")
        r.httpMethod = "POST"; r.setValue("application/sdp", forHTTPHeaderField: "Content-Type"); r.httpBody = Data(offer.utf8)
        guard let s = String(data: try await send(r), encoding: .utf8), s.hasPrefix("v=") else { throw HomeError.server(0) }
        return s
    }
    func ask(_ text: String) async throws -> String {
        struct Reply: Decodable { let response: String }
        let d = try await post("/api/chat", ["message": .string(text), "session_id": .string("ipad")], timeout: 90)
        return try JSONDecoder().decode(Reply.self, from: d).response
    }
    func live(path: String = "/ws/events") -> URLSessionWebSocketTask {
        var r = request(path, timeout: 120)
        var c = URLComponents(url: r.url!, resolvingAgainstBaseURL: false)!
        c.scheme = c.scheme == "https" ? "wss" : "ws"
        r.url = c.url
        let t = Self.session.webSocketTask(with: r)
        t.maximumMessageSize = 8 << 20
        return t
    }
}
