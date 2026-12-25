import Foundation

/// A made-up home for looking around and for tests. Nothing here reaches a real device.
enum Demo {
    static let entities: [Entity] = [
        Entity("light.bedside", "on", ["model": .string("L530"), "brightness": .number(34), "color_temp": .number(2500)]),
        Entity("light.table_lamp", "on", ["model": .string("WiZ RGBW Tunable"), "brightness": .number(222), "color_temp_kelvin": .number(2700)]),
        Entity("switch.corner_lamp", "on", ["model": .string("WiZ Smart Socket")]),
        Entity("fan.air_purifier", "on", ["mode": .string("auto"), "temperature": .number(26), "humidity": .number(55), "pm25": .number(2), "filter_life_remaining": .number(0)]),
        Entity("switch.desk", "on", ["power": .number(96)]),
        Entity("switch.workstation", "on", ["power": .number(4)]),
        Entity("switch.monitor", "on", ["brightness": .number(70), "volume": .number(40), "muted": .bool(false), "input": .string("USB-C"), "mac_input": .string("USB-C")]),
        Entity("binary_sensor.room_door", "off", ["available": .bool(true)]),
        Entity("binary_sensor.bathroom_sensor", "unavailable"),
        Entity("sensor.room_temperature", "unavailable"),
        Entity("sensor.printer_status", "off", ["gcode_state": .string("offline")]),
        Entity("sensor.deco_connected_clients", "18.0"),
        Entity("media_player.spotify", "idle"),
    ]
    static let speakers = [Speaker(id: "1", name: "Echo Dot", type: "Speaker", is_active: true, is_restricted: false), Speaker(id: "2", name: "Second Echo Dot", type: "Speaker", is_active: false, is_restricted: false),
                           Speaker(id: "3", name: "Headphones", type: "Smartphone", is_active: false, is_restricted: false)]
    /// A song playing and a print running.
    static let busy: [Entity] = [
        Entity("media_player.spotify", "playing", ["media_title": .string("Sample song"), "media_artist": .string("Sample artist"), "media_duration": .number(215), "media_position": .number(86),
                                                   "volume_level": .number(0.4), "device_name": .string("Echo Dot"), "shuffle": .bool(false), "repeat": .string("off")]),
        Entity("switch.printer_chamber_light", "on"),
        Entity("camera.printer", "idle", ["has_frame": .bool(false)]),
        Entity("sensor.printer_status", "on", ["gcode_state": .string("running"), "subtask_name": .string("Sample planter"), "progress": .number(42), "current_layer": .number(118), "total_layers": .number(280),
            "remaining_minutes": .number(72), "nozzle_temp": .number(220), "nozzle_target": .number(220), "bed_temp": .number(60), "bed_target": .number(60), "chamber_temp": .number(34), "speed_level": .number(2),
            "ams_trays": .array([tray(0, "#2FBBA8", 64, true), tray(1, "#F4F1E8", 80), tray(2, "#2A2D3A", 35), .object(["id": .number(3), "empty": .bool(true)])])]),
    ]
    static let films = (1...10).map { Film(id: "sample\($0)", type: $0 % 4 == 0 ? "series" : "movie", title: "Sample film \($0)", year: 2016 + $0, rating: 7.1, minutes: 112, genres: ["Drama"]) }
    static let cinema = CinemaStore.Shelf(continue: [Going(id: "sample11", type: "movie", title: "Sample film", resume: true, progress: 0.35, minutesLeft: 66)],
                                          episodes: [Coming(id: "sample4", title: "Sample series", season: 2, episode: 5, name: "Sample episode", out: true)])
    static func screens(playing: Bool) -> [CinemaScreen] {
        [CinemaScreen(id: "sample", name: "Mac mini", desktop: true, playing: playing ? .init(id: "sample4", type: "series", title: "Sample series", season: 2, episode: 4, seconds: 138, duration: 3100, paused: false, volume: 40, age: 0,
                                                                                         segments: [.init(type: "intro", start: 92, end: 192), .init(type: "credits", start: 2915, end: 3100)]) : nil)]
    }
    static func filmCard(_ f: Film) -> FilmCard {
        FilmCard(overview: "This is where the story is told in a few lines.", saved: false, onServer: true, resume: false, episodes: f.isSeries ? (1...6).map { .init(season: 2, episode: $0, name: "Sample episode", airs: nil, out: $0 < 6, watched: $0 < 5) } : [])
    }
    static let shelves: Shelves = {
        func songs(_ n: String, _ r: Range<Int>) -> [Song] { r.map { Song(uri: "sample:\(n)\($0)", title: "Sample song \($0)", artist: "Sample artist", album: "Sample album", art: nil, seconds: 200) } }
        return Shelves(crates: [Crate(id: "repeat", name: "On repeat", note: "Last 4 weeks", songs: songs("a", 1..<9)), Crate(id: "film", name: "Film songs", note: "The ones you play most", songs: songs("b", 9..<16)),
                                Crate(id: "always", name: "Always yours", note: "The whole year", songs: songs("c", 16..<24))],
                       albums: [Tape(uri: "sample:album", name: "Sample album", by: "Sample artist", count: 9, art: nil)],
                       tapes: ["Morning", "Workshop", "Slow evening", "Road trip"].map { Tape(uri: "sample:" + $0, name: $0, by: "You", count: 24, art: nil) },
                       hours: .init(minutes: [4, 2, 0, 0, 0, 2, 14, 30, 52, 88, 110, 60, 40, 32, 28, 24, 30, 44, 38, 30, 34, 26, 12, 6], since: 1_790_000_000))
    }()
    private static func tray(_ id: Int, _ colour: String, _ left: Int, _ active: Bool = false) -> JSONValue {
        .object(["id": .number(Double(id)), "type": .string("PLA"), "color": .string(colour), "remain": .number(Double(left)), "active": .bool(active), "empty": .bool(false)])
    }
    static func power() -> [PowerHour] {
        let w: [Double] = [96, 72, 58, 42, 38, 36, 35, 34, 36, 42, 58, 74, 96, 118, 124, 112, 86, 92, 104, 131, 140, 122, 108, 100]
        return w.enumerated().map { PowerHour(start: Date().addingTimeInterval(Double($0.offset - 24) * 3600), watts: $0.element) }
    }
}
