import Foundation

/// The words and sums of the System page: containers, backups, the network and the days. The same rules as the dashboard's lib/system.ts.
struct Container: Decodable, Equatable, Identifiable {
    enum Health: Int { case bad, ok, off }
    let name, image, status: String, health: String?, uptime: String?
    var id: String { name }
    // Docker keeps the last health note of a container that was stopped long ago, so that alone means nothing.
    var state: Health { ["restarting", "dead"].contains(status) || status == "running" && health == "unhealthy" ? .bad : status == "running" ? .ok : .off }
    var words: String {
        switch state {
        case .bad: return status == "running" ? "Not healthy" : status == "restarting" ? "Restarting" : "Crashed"
        case .off: return "Stopped"
        case .ok:
            guard health != "starting", let u = uptime?.split(separator: " ").first, let unit = ["d": "day", "h": "hour", "m": "minute"][u.suffix(1)], let n = Int(u.dropLast()) else { return health == "starting" ? "Starting" : "Running" }
            return "Up \(n) \(unit)\(n == 1 ? "" : "s")"
        }
    }
    /// "homebot-cinema" as "Homebot cinema"
    var title: String { let t = name.replacingOccurrences(of: "-", with: " ").replacingOccurrences(of: "_", with: " "); return t.prefix(1).uppercased() + t.dropFirst() }
    /// Those in trouble first, those switched off last.
    static func sorted(_ all: [Container]) -> [Container] { all.sorted { ($0.state.rawValue, $0.name) < ($1.state.rawValue, $1.name) } }
}
struct TunnelRoute: Decodable, Equatable, Identifiable {
    let hostname, service: String
    var id: String { hostname }
    /// "transmission:9091" from "http://transmission:9091"
    var target: String { (service.components(separatedBy: "://").last ?? service).trimmingCharacters(in: ["/"]).replacingOccurrences(of: "host.docker.internal", with: "this Mac") }
}
struct BackupReport: Decodable, Equatable {
    struct Mirror: Decodable, Equatable { let last_sync, size: String? }
    struct Snapshots: Decodable, Equatable { struct One: Decodable, Equatable { let size, date: String }; let snapshots: [One]? }
    struct Copy: Equatable, Identifiable { let id, name: String, at: Date?, size: String, late: Bool }
    let gdrive_mirror: Mirror?, gdrive_snapshots: Snapshots?

    /// Each kind of backup, and whether it is overdue: a daily one after a day and a half, a weekly one after eight days.
    func copies(now: Date = Date()) -> [Copy] {
        func late(_ d: Date?, _ hours: Double) -> Bool { d.map { now.timeIntervalSince($0) > hours * 3600 } ?? true }
        var out: [Copy] = []
        if let m = gdrive_mirror { let d = Self.date(m.last_sync); out.append(Copy(id: "daily", name: "Daily copy on Drive", at: d, size: Self.size(m.size), late: late(d, 36))) }
        if let s = gdrive_snapshots {
            let last = (s.snapshots ?? []).map { (Self.date($0.date), $0.size) }.max { ($0.0 ?? .distantPast) < ($1.0 ?? .distantPast) }
            out.append(Copy(id: "weekly", name: "Weekly snapshot on Drive", at: last?.0, size: Self.size(last?.1), late: late(last?.0, 24 * 8)))
        }
        return out
    }
    /// The server's own local time, written without a zone.
    static func date(_ s: String?) -> Date? {
        guard let s else { return nil }
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX")
        for style in ["yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm"] { f.dateFormat = style; if let d = f.date(from: s.replacingOccurrences(of: "T", with: " ")) { return d } }
        return nil
    }
    static func size(_ s: String?) -> String { guard let s, let u = s.last, "KMGT".contains(u) else { return s ?? "" }; return "\(s.dropLast()) \(u)B" }
}
func ago(_ d: Date?, now: Date = Date()) -> String {
    guard let d else { return "Never" }
    let m = max(0, Int((now.timeIntervalSince(d) / 60).rounded())), h = Int((Double(m) / 60).rounded())
    return m < 2 ? "Just now" : m < 60 ? "\(m) minutes ago" : h == 1 ? "1 hour ago" : h < 36 ? "\(h) hours ago" : "\(Int((Double(h) / 24).rounded())) days ago"
}
struct ServerReport: Equatable { let containers: [Container], routes: [TunnelRoute], backups: [BackupReport.Copy] }

