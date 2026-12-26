import Foundation

/// What this home has: which lamps, plugs, sensors, cameras and other parts. HomeBot owns it (GET /api/home-layout).
/// The app shows only what is in here. `sample` is the sample home, and stands in for a HomeBot too old to say.
struct HomeLayout: Codable, Equatable {
    struct Plug: Codable, Equatable, Identifiable {
        let entity: String, name: String
        /// Locked on: nothing may switch it off.
        let protected: Bool
        var id: String { entity }
        enum CodingKeys: String, CodingKey { case entity = "entity_id", name, protected }
    }
    struct Camera: Codable, Equatable {
        let kind: String, entity: String, stream: String, name: String
        enum CodingKeys: String, CodingKey { case kind, entity = "entity_id", stream, name }
    }
    var room: String
    var lamps: [Lamp]
    var purifier: String?
    var plugs: [Plug]
    var sensors: [String: String]
    var cameras: [Camera]
    var parts: [String]

    func has(_ part: String) -> Bool { parts.contains(part) }
    var roomCamera: Camera? { cameras.first { $0.kind == "room" } }
    var printerCamera: Camera? { cameras.first { $0.kind == "printer" } }
    /// "Desk and Workstation"
    var plugNames: String { plugs.map(\.name).formatted(.list(type: .and).locale(Locale(identifier: "en_GB"))) }
    /// Something to ask that this home can do.
    var example: String { lamps.first(where: \.dims).map { "Dim the \($0.name.lowercased()) lamp" } ?? "What can you do?" }
    var talkExamples: [String] { [example] + (plugs.isEmpty ? [] : ["How much power this week?"]) + (has("cinema") ? ["What should I watch tonight?"] : []) }
    var timerExamples: [String] {
        (lamps.isEmpty ? [] : ["Lights off every night at 11 pm", "Fade the lights out over 20 minutes", "Wake me with light at 7 am", "\(lamps[0].name) on for 30 minutes"]) + (has("printer") ? ["Tell me when the print finishes"] : [])
    }

    /// Whether a day has anything to draw, and anything to count.
    var hasDay: Bool { !lamps.isEmpty || sensors["door"] != nil || purifier != nil || has("music") }
    var hasTotals: Bool { !lamps.isEmpty || sensors["door"] != nil || purifier != nil || !plugs.isEmpty }

    /// The pages worth showing, in the order of the sidebar.
    var pages: [Page] {
        Page.allCases.filter {
            switch $0 {
            case .home, .today, .kitchen, .routines, .devices: return true
            case .lights: return !lamps.isEmpty
            case .air: return purifier != nil
            case .power: return !plugs.isEmpty
            case .camera: return roomCamera != nil
            case .monitor, .music, .cinema, .printer: return has($0.rawValue)
            }
        }
    }

    static let nothing = HomeLayout(room: "Room", lamps: [], purifier: nil, plugs: [], sensors: [:], cameras: [], parts: [])
    static let sample = HomeLayout(
        room: "Bedroom", lamps: [.bedside, .table, .corner], purifier: "fan.air_purifier",
        plugs: [Plug(entity: "switch.desk", name: "Desk", protected: true), Plug(entity: "switch.workstation", name: "Workstation", protected: true)],
        sensors: ["temperature": "sensor.room_temperature", "door": "binary_sensor.room_door", "motion": "binary_sensor.bathroom_sensor"],
        cameras: [Camera(kind: "room", entity: "camera.bedroom_camera", stream: "bedroom_camera_hd", name: "Bedroom Cam"),
                  Camera(kind: "printer", entity: "camera.printer", stream: "camera.printer", name: "3D Printer Cam")],
        parts: ["printer", "wifi", "monitor", "music", "downloads", "cinema"])
}
