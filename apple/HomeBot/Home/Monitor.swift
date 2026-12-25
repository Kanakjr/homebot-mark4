import Foundation

struct Monitor: Equatable {
    var on: Bool, brightness, volume: Int, muted: Bool, input: String
    let macInput: String, note: String?
    static let xboxInput = "HDMI"
    var showsMac: Bool { input == macInput }
    var showsXbox: Bool { input == Self.xboxInput && !showsMac }
    var source: String { showsMac ? "Mac" : showsXbox ? "Xbox" : input }
    /// The monitor goes back by itself when nothing is playing on the input it was sent to.
    var advice: String? { note.map { $0.hasPrefix(Self.xboxInput) ? "The Xbox has no picture, so the monitor went back. Is the Xbox on?" : $0 } }
}

/// What was just asked for, shown until the monitor catches up; it takes a few seconds.
struct MonitorHold: Equatable {
    var on: Bool?, brightness: Int?, volume: Int?, muted: Bool?, input: String?
    var token = UUID()
}

extension HomeStore {
    static let monitorID = "switch.monitor"

    var monitor: Monitor? {
        guard let e = entities[Self.monitorID], e.isAvailable else { return nil }
        func level(_ k: String) -> Int { Int((e.number(k) ?? 0).rounded()) }
        let h = monitorHold
        return Monitor(on: h?.on ?? (e.state == "on"), brightness: h?.brightness ?? level("brightness"), volume: h?.volume ?? level("volume"), muted: h?.muted ?? (e.attributes["muted"]?.bool ?? false),
                       input: h?.input ?? e.attributes["input"]?.string ?? "", macInput: e.attributes["mac_input"]?.string ?? "USB-C", note: h?.input == nil ? e.attributes["input_note"]?.string : nil)
    }
    var monitorText: String { monitor.map { !$0.on ? "Off" : $0.source.isEmpty ? "On" : $0.source } ?? "No answer" }

    func setMonitor(on: Bool) { tell(on ? "turn_on" : "turn_off", nil, nil) { $0.on = on } }
    func setMonitor(brightness v: Int) { tell("set_brightness", "brightness", .number(Double(v))) { $0.brightness = v } }
    func setMonitor(volume v: Int) { tell("set_volume", "volume", .number(Double(v))) { $0.volume = v } }
    func setMonitor(muted: Bool) { tell("set_mute", "muted", .bool(muted)) { $0.muted = muted } }
    func setMonitor(input: String) { if monitor?.input != input { tell("set_input", "input", .string(input)) { $0.input = input } } }

    /// One command at a time, and only the newest of each kind: the monitor needs a second or two for each.
    private func tell(_ action: String, _ key: String?, _ value: JSONValue?, _ edit: (inout MonitorHold) -> Void) {
        guard !frozen, monitor != nil else { return }
        if demo {
            pretend(Self.monitorID) { if let key { $0.attributes[key] = value } else { $0.state = action == "turn_on" ? "on" : "off" } }
            return
        }
        var h = monitorHold ?? MonitorHold(); edit(&h); h.token = UUID(); monitorHold = h
        let kind = key ?? "power"
        monitorQueue.removeAll { $0.kind == kind }
        monitorQueue.append((kind, action, key.flatMap { k in value.map { [k: $0] } } ?? [:]))
        guard monitorTask == nil else { return }
        monitorTask = Task {
            while !monitorQueue.isEmpty {
                let next = monitorQueue.removeFirst()
                do { _ = try await client?.post("/api/entities/\(Self.monitorID)/action", ["action": .string(next.action), "params": .object(next.params)]) }
                catch { if monitorQueue.isEmpty { monitorHold = nil }; say("The monitor didn’t respond") }
            }
            monitorTask = nil
            guard let token = monitorHold?.token else { return }
            try? await Task.sleep(for: .seconds(6))
            if monitorHold?.token == token { monitorHold = nil }
        }
    }
}