struct NetworkReport: Decodable, Equatable {
    struct Node: Decodable, Equatable { let friendly_name, state: String }
    struct Client: Decodable, Equatable, Identifiable {
        let entity_id, friendly_name, state, ip, connection_type: String, down_kbps, up_kbps: Double
        var id: String { entity_id }
        var link: String { ["band5": "5 GHz", "band2_4": "2.4 GHz", "band6": "6 GHz", "wired": "Cable"][connection_type] ?? "Wi-Fi" }
        var quiet: Bool { down_kbps + up_kbps < 1 }
        var symbol: String {
            let n = friendly_name.lowercased()
            for (words, s) in [(["ipad", "tab"], "ipad"), (["phone", "pixel", "galaxy", "oneplus"], "iphone"), (["cam"], "video"), (["echo", "alexa", "speaker", "sonos"], "hifispeaker"), (["xbox", "playstation"], "gamecontroller"), (["chromecast", "shield"], "tv"), (["bulb", "lamp", "light"], "lightbulb"), (["plug", "tapo"], "powerplug"), (["printer", "bambu"], "cube.transparent"), (["mac", "laptop", "server", "mini", "desktop"], "desktopcomputer")] where words.contains(where: n.contains) { return s }
            return "wifi"
        }
    }
    struct Point: Decodable, Equatable { let entity_id: String, value: Double, ts: String }
    let mesh_nodes: [Node], clients: [Client], bandwidth_history: [Point], stale: Bool?

    /// Down or up in equal steps up to now; a step nobody measured stays empty.
    func line(_ part: String, hours: Double, steps: Int, now: Date = Date()) -> [Double?] {
        let f = ISO8601DateFormatter(), size = hours * 3600 / Double(steps)
        var sum = Array(repeating: 0.0, count: steps), n = Array(repeating: 0.0, count: steps)
        for p in bandwidth_history where p.entity_id.contains(part) {
            guard let d = f.date(from: p.ts.hasSuffix("Z") ? p.ts : String(p.ts.prefix(19)) + "Z") else { continue } // sent as UTC without saying so
            let i = min(steps - 1, steps - 1 - Int((now.timeIntervalSince(d) / size).rounded(.down)))
            if i >= 0 { sum[i] += p.value; n[i] += 1 }
        }
        return zip(sum, n).map { $1 > 0 ? $0 / $1 : nil }
    }
}
/// The router counts in kilobytes a second.
func speed(_ kb: Double) -> (value: String, unit: String) {
    kb < 1000 ? ("\(kb < 1 ? 0 : Int(kb.rounded()))", "kB/s") : ((kb / 1000).formatted(.number.precision(.fractionLength(kb < 100_000 ? 1 : 0))), "MB/s")
}
func speedText(_ kb: Double) -> String { let s = speed(kb); return "\(s.value) \(s.unit)" }

struct InsightReport: Equatable {
    struct Row: Decodable, Equatable { let day: String, domain, entity_id: String?, events, avg, transitions: Double? }
    struct Day: Equatable, Identifiable { let id: Date, value: Double? }
    /// What people did, not what sensors and cameras measured.
    static let kinds = ["light": "Lamps", "media_player": "Music", "fan": "Air purifier", "switch": "Plugs", "binary_sensor": "Door and motion", "climate": "Heating"]
    let days: Int, activity, presence, network: [Row]

