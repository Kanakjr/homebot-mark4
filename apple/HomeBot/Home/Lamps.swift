import SwiftUI

/// What a lamp is showing: one of HomeBot's choices, or a colour that is none of them (set by voice, say),
/// with what the lamp reports for it, if it says.
enum LampColour: Equatable {
    case choice(String), other([Int]?)
    /// Whether this report is what was wished for. A lamp can report a colour a shade off, or dimmer, than the
    /// one it was given. A colour we never knew is never sent, so anything the lamp says will do.
    func looks(like wished: LampColour) -> Bool {
        if wished == .other(nil) { return true }
        guard case .other(let a) = self, case .other(let b) = wished,
              let a = a.flatMap(ColourChoice.full), let b = b.flatMap(ColourChoice.full) else { return self == wished }
        return ColourChoice.distance(a, b) <= 24
    }
}

/// A colour to pick. HomeBot owns the list (GET /api/colours); `builtIn` is a copy of it for the sample home,
/// for offline and for a HomeBot too old to say. A pair gives each lamp its own colour.
struct ColourChoice: Decodable, Identifiable, Equatable {
    /// What one lamp shows for a choice: a white in kelvin, or a colour. `swatch` is for the screen only.
    struct Look: Decodable, Equatable {
        let entity: String
        var kelvin: Int?, rgb: [Int]?
        let swatch: String
        enum CodingKeys: String, CodingKey { case entity = "entity_id", kelvin, rgb, swatch }
        var colour: Color { Color(hex: UInt32(swatch.dropFirst(), radix: 16) ?? 0xC9CCD6) }
    }
    let id: String, name: String, kind: String
    let lamps: [Look]

    /// A lamp on a plug has no colour of its own, so it borrows the first lamp's.
    func look(_ lamp: Lamp) -> Look? { lamps.first { $0.entity == lamp.entity } ?? (lamp.dims ? nil : lamps.first) }
    /// Colour and warm light switch the accent lamp off (HomeBot does the same by itself).
    var quietsCorner: Bool { lamps.contains { $0.rgb != nil || ($0.kelvin.map { $0 <= 2700 } ?? false) } }

    static func distance(_ a: [Int], _ b: [Int]) -> Int { zip(a, b).map { abs($0 - $1) }.max() ?? 255 }
    /// The same colour at full strength, or nil for black or a broken reading.
    static func full(_ rgb: [Int]) -> [Int]? {
        guard rgb.count == 3, let top = rgb.max(), top > 0 else { return nil }
        return rgb.map { Int((Double(max(0, $0)) * 255 / Double(top)).rounded()) }
    }

    static let builtIn: [ColourChoice] = {
        let table = Lamp.table.entity, bedside = Lamp.bedside.entity
        func white(_ name: String, _ kelvin: Int, _ swatch: String) -> ColourChoice {
            ColourChoice(id: name.lowercased(), name: name, kind: "white", lamps: [table, bedside].map { Look(entity: $0, kelvin: kelvin, swatch: swatch) })
        }
        func pair(_ name: String, _ t: [Int], _ b: [Int], _ st: String, _ sb: String) -> ColourChoice {
            ColourChoice(id: name.lowercased(), name: name, kind: "colour", lamps: [Look(entity: table, rgb: t, swatch: st), Look(entity: bedside, rgb: b, swatch: sb)])
        }
        return [
            white("Candle", 2200, "#FF9434"), white("Warm", 2700, "#FFB760"), white("White", 4000, "#FFDCAE"), white("Daylight", 6500, "#D3E2FF"),
            pair("Ember", [255, 25, 0], [255, 106, 16], "#FF2A12", "#FF6A10"),
            pair("Sunset", [255, 106, 0], [255, 46, 122], "#FF7A1A", "#FF2E7A"),
            pair("Rose", [255, 0, 92], [255, 122, 176], "#FF2E7A", "#FF7AB0"),
            pair("Violet", [122, 0, 255], [74, 92, 255], "#9A3CFF", "#4A5CFF"),
            pair("Ocean", [0, 87, 255], [24, 225, 255], "#1E6BFF", "#17D4F0"),
            pair("Forest", [0, 255, 100], [25, 255, 223], "#1FD968", "#14C9B0"),
        ]
    }()
}

struct ColoursReply: Decodable { let colours: [ColourChoice] }

