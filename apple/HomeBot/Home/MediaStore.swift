import Foundation

struct Speaker: Decodable, Equatable, Identifiable {
    let id: String?
    let name: String
    let type: String?
    var is_active: Bool?
    let is_restricted: Bool?
}

/// What was just asked for, shown until Spotify catches up.
struct MusicHold: Equatable {
    var playing: Bool?, position: Double?, volume: Int?, shuffle: Bool?, repeating: String?, speaker: String?
    var positionAt = Date()
    var token = UUID()
}

struct Player: Equatable {
    var id: String, title: String, artist: String, art: URL?
    var playing: Bool, duration: Double, position: Double, seen: Date
    var volume: Int, shuffle: Bool, repeating: String, speaker: String
    var isSpotify: Bool { id == "media_player.spotify" }
    func position(at now: Date) -> Double {
        let p = playing ? position + max(0, now.timeIntervalSince(seen)) : position
        return duration > 0 ? min(p, duration) : p
    }
}

struct Printer: Equatable {
    struct Tray: Equatable, Identifiable { let id: Int; let type: String; let colour: UInt32; let left: Int?; let active, empty: Bool }
    var state = "offline", stage = "", job = "", percent = 0, minutesLeft = 0, layer = 0, layers = 0, speed = 2
    var nozzle = 0.0, nozzleTarget = 0.0, bed = 0.0, bedTarget = 0.0, chamber = 0.0
    var trays: [Tray] = []