    var done: [Row] { activity.filter { Self.kinds[$0.domain ?? ""] != nil } }
    var byKind: [(name: String, count: Int)] {
        var sums: [String: Double] = [:]
        for r in done { sums[r.domain ?? "", default: 0] += r.events ?? 0 }
        let all: [(name: String, count: Int)] = sums.map { (name: Self.kinds[$0.key] ?? "", count: Int($0.value)) }
        return all.filter { $0.count > 0 }.sorted { $0.count != $1.count ? $0.count > $1.count : $0.name < $1.name }
    }
    /// One number for each of the last days, oldest first; a day without a record is nil.
    func perDay(_ rows: [Row], now: Date = Date(), _ value: (Row) -> Double) -> [Day] {
        let sums = Dictionary(grouping: rows) { String($0.day.prefix(10)) }.mapValues { $0.reduce(0) { $0 + value($1) } }
        let c = Calendar.current, f = Date.ISO8601FormatStyle(timeZone: .current).year().month().day()
        return (0..<days).map { i in let d = c.date(byAdding: .day, value: i - days + 1, to: c.startOfDay(for: now))!; return Day(id: d, value: sums[d.formatted(f)]) }
    }
    /// A door that opens and closes changes twice.
    func turns(_ entity: String) -> [Day] { perDay(presence.filter { $0.entity_id == entity }) { ($0.transitions ?? 0) / 2 } }
}

/// What HomeBot's own check of the server found.
struct HomeCheck: Decodable, Equatable {
    struct Finding: Decodable, Equatable, Identifiable { let id: String, level: Int, title, meaning, step: String }
    let state: String, checked, message: String?, wanted: Bool?, findings: [Finding]
    var worstFirst: [Finding] { findings.enumerated().sorted { ($1.element.level, $0.offset) < ($0.element.level, $1.offset) }.map(\.element) }
}