extension Array where Element == ColourChoice {
    func look(_ colour: LampColour, _ lamp: Lamp) -> ColourChoice.Look? {
        guard case .choice(let id) = colour else { return nil }
        return first { $0.id == id }?.look(lamp)
    }
    /// Whether this is coloured light rather than a white.
    func isColour(_ colour: LampColour, _ lamp: Lamp) -> Bool {
        if case .other = colour { return true }
        return look(colour, lamp)?.rgb != nil
    }
    /// The white actually sent: lamps differ in how warm they can go.
    func kelvin(_ colour: LampColour, _ lamp: Lamp, in range: ClosedRange<Int>) -> Int? {
        look(colour, lamp)?.kelvin.map { Swift.min(Swift.max($0, range.lowerBound), range.upperBound) }
    }
    /// The nearest named white for a white the lamp reports.
    func nearest(kelvin k: Double, _ lamp: Lamp, in range: ClosedRange<Int>) -> LampColour {
        let whites = compactMap { c in kelvin(.choice(c.id), lamp, in: range).map { (id: c.id, off: abs(Double($0) - k)) } }
        return whites.min { $0.off < $1.off }.map { .choice($0.id) } ?? .other(nil)
    }
    /// The named colour closest to the one the lamp reports, if any is close enough to call it that.
    func nearest(rgb: [Int]?, _ lamp: Lamp) -> LampColour {
        guard let rgb, let full = ColourChoice.full(rgb) else { return .other(nil) }
        let near = compactMap { c in c.look(lamp)?.rgb.map { (id: c.id, off: ColourChoice.distance($0, full)) } }.min { $0.off < $1.off }
        guard let near, near.off <= 24 else { return .other(rgb) }
        return .choice(near.id)
    }
    /// What to draw for a lamp.
    func swatch(_ colour: LampColour, _ lamp: Lamp) -> Color {
        if case .other(let rgb) = colour, let full = rgb.flatMap(ColourChoice.full) {
            return Color(.sRGB, red: Double(full[0]) / 255, green: Double(full[1]) / 255, blue: Double(full[2]) / 255)
        }
        return look(colour, lamp)?.colour ?? Color(hex: 0xC9CCD6)
    }
}

struct LampState: Equatable {
    var on: Bool
    var percent: Int
    var colour: LampColour
}

/// A lamp of this home. HomeBot says which there are and what each is for; the role decides how it is drawn.
struct Lamp: Codable, Hashable, Identifiable {
    let role: String, entity: String, name: String
    /// False for a lamp on a smart plug, which is only on or off.
    let dims: Bool
    var id: String { entity }
    enum CodingKeys: String, CodingKey { case role, entity = "entity_id", name, dims }

    // The sample home's.
    static let bedside = Lamp(role: "bedside_light", entity: "light.bedside", name: "Bedside", dims: true)
    static let table = Lamp(role: "main_light", entity: "light.table_lamp", name: "Table", dims: true)
    static let corner = Lamp(role: "accent_light", entity: "switch.corner_lamp", name: "Corner", dims: false)

    /// The lamp HomeBot switches off for coloured and warm light.
    var isAccent: Bool { role == "accent_light" }
    var symbol: String { ["bedside_light": "lamp.table.fill", "main_light": "lamp.desk.fill"][role] ?? "lamp.floor.fill" }
    /// Where the label sits on the room picture, as a share of its size.
    var spot: UnitPoint { ["bedside_light": UnitPoint(x: 0.30, y: 0.22), "main_light": UnitPoint(x: 0.505, y: 0.10)][role] ?? UnitPoint(x: 0.82, y: 0.24) }
    /// Its light in the room picture.
    var layer: String { ["bedside_light": "room-bed", "main_light": "room-table"][role] ?? "room-corner" }

    static func kelvinRange(_ e: Entity) -> ClosedRange<Int> {
        let lo = Int(e.number("min_color_temp_kelvin") ?? 2500), hi = Int(e.number("max_color_temp_kelvin") ?? 6500)
        return lo...max(lo, hi)
    }

    /// The white and the colour a lamp reports, when they are real ones. HomeBot sends null for the one not in use.
    static func kelvin(of e: Entity) -> Double? { (e.number("color_temp_kelvin") ?? e.number("color_temp")).flatMap { $0 > 0 ? $0 : nil } }
    static func rgb(of e: Entity) -> [Int]? {
        let v = e.attributes["rgb_color"]?.list?.compactMap(\.number) ?? []
        return v.count == 3 ? v.map { Int($0.rounded()) } : nil
    }