    init(_ e: Entity?) {
        guard let e else { return }
        func int(_ k: String) -> Int { Int((e.number(k) ?? 0).rounded()) }
        state = e.attributes["gcode_state"]?.string?.lowercased() ?? "offline"
        job = e.attributes["subtask_name"]?.string ?? ""; stage = e.attributes["stage"]?.string ?? ""
        percent = int("progress"); minutesLeft = int("remaining_minutes"); layer = int("current_layer"); layers = int("total_layers"); speed = int("speed_level")
        nozzle = e.number("nozzle_temp") ?? 0; nozzleTarget = e.number("nozzle_target") ?? 0
        bed = e.number("bed_temp") ?? 0; bedTarget = e.number("bed_target") ?? 0; chamber = e.number("chamber_temp") ?? 0
        trays = (e.attributes["ams_trays"]?.list ?? []).enumerated().map { i, t in
            Tray(id: t["id"]?.number.map(Int.init) ?? i, type: t["type"]?.string ?? "",
                 colour: UInt32((t["color"]?.string ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888,
                 left: t["remain"]?.number.flatMap { $0 >= 0 ? Int($0) : nil }, active: t["active"]?.bool ?? false, empty: t["empty"]?.bool ?? false)
        }
    }
    var isOffline: Bool { state == "offline" }
    var isPaused: Bool { state == "pause" || state == "paused" }
    var isPrinting: Bool { isPaused || ["running", "prepare", "slicing"].contains(state) }
    /// How much of the model is there. Layers are truer to its height than the share of time.
    var built: Double { min(1, max(0, layers > 0 ? Double(layer) / Double(layers) : Double(percent) / 100)) }
    var timeLeft: String { minutesLeft <= 0 ? "–" : minutesLeft < 60 ? "\(minutesLeft) min" : "\(minutesLeft / 60) h \(minutesLeft % 60) min" }
}

extension HomeStore {
    // MARK: Music

    /// Whatever is playing; otherwise the song Spotify has paused.
    var player: Player? {
        let all = entities.values.filter { $0.id.hasPrefix("media_player.") && !($0.attributes["media_title"]?.string ?? "").isEmpty }
        guard let e = all.filter({ $0.state == "playing" }).max(by: { $0.id < $1.id }) ?? all.first(where: { $0.id == "media_player.spotify" }) else { return nil }
        func text(_ k: String) -> String { e.attributes[k]?.string ?? "" }
        var p = Player(id: e.id, title: text("media_title"), artist: text("media_artist"), art: URL(string: text("entity_picture")).flatMap { $0.scheme == "https" ? $0 : nil },
                       playing: e.state == "playing", duration: e.number("media_duration") ?? 0, position: e.number("media_position") ?? 0, seen: playerSeen[e.id] ?? .now,
                       volume: Int(((e.number("volume_level") ?? 0.5) * 100).rounded()), shuffle: e.attributes["shuffle"]?.bool ?? false, repeating: text("repeat"),
                       speaker: text("device_name").isEmpty ? (e.name ?? "") : text("device_name"))
        if let h = hold {
            if let v = h.playing { p.playing = v }
            if let v = h.position { p.position = v; p.seen = h.positionAt }
            if let v = h.volume { p.volume = v }
            if let v = h.shuffle { p.shuffle = v }
            if let v = h.repeating { p.repeating = v }
            if let v = h.speaker { p.speaker = v }
        }
        return p
    }

    func holdMusic(_ edit: (inout MusicHold) -> Void) {
        var h = hold ?? MusicHold()
        let old = h.position
        edit(&h); h.token = UUID()
        if h.position != old { h.positionAt = Date() }
        hold = h
        Task { try? await Task.sleep(for: .seconds(3.5)); if hold == h { hold = nil } }
    }

    func music(_ action: String, _ params: [String: JSONValue] = [:]) {
        guard !demo, !frozen else { return }
        let id = player?.id ?? "media_player.spotify"
        Task {
            do { _ = try await client?.post("/api/entities/\(id)/action", ["action": .string(action), "params": .object(params)]) }
            catch { hold = nil; say("The speaker didn’t accept that") }
        }
    }

    func playPause() {
        guard !frozen else { return }
        let on = player?.playing != true, at = player?.position(at: Date())
        if demo { pretend("media_player.spotify") { $0.state = on ? "playing" : "paused"; $0.attributes["media_position"] = at.map(JSONValue.number) }; playerSeen["media_player.spotify"] = Date(); return }
        if player != nil { holdMusic { $0.playing = on; $0.position = at } }
        music(on ? "play" : "pause")
    }
    func skip(_ forward: Bool) {
        if demo { pretend("media_player.spotify") { $0.attributes["media_position"] = .number(0) }; playerSeen["media_player.spotify"] = Date() }
        else { holdMusic { $0.position = 0 } }
        music(forward ? "next" : "previous")
    }
    func seek(_ seconds: Double) {
        if demo { pretend("media_player.spotify") { $0.attributes["media_position"] = .number(seconds) }; playerSeen["media_player.spotify"] = Date() }
        else { holdMusic { $0.position = seconds } }
        music("seek", ["position": .number(seconds)])
    }
    func shuffle() {
        let on = player?.shuffle != true
        if demo { pretend("media_player.spotify") { $0.attributes["shuffle"] = .bool(on) } } else { holdMusic { $0.shuffle = on } }
        music("shuffle", ["state": .bool(on)])
    }

    /// Like the lamps: one request at a time, always the newest.
    func setVolume(_ v: Int) {
        guard !frozen else { return }
        if demo { pretend("media_player.spotify") { $0.attributes["volume_level"] = .number(Double(v) / 100) }; return }
        holdMusic { $0.volume = v }
        nextVolume = v
        guard volumeTask == nil, let id = player?.id else { return }
        volumeTask = Task {
            while let v = nextVolume {
                nextVolume = nil
                // HomeBot reads a plain 0 as "not given", so silence is sent as a hair above it.
                let level = v == 0 ? 0.001 : min(1, Double(v) / 100 + 0.001)
                do { _ = try await client?.post("/api/entities/\(id)/action", ["action": .string("volume_set"), "params": .object(["volume_level": .number(level)])]) }
                catch { hold = nil; say("The volume didn’t change") }
                try? await Task.sleep(for: .milliseconds(300))
            }
            volumeTask = nil
        }
    }

    func loadSpeakers() async {
        guard !demo, !frozen, let c = client, let s = try? await c.speakers(), client?.server == c.server, speakers != s else { return }
        speakers = s
    }
    func play(on s: Speaker) {
        guard !frozen, let id = s.id else { return }
        for i in speakers.indices { speakers[i].is_active = speakers[i].id == id }
        if demo { pretend("media_player.spotify") { $0.attributes["device_name"] = .string(s.name) }; return }
        holdMusic { $0.speaker = s.name }
        Task {
            do { _ = try await client?.post("/api/spotify/transfer", ["device_id": .string(id), "device_name": .string(s.name), "play": .bool(player?.playing == true)]) }
            catch { hold = nil; say("\(s.name) didn’t answer"); await loadSpeakers() }
        }
    }

    // MARK: Printer

    var printer: Printer { Printer(entities["sensor.printer_status"]) }
    var chamberLight: Bool { entities["switch.printer_chamber_light"]?.state == "on" }
    var printerText: String {
        let p = printer
        return p.isPrinting ? (p.isPaused ? "Paused" : "\(p.percent)% printed") : p.isOffline ? "Offline" : "Ready"
    }

    /// `label` shows on the page until the printer reports the change.
    func print(_ action: String, _ params: [String: JSONValue] = [:], label: String, entity: String = "sensor.printer_status") {
        guard !frozen, printerBusy == nil else { return }
        if demo {
            pretend("sensor.printer_status") {
                switch action {
                case "pause": $0.attributes["gcode_state"] = .string("pause")
                case "resume": $0.attributes["gcode_state"] = .string("running")
                case "stop": $0.attributes["gcode_state"] = .string("failed")
                case "set_speed": $0.attributes["speed_level"] = params["speed_level"]
                default: break
                }
            }
            pretend("switch.printer_chamber_light") { if action == "turn_on" { $0.state = "on" } else if action == "turn_off" { $0.state = "off" } }
            return
        }
        struct Reply: Decodable { struct Result: Decodable { let success: Bool? }; let result: Result? }
        let before = printer, light = chamberLight
        printerBusy = label
        Task {
            do {
                guard let d = try await client?.post("/api/entities/\(entity)/action", ["action": .string(action), "params": .object(params)]) else { throw HomeError.unreachable }
                // HomeBot answers "ok" even when the printer was not reached; the real result is inside.
                if (try? JSONDecoder().decode(Reply.self, from: d))?.result?.success == false { throw HomeError.unreachable }
                for _ in 0..<40 where printer.state == before.state && printer.speed == before.speed && chamberLight == light { try await Task.sleep(for: .milliseconds(250)) }
            } catch { say("The printer didn’t respond") }
            printerBusy = nil
        }
    }
}