extension HomeStore {
    private func ask<T: Decodable>(_ path: String, _ q: [String: String] = [:], timeout: TimeInterval = 25) async throws -> T {
        guard let client else { throw HomeError.unreachable }
        return try JSONDecoder().decode(T.self, from: try await client.get(path, q.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }, timeout: timeout))
    }
    private func attempt<T: Decodable>(_ path: String) async -> Result<T, Error> { do { return .success(try await ask(path)) } catch { return .failure(error) } }
    func loadCheck() async {
        if demo { homeCheck = Demo.check; return }
        if let c: HomeCheck = try? await ask("/api/home-check", timeout: 60) { homeCheck = c }
    }
    /// "Check" or "Good" for the sidebar, once that is known.
    var checkWord: String? { homeCheck.flatMap { $0.state != "ok" || $0.wanted == false ? nil : $0.findings.isEmpty ? "Good" : "Check" } }

    /// Any part that this server does not have is simply empty; only when nothing answers is it a failure.
    func serverReport() async throws -> ServerReport {
        if demo { return Demo.server }
        struct C: Decodable { let containers: [Container] }
        struct R: Decodable { let routes: [TunnelRoute] }
        async let c: Result<C, Error> = attempt("/api/server/containers"), r: Result<R, Error> = attempt("/api/server/tunnel"), b: Result<BackupReport, Error> = attempt("/api/server/backups")
        let (cs, rs, bs) = await (c, r, b)
        if case .failure(let e) = cs, case .failure = rs, case .failure = bs { throw e }
        return ServerReport(containers: Container.sorted((try? cs.get())?.containers ?? []), routes: (try? rs.get())?.routes ?? [], backups: (try? bs.get())?.copies() ?? [])
    }
    func networkReport(_ range: String) async throws -> NetworkReport {
        if demo { return Demo.network(range) }
        return try await ask("/api/network", ["hours": ["day": "24", "week": "168"][range] ?? "720"])
    }
    func insightReport(_ range: String) async throws -> InsightReport {
        let days = range == "week" ? 7 : 30
        if demo { return Demo.insights(days) }
        struct R: Decodable { let data: [InsightReport.Row] }
        let hours = "\(days * 24)"
        async let a: R = ask("/api/analytics", ["metric": "activity", "hours": hours]), p: R = ask("/api/analytics", ["metric": "presence", "hours": hours]), n: R = ask("/api/analytics", ["metric": "network", "hours": hours])
        return InsightReport(days: days, activity: try await a.data, presence: try await p.data, network: try await n.data)
    }
}
extension Demo {
    static let check = HomeCheck(state: "ok", checked: "just now", message: nil, wanted: true, findings: [
        .init(id: "backup", level: 2, title: "Weekly snapshot failed", meaning: "Last good copy: 9 days ago.", step: "Start it again from the server."),
        .init(id: "sensor", level: 1, title: "The room thermometer is silent", meaning: "It has not reported for two days.", step: "Change its battery.")])
    static var server: ServerReport {
        func up(_ n: String, _ u: String) -> Container { .init(name: n, image: n, status: "running", health: nil, uptime: u) }
        return ServerReport(containers: Container.sorted([up("homebot-db", "12d 4h"), up("homebot-dashboard", "3h 10m"), up("home-photos", "12d 4h"), up("file-share", "12d 4h"), up("tunnel", "12d 4h"), up("home-cinema", "1d 2h"), .init(name: "notes", image: "notes", status: "running", health: "unhealthy", uptime: "2d 1h"), .init(name: "old-test", image: "old", status: "exited", health: nil, uptime: nil)]),
            routes: [("home", "this-mac:3001"), ("cinema", "home-cinema:3000"), ("photos", "home-photos:8080"), ("files", "file-share:80")].map { TunnelRoute(hostname: "\($0.0).example.com", service: "http://\($0.1)") },
            backups: [.init(id: "daily", name: "Daily copy on Drive", at: Date().addingTimeInterval(-9 * 3600), size: "12.4 GB", late: false), .init(id: "weekly", name: "Weekly snapshot on Drive", at: Date().addingTimeInterval(-9 * 86400), size: "9.8 GB", late: true)])
    }
    static func network(_ range: String) -> NetworkReport {
        let hours: Double = range == "day" ? 24 : range == "week" ? 168 : 720, f = ISO8601DateFormatter(), n = 120
        func c(_ name: String, _ i: Int, _ kind: String, _ down: Double = 0, _ up: Double = 0) -> NetworkReport.Client { .init(entity_id: name, friendly_name: name, state: "home", ip: "192.0.2.\(i)", connection_type: kind, down_kbps: down, up_kbps: up) }
        let points = (0..<n).flatMap { i -> [NetworkReport.Point] in
            let at = f.string(from: Date().addingTimeInterval(-hours * 3600 * Double(n - i) / Double(n))), x = Double(i)
            return [.init(entity_id: "download", value: 1800 + 1500 * sin(x / 9) + 900 * sin(x / 3.1), ts: at), .init(entity_id: "upload", value: 500 + 320 * sin(x / 7 + 1), ts: at)]
        }
        return NetworkReport(mesh_nodes: [.init(friendly_name: "Living room", state: "home"), .init(friendly_name: "Bedroom", state: "home")],
            clients: [c("Mac mini", 10, "wired", 4200, 310), c("iPad", 11, "band5", 860, 40), c("Phone", 12, "band5", 120, 12), c("Echo Dot", 13, "band2_4"), c("Bedside lamp", 14, "band2_4"), c("Room camera", 15, "band2_4", 4, 240), c("3D printer", 16, "band2_4"), c("Desk plug", 17, "band2_4")], bandwidth_history: points, stale: false)
    }
    static func insights(_ days: Int) -> InsightReport {
        let f = Date.ISO8601FormatStyle(timeZone: .current).year().month().day()
        func rows(_ make: (Double, String) -> [InsightReport.Row]) -> [InsightReport.Row] { (0..<days).flatMap { i in make(Double((i * 7) % 5), Date().addingTimeInterval(Double(i - days + 1) * 86400).formatted(f)) } }
        func act(_ d: String, _ k: String, _ n: Double) -> InsightReport.Row { .init(day: d, domain: k, entity_id: nil, events: n, avg: nil, transitions: nil) }
        return InsightReport(days: days, activity: rows { k, d in [act(d, "light", 18 + 6 * k), act(d, "media_player", 12 + 3 * k), act(d, "fan", 30 - 4 * k), act(d, "switch", 6 + k)] },
            presence: rows { k, d in [.init(day: d, domain: nil, entity_id: "binary_sensor.room_door", events: nil, avg: nil, transitions: 8 + 4 * k)] },
            network: rows { k, d in [.init(day: d, domain: nil, entity_id: "download", events: nil, avg: 1400 + 700 * k, transitions: nil)] })
    }
}