    /// `coloured` settles which of the two is current when a lamp reports both a colour and a white:
    /// an older HomeBot keeps the old value of whichever one is no longer in use.
    func state(from e: Entity, coloured: Bool? = nil, colours: [ColourChoice] = ColourChoice.builtIn) -> LampState? {
        guard e.isAvailable else { return nil }
        let colour: LampColour, rgb = Lamp.rgb(of: e)
        if !dims { colour = .choice("warm") }
        else if let k = Lamp.kelvin(of: e), coloured != true || rgb == nil { colour = colours.nearest(kelvin: k, self, in: Lamp.kelvinRange(e)) }
        else { colour = colours.nearest(rgb: rgb, self) }
        return LampState(on: e.state == "on", percent: dims ? Lamp.percent(of: e) : 100, colour: colour)
    }

    /// WiZ lamps report 0-255, Tapo lamps 1-100.
    static func usesByteScale(_ e: Entity) -> Bool { e.attributes["model"]?.string?.hasPrefix("WiZ") == true }
    static func percent(of e: Entity) -> Int {
        let raw = e.number("brightness") ?? 100
        return max(1, min(100, Int((usesByteScale(e) ? raw / 255 * 100 : raw).rounded())))
    }
    static func brightnessValue(percent: Int, byteScale: Bool) -> Int {
        let p = max(1, min(100, percent))
        return byteScale ? Int((Double(p) / 100 * 255).rounded()) : p
    }
}

/// A room mode. HomeBot owns the list (GET /api/modes) and sets the lamps itself; `builtIn` is a copy of it
/// for the sample home, for offline and for a HomeBot too old to say.
struct RoomMode: Decodable, Identifiable, Equatable {
    struct Want: Decodable, Equatable {
        let entity: String, on: Bool
        var percent: Int?, kelvin: Int?
        enum CodingKeys: String, CodingKey { case entity = "entity_id", on, percent, kelvin }
        /// What the lamp should show once the mode has reached it.
        func state(of lamp: Lamp, from now: LampState, range: ClosedRange<Int>, colours: [ColourChoice]) -> LampState {
            var s = now
            s.on = on
            if on, lamp.dims {
                if let percent { s.percent = percent }
                if let kelvin { s.colour = colours.nearest(kelvin: Double(min(max(kelvin, range.lowerBound), range.upperBound)), lamp, in: range) }
            }
            return s
        }
    }
    let id: String, name: String, symbol: String, detail: String
    let lamps: [Want]
    var purifier: String?

    static let builtIn: [RoomMode] = {
        func on(_ lamp: Lamp, _ percent: Int? = nil, _ kelvin: Int? = nil) -> Want { Want(entity: lamp.entity, on: true, percent: percent, kelvin: kelvin) }
        func off(_ lamp: Lamp) -> Want { Want(entity: lamp.entity, on: false) }
        return [
            RoomMode(id: "bright", name: "Bright", symbol: "sun.max", detail: "Everything on, warm white", lamps: [on(.table, 100, 2700), on(.bedside, 100, 2700), on(.corner)]),
            RoomMode(id: "study", name: "Study", symbol: "book", detail: "Table full, bedside 40%, corner on", lamps: [on(.table, 100, 2700), on(.bedside, 40, 2700), on(.corner)], purifier: "silent"),
            RoomMode(id: "relax", name: "Relax", symbol: "flame", detail: "Low candle light, corner off", lamps: [on(.table, 40, 2200), on(.bedside, 30, 2200), off(.corner)]),
            RoomMode(id: "movie", name: "Movie", symbol: "play.rectangle", detail: "Bedside 10%, the rest off", lamps: [off(.table), on(.bedside, 10, 2200), off(.corner)], purifier: "silent"),
            RoomMode(id: "goodnight", name: "Goodnight", symbol: "moon", detail: "All lamps off", lamps: [off(.table), off(.bedside), off(.corner)], purifier: "silent"),
        ]
    }()
}

struct ModesReply: Decodable { let modes: [RoomMode] }

/// What HomeBot says after setting a mode. `failed` holds the names of what did not change.
struct ModeReply: Decodable { let status: String, failed: [String]; var active: String? }
