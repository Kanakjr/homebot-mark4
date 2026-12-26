import Foundation

/// Any JSON value: HomeBot's `attributes` differ per device.
enum JSONValue: Codable, Equatable {
    case string(String), number(Double), bool(Bool), array([JSONValue]), object([String: JSONValue]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }

    var number: Double? {
        switch self {
        case .number(let v): return v
        case .string(let s): return Double(s)
        default: return nil
        }
    }
    var string: String? { if case .string(let s) = self { return s }; return nil }
    var list: [JSONValue]? { if case .array(let a) = self { return a }; return nil }
    subscript(_ key: String) -> JSONValue? { if case .object(let o) = self { return o[key] }; return nil }
    var bool: Bool? { if case .bool(let b) = self { return b }; return nil }
}

struct Entity: Codable, Equatable {
    var id: String
    var state: String
    var name: String?
    var attributes: [String: JSONValue]

    enum CodingKeys: String, CodingKey { case id = "entity_id", state, name = "friendly_name", attributes }

    init(_ id: String, _ state: String, _ attributes: [String: JSONValue] = [:]) {
        self.id = id; self.state = state; self.attributes = attributes
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        // Most states are text, but some sensors send a bare number.
        let raw = try c.decodeIfPresent(JSONValue.self, forKey: .state) ?? .null
        state = raw.string ?? raw.number.map { String($0) } ?? raw.bool.map { $0 ? "on" : "off" } ?? "unavailable"
        name = try c.decodeIfPresent(String.self, forKey: .name)
        attributes = try c.decodeIfPresent([String: JSONValue].self, forKey: .attributes) ?? [:]
    }

    var isAvailable: Bool { !["unavailable", "unknown", "offline"].contains(state) && attributes["available"]?.bool != false }
    func number(_ key: String) -> Double? { attributes[key]?.number }
}

struct EntitiesReply: Decodable {
    struct Domain: Decodable { let entities: [Entity] }
    let domains: [String: Domain]
    var all: [Entity] { domains.values.flatMap(\.entities) }
}

/// What the live channel sends. Unknown message types are ignored.
struct LiveMessage: Decodable {
    let type: String
    let entities: [Entity]?
    let entity: Entity?
}

struct TitlesReply: Decodable { let titles: [Film] }

struct EnergyReply: Decodable {
    struct Point: Decodable {
        let entity: String, value: Double, ts: String
        enum CodingKeys: String, CodingKey { case entity = "entity_id", value, ts }
    }
    let history: [Point]
}

/// Average watts for one hour, both plugs added together. `nil` when nothing was recorded.
struct PowerHour: Identifiable, Equatable {
    let start: Date
    let watts: Double?
    var id: Date { start }
}

enum PowerHistory {
    static func hours(from points: [EnergyReply.Point], now: Date = Date(), calendar: Calendar = .current) -> [PowerHour] {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC") // the server sends UTC without saying so
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        // Clock hours, so a bar labelled 9 PM holds 9 to 10 PM.
        let current = calendar.dateInterval(of: .hour, for: now)?.start ?? now
        func slot(_ d: Date) -> Int { Int(floor(d.timeIntervalSince(current) / 3600)) + 23 } // 23 is this hour
        var sums: [Int: [String: (Double, Int)]] = [:]
        for p in points {
            guard let d = f.date(from: p.ts) else { continue }
            let s = slot(d)
            guard (0..<24).contains(s) else { continue }
            let old = sums[s]?[p.entity] ?? (0, 0)
            sums[s, default: [:]][p.entity] = (old.0 + p.value, old.1 + 1)
        }
        return (0..<24).map { i in
            PowerHour(start: current.addingTimeInterval(Double(i - 23) * 3600),
                      watts: sums[i].map { $0.values.reduce(0) { $0 + $1.0 / Double($1.1) } })
        }
    }
}
