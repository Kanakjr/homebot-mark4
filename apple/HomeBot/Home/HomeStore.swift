import UIKit
import Foundation
import Observation
import SwiftUI

/// The app's one picture of the home: live readings, plus what you just asked for until the lamp confirms it.
@MainActor @Observable
final class HomeStore {
    enum Link: Equatable { case setup, connecting, live, offline, badKey }
    struct Toast: Equatable { let id = UUID(); var text: String; var undo = false }

    private(set) var link: Link = .setup
    var entities: [String: Entity] = [:]
    /// What this home has; nil until HomeBot, or the last visit, has told us. Not knowing is not the same as having nothing.
    private(set) var known: HomeLayout?
    var layout: HomeLayout { known ?? .nothing }
    var lamps: [Lamp] { layout.lamps }
    private(set) var lastSeen: Date?
    private(set) var power: [PowerHour] = []
    private(set) var modes = RoomMode.builtIn
    private(set) var mode: RoomMode.ID? // the one shown as chosen
    private(set) var colours = ColourChoice.builtIn
    private(set) var toast: Toast?
    private(set) var answer: String?
    private(set) var asking = false
    private(set) var demo = false
    var homeCheck: HomeCheck?

    var heardNeeds: [Need]? // see History.swift

    // Music and printer, see MediaStore.swift
    var speakers: [Speaker] = []
    var hold: MusicHold?
    var shelves: Shelves? // see Music.swift
    var shelvesProblem: String?
    var comingUp: [Song] = []
    var musicStarting: String?
    var moodBusy = false
    private(set) var cinema = CinemaStore()
    var printerBusy: String?
    var prints: [PastPrint] = [] // newest first, see Prints.swift
    var printNow: PastPrint.ID?
    var printArt: [PastPrint.ID: UIImage] = [:]
    var printShape: (id: PastPrint.ID, shape: PrintShape)? // only the print being shown
    @ObservationIgnored var playerSeen: [String: Date] = [:] // when each player last told us its position
    @ObservationIgnored var volumeTask: Task<Void, Never>?
    @ObservationIgnored var nextVolume: Int?

    // Routines and timers, see Routines.swift
    var routines: RoutinesReply?
    var routinesMissing = false
    @ObservationIgnored var routinesTurn = 0

    // Monitor, see Monitor.swift
    var monitorHold: MonitorHold?
    @ObservationIgnored var monitorTask: Task<Void, Never>?
    @ObservationIgnored var monitorQueue: [(kind: String, action: String, params: [String: JSONValue])] = []

    private struct Wish { var state: LampState; var until: Date }
    private var wishes: [Lamp: Wish] = [:]
    /// What Undo puts back. `tint` is the exact white or colour a lamp had, `air` the purifier's mode.
    private struct Before { var lamps: [Lamp: (state: LampState, tint: [String: JSONValue])]; var mode: RoomMode.ID?; var air: String? }
    private var before: Before?
    /// `exact` is set by Undo and modes: send the colour even if it looks unchanged, and leave the accent lamp alone.
    private struct Send { var state: LampState; var exact: [String: JSONValue]? }
    @ObservationIgnored private(set) var client: HomeClient?
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    @ObservationIgnored private var graceTask: Task<Void, Never>?
    @ObservationIgnored private var senders: [Lamp: Task<Void, Never>] = [:]
    @ObservationIgnored private var queued: [Lamp: Send] = [:]
    @ObservationIgnored private var era: [Lamp: Int] = [:] // goes up when a mode takes a lamp over
    @ObservationIgnored private var modeTask: Task<Void, Never>? // lamp commands wait for it, so they land after the mode
    @ObservationIgnored private var modeRun = 0 // a reply to an older tap, or to one since undone, says nothing
    /// The colour HomeBot last took for a lamp, until the lamp reports one. Without it, dimming just after a
    /// colour change would send the colour again, and that switches the accent lamp off.
    @ObservationIgnored private var accepted: [Lamp: LampColour] = [:]
    @ObservationIgnored private var colouring: Set<Lamp> = [] // a colour is on its way to these
    @ObservationIgnored private var lastSave = Date.distantPast

    var frozen: Bool { link == .offline || link == .badKey }

    // MARK: Connection

    func start(demo wantsDemo: Bool = false) {
        if wantsDemo { startDemo(); return }
        guard let s = Server.load() else { link = .setup; return }
        connect(s)
    }

    func connect(_ s: Server) {
        stop()
        demo = false
        client = HomeClient(server: s)
        if entities.isEmpty { restore() }
        if link != .offline { link = .connecting }
        loop = Task { [weak self] in await self?.run() }
    }

    /// Called when the app goes to the background.
    func stop() { loop?.cancel(); loop = nil; graceTask?.cancel(); graceTask = nil }

    func resume() {
        guard !demo, loop == nil, let c = client else { return }
        connect(c.server)
    }

    func tryAgain() { if demo { link = .live; say("HomeBot is back") } else if let c = client { stop(); connect(c.server) } }

    func check(_ s: Server) async -> HomeError? {
        do { _ = try await HomeClient(server: s).entities(); return nil }
        catch let e as HomeError { return e } catch { return .server(0) }
    }

    func forget() {
        stop(); Server.forget(); client = nil; demo = false
        adopt(nil); entities = [:]; wishes = [:]; power = []; lastSeen = nil; mode = nil; before = nil; modes = RoomMode.builtIn; colours = ColourChoice.builtIn; modeRun += 1; accepted = [:]; heardNeeds = nil; homeCheck = nil; routines = nil; routinesTurn += 1
        if let u = Self.cacheURL { try? FileManager.default.removeItem(at: u) }
        link = .setup
    }

    private func run() async {
        var wait = 1.0
        while !Task.isCancelled {
            guard let c = client else { return }
            do {
                let all = try await c.entities()
                try await loadLayout(c)
                if Task.isCancelled { return }
                take(all)
                if link == .offline { say("HomeBot is back") }
                came()
                wait = 1
                Task { [weak self] in await self?.loadModes() }
                Task { [weak self] in await self?.loadColours() }
                try await listen(c)
            } catch HomeError.badKey {
                link = .badKey
                return
            } catch {}
            if Task.isCancelled { return }
            dropped()
            try? await Task.sleep(for: .seconds(wait))
            wait = min(wait * 2, 10)
        }
    }

    /// Asks HomeBot what this home has, and says whether that changed. A HomeBot too old to say has the sample home's
    /// devices, and so has one that keeps it from this key. Any other trouble leaves things as they were; with
    /// nothing known yet it is thrown, to try again.
    @discardableResult private func loadLayout(_ c: HomeClient) async throws -> Bool {
        let new: HomeLayout
        do { new = try JSONDecoder().decode(HomeLayout.self, from: try await c.get("/api/home-layout")) }
        catch HomeError.server(404) { new = .sample }
        catch HomeError.badKey { new = known ?? .sample } // the key is good, or the readings had not come
        catch { if let known { new = known } else { throw HomeError.unreachable } }
        guard client?.server == c.server, !demo, !Task.isCancelled else { return false }
        return adopt(new)
    }

    /// Other lamps than before: nothing asked of the old ones may reach the new.
    @discardableResult private func adopt(_ new: HomeLayout?) -> Bool {
        guard new != known else { return false }
        let old = lamps, first = known == nil
        known = new
        guard first || old != lamps else { return true }
        for l in old { era[l, default: 0] += 1 }
        wishes = [:]; queued = [:]; senders = [:]; accepted = [:]; coloured = [:]; colouring = []
        before = nil; mode = nil; modeRun += 1; wantedMode = nil
        // The copies in the app are for the sample home's lamps only.
        let copies = lamps == HomeLayout.sample.lamps
        modes = copies ? RoomMode.builtIn : []; colours = copies ? ColourChoice.builtIn : []
        return true
    }

    private func listen(_ c: HomeClient) async throws {
        let ws = c.live()
        ws.resume()
        // A dead Wi-Fi link never reports itself, so ask every 8 seconds and give up after 25 of silence.
        let watch = Task { @MainActor [weak self] in
            var n = 0
            while !Task.isCancelled {
                try? await ws.send(.string(#"{"type":"ping"}"#))
                if n % 38 == 0 { await self?.loadPower(); await self?.loadNeeds(); await self?.loadCheck() } // about every five minutes
                if n > 0, n % 38 == 0, let s = self { _ = try? await s.loadLayout(c); await s.loadModes(); await s.loadColours() }
                n += 1
                try? await Task.sleep(for: .seconds(8))
                if let s = self?.lastSeen, Date().timeIntervalSince(s) > 25 { ws.cancel(); return }
            }
        }
        defer { watch.cancel(); ws.cancel(with: .goingAway, reason: nil) }
        try await withTaskCancellationHandler {
            while !Task.isCancelled {
                let m = try await ws.receive()
                let d: Data
                switch m {
                case .string(let s): d = Data(s.utf8)
                case .data(let x): d = x
                @unknown default: continue
                }
                came()
                guard let msg = try? JSONDecoder().decode(LiveMessage.self, from: d) else { continue }
                if let all = msg.entities { take(all) }
                if let one = msg.entity { noticeDoor(one); learnColour(one); entities[one.id] = one; if one.id.hasPrefix("media_player.") { playerSeen[one.id] = Date() }; settle() }
            }
        } onCancel: { ws.cancel(with: .goingAway, reason: nil) }
    }

    private func came() {
        graceTask?.cancel(); graceTask = nil
        lastSeen = Date()
        if link != .live { link = .live }
        if Date().timeIntervalSince(lastSave) > 60 { save() }
    }

    /// HomeBot restarts now and then; only call it offline when it stays away.
    private func dropped() {
        guard graceTask == nil, link != .offline else { return }
        graceTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            self?.link = .offline
        }
    }

    /// "Welcome me back" on the rest screen: the next time the door opens, the room lights up and says hello. Once.
    var expecting = false
    private(set) var arrived: Date?
    func noticeDoor(_ new: Entity) {
        guard expecting, new.id == layout.sensors["door"], new.state == "on", entities[new.id]?.state == "off" else { return }
        arrive()
    }
    func arrive(at hour: Int = Calendar.current.component(.hour, from: Date())) {
        expecting = false; arrived = Date()
        guard hour >= 17 || hour < 6, lampsOn == 0, let bright = modes.first(where: { $0.id == "bright" }) else { return }
        run(bright)
    }
    /// Whoever lives here, as HomeBot names them.
    var person: String? {
        entities.values.filter { $0.id.hasPrefix("person.") && $0.id != "person.owner" }.compactMap(\.name).sorted().first.flatMap { $0.split(separator: " ").first.map { $0.capitalized } }
    }

    /// Which kind of light each lamp last switched to: true is a colour, false is a white.
    @ObservationIgnored private var coloured: [Lamp: Bool] = [:]
    private func learnColour(_ new: Entity) {
        guard let lamp = lamp(new.id), let old = entities[new.id] else { return }
        let white = Lamp.kelvin(of: new), rgb = Lamp.rgb(of: new)
        let whiteChanged = white != Lamp.kelvin(of: old), rgbChanged = rgb != Lamp.rgb(of: old)
        if whiteChanged || rgbChanged { accepted[lamp] = nil }
        if whiteChanged { coloured[lamp] = white == nil }
        else if rgbChanged, rgb != nil { coloured[lamp] = true }
    }
    func lamp(_ entity: String) -> Lamp? { lamps.first { $0.entity == entity } }
    private func reported(_ lamp: Lamp) -> LampState? { entities[lamp.entity].flatMap { lamp.state(from: $0, coloured: coloured[lamp], colours: colours) } }

    private func take(_ all: [Entity]) {
        all.forEach(learnColour)
        for e in all where e.id.hasPrefix("media_player.") && entities[e.id] != e { playerSeen[e.id] = Date() }
        entities = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { $1 })
        settle()
    }

    /// Drop a wish once the lamp reports the same thing, or when its time is up.
    private func settle() {
        for (lamp, w) in wishes {
            let real = reported(lamp)
            if w.until < Date() || (queued[lamp] == nil && senders[lamp] == nil && matches(real, w.state, lamp)) { wishes[lamp] = nil }
        }
        if let id = mode, !(modes.first { $0.id == id }.map(showing) ?? false) { mode = nil }
    }

    /// Whether every lamp still looks the way the mode left it.
    private func showing(_ m: RoomMode) -> Bool {
        m.lamps.allSatisfy { want in
            guard let lamp = lamp(want.entity), let now = state(lamp) else { return true }
            let then = want.state(of: lamp, from: now, range: range(lamp), colours: colours)
            return now.on == then.on && (!then.on || !lamp.dims || (abs(now.percent - then.percent) <= 3 && now.colour == then.colour))
        }
    }
    private func range(_ lamp: Lamp) -> ClosedRange<Int> { entities[lamp.entity].map(Lamp.kelvinRange) ?? 2500...6500 }

    private func matches(_ a: LampState?, _ b: LampState, _ lamp: Lamp) -> Bool {
        guard let a, a.on == b.on else { return false }
        return !b.on || !lamp.dims || (abs(a.percent - b.percent) <= 1 && a.colour.looks(like: b.colour))
    }

    // MARK: Lamps

    func state(_ lamp: Lamp) -> LampState? {
        if let w = wishes[lamp] { return w.state }
        return reported(lamp)
    }
    var lampsOn: Int { lamps.filter { state($0)?.on == true }.count }
    var summary: String {
        if frozen { return "HomeBot is offline" }
        if link == .connecting && entities.isEmpty { return "Connecting…" }
        let all = Self.lampWords(on: lampsOn, of: lamps.count), open = doorText == "Open"
        return all.map { $0 + (open ? ", door open" : "") } ?? (open ? "Door open" : known == nil ? "Connecting…" : "Connected")
    }

    /// "Two lamps on", or nil for a home without lamps.
    nonisolated static func lampWords(on: Int, of all: Int) -> String? {
        let word = { (n: Int) in n < 6 ? ["no", "one", "two", "three", "four", "five"][n] : "\(n)" }
        switch (on, all) {
        case (_, 0): return nil
        case (_, 1): return on == 0 ? "Lamp off" : "Lamp on"
        case (0, _): return "All lamps off"
        case (1, _): return "One lamp on"
        case (all, _): return all == 2 ? "Both lamps on" : "All \(word(all)) lamps on"
        default: return word(on).capitalized + " lamps on"
        }
    }
    /// The lamps HomeBot has colours for.
    var paintable: [Lamp] { lamps.filter { l in l.dims && colours.contains { $0.look(l) != nil } } }

    func toggle(_ lamp: Lamp) { change(lamp) { $0.on.toggle() } }
    func dim(_ lamp: Lamp, to percent: Int) { change(lamp) { $0.on = percent > 0; if percent > 0 { $0.percent = percent } } }
    /// Each lamp gets its own colour of the choice.
    func paint(_ lamps: [Lamp], _ choice: ColourChoice) {
        let painted = lamps.filter { $0.dims && choice.look($0) != nil && state($0) != nil }
        for l in painted { change(l) { $0.colour = .choice(choice.id); $0.on = true } }
        if !painted.isEmpty, choice.quietsCorner { for l in self.lamps where l.isAccent && !painted.contains(l) { change(l) { $0.on = false } } }
    }

    func swatch(_ lamp: Lamp) -> Color { colours.swatch(state(lamp)?.colour ?? .choice("warm"), lamp) }

    // MARK: Modes

    private func loadModes() async {
        guard let c = client else { return }
        do {
            let list = try JSONDecoder().decode(ModesReply.self, from: try await c.get("/api/modes")).modes
            guard client?.server == c.server else { return }
            modes = list // empty in a home without lamps
        } catch HomeError.server(404) { modes = RoomMode.builtIn } catch { return }
        settle()
    }

    private func loadColours() async {
        guard let c = client else { return }
        do {
            let list = try JSONDecoder().decode(ColoursReply.self, from: try await c.get("/api/colours")).colours
            guard client?.server == c.server else { return }
            colours = list
        } catch HomeError.server(404) { colours = ColourChoice.builtIn } catch { return }
        settle()
    }

    /// One request; HomeBot sets the lamps. The screen shows the result at once.
    func run(_ m: RoomMode) {
        guard !frozen else { return }
        let air = m.purifier != nil && purifier?.state == "on" ? airMode : nil
        remember(air: air)
        modeRun += 1
        var wanted: [Lamp: LampState] = [:]
        var inFlight: [Task<Void, Never>] = []
        for want in m.lamps {
            guard let lamp = lamp(want.entity) else { continue }
            // Nothing queued for this lamp may arrive after the mode.
            era[lamp, default: 0] += 1
            queued[lamp] = nil
            if let t = senders.removeValue(forKey: lamp) { inFlight.append(t) }
            guard let now = state(lamp) else { continue }
            let new = want.state(of: lamp, from: now, range: range(lamp), colours: colours)
            wanted[lamp] = new
            if demo { apply(new, to: lamp) } else { wishes[lamp] = Wish(state: new, until: Date().addingTimeInterval(45)) }
        }
        mode = m.id
        say("\(m.name) is on", undo: true)
        if demo {
            if air != nil, let p = m.purifier, let id = layout.purifier { entities[id]?.attributes["mode"] = .string(p) }
            return
        }
        if air != nil { wantedMode = m.purifier }
        let ticket = modeRun, previous = modeTask
        modeTask = Task { [weak self] in
            await previous?.value
            for t in inFlight { await t.value }
            await self?.send(m, wanted, ticket)
        }
    }

    private func send(_ m: RoomMode, _ wanted: [Lamp: LampState], _ ticket: Int) async {
        guard let c = client else { return }
        /// Lamps you have touched since are left to their own commands.
        func untouched() -> [Lamp] { wanted.keys.filter { queued[$0] == nil && senders[$0] == nil } }
        do {
            let r = try JSONDecoder().decode(ModeReply.self, from: try await c.post("/api/modes/\(m.id)", [:], timeout: 30))
            let failed = Set(wanted.keys.filter { lamp in r.failed.contains { isName($0, of: lamp) } })
            // A lamp keeps reporting an old colour after it goes white, so remember which it is now.
            for (lamp, s) in wanted where s.on && lamp.dims && !failed.contains(lamp) && r.status != "failed" { coloured[lamp] = false; accepted[lamp] = s.colour }
            guard ticket == modeRun else { return }
            // Not on, and no name we know: show every lamp as it really is.
            let unsure = r.status == "failed" || (r.active == nil && failed.isEmpty)
            for lamp in untouched() {
                if unsure || failed.contains(lamp) { wishes[lamp] = nil } else { wishes[lamp]?.until = Date().addingTimeInterval(16) }
            }
            if r.active == nil { mode = nil }
            if r.status == "failed" { wantedMode = nil; say("\(m.name) didn’t respond") }
            else if !r.failed.isEmpty { say("\(m.name) is on, but \(r.failed.formatted(.list(type: .and).locale(Locale(identifier: "en_GB")))) didn’t respond", undo: true) }
            settle()
            if let p = m.purifier, wantedMode == p {
                Task { [weak self] in
                    try? await Task.sleep(for: .seconds(6))
                    if self?.modeRun == ticket, self?.wantedMode == p { self?.wantedMode = nil }
                }
            }
        } catch HomeError.server(404) {
            // An older HomeBot has no modes: send the lamps one by one.
            guard ticket == modeRun else { return }
            wantedMode = nil
            for lamp in untouched() { queue(Send(state: wanted[lamp]!, exact: [:]), for: lamp) }
        } catch {
            guard ticket == modeRun else { return }
            for lamp in untouched() { wishes[lamp] = nil }
            mode = nil; wantedMode = nil
            say("\(m.name) didn’t respond")
        }
    }

    /// HomeBot names what failed by the device's name, or one made from its id.
    private func isName(_ name: String, of lamp: Lamp) -> Bool {
        let fromID = lamp.entity.split(separator: ".").last.map { $0.replacingOccurrences(of: "_", with: " ") } ?? ""
        return [entities[lamp.entity]?.name, fromID].contains { $0?.caseInsensitiveCompare(name) == .orderedSame }
    }

    func allOffOrOn() {
        remember()
        let on = lampsOn > 0
        for l in lamps { change(l) { $0.on = !on } }
        say(on ? "All lamps are off" : "All lamps are on", undo: true)
    }

    func undo() {
        guard let old = before else { return }
        before = nil; toast = nil; modeRun += 1; wantedMode = nil
        for (l, was) in old.lamps { change(l, keepMode: true, exact: was.tint) { $0 = was.state } }
        mode = old.mode
        // A hand-set fan speed ("fan") cannot be asked for again.
        if let air = old.air, ["auto", "silent", "favorite"].contains(air) { setAir(air, evenIfShown: true) }
    }

    private func remember(air: String? = nil) {
        before = Before(lamps: Dictionary(uniqueKeysWithValues: lamps.compactMap { l in state(l).map { (l, ($0, tint(l))) } }), mode: mode, air: air)
    }

    /// The very white or colour a lit lamp reports, which may sit between the named ones.
    private func tint(_ lamp: Lamp) -> [String: JSONValue] {
        guard lamp.dims, let now = state(lamp), now.on else { return [:] }
        if wishes[lamp] == nil, let e = entities[lamp.entity] {
            if colours.isColour(now.colour, lamp) { return e.attributes["rgb_color"].flatMap { $0.list?.count == 3 ? ["rgb_color": $0] : nil } ?? [:] }
            return Lamp.kelvin(of: e).map { ["color_temp_kelvin": .number($0)] } ?? [:]
        }
        // Still waiting for the lamp: a colour of no name is only known from here.
        if case .other(let rgb?) = now.colour { return ["rgb_color": .array(rgb.map { .number(Double($0)) })] }
        return [:]
    }

    private func change(_ lamp: Lamp, keepMode: Bool = false, exact: [String: JSONValue]? = nil, _ edit: (inout LampState) -> Void) {
        guard !frozen, let old = state(lamp) else { return }
        var new = old
        edit(&new)
        guard new != old || exact?.isEmpty == false else { return }
        if !keepMode { mode = nil }
        wishes[lamp] = Wish(state: new, until: Date().addingTimeInterval(16))
        if demo { return apply(new, to: lamp) }
        queue(Send(state: new, exact: exact), for: lamp)
    }

    private func queue(_ send: Send, for lamp: Lamp) {
        queued[lamp] = send
        guard senders[lamp] == nil else { return }
        // One command at a time per lamp, always the newest: a drag never builds up a backlog.
        let mine = era[lamp, default: 0], mode = modeTask
        senders[lamp] = Task { [weak self] in
            await mode?.value
            while let s = self, s.era[lamp, default: 0] == mine, let next = s.queued.removeValue(forKey: lamp) {
                let ok = await s.push(next, to: lamp)
                if s.era[lamp, default: 0] == mine {
                    if ok { s.wishes[lamp]?.until = Date().addingTimeInterval(16) }
                    else if s.queued[lamp] == nil { s.wishes[lamp] = nil; s.mode = nil; s.say("\(lamp.name) lamp didn’t respond") }
                }
                try? await Task.sleep(for: .milliseconds(150))
            }
            if self?.era[lamp, default: 0] == mine { self?.senders[lamp] = nil }
        }
    }

    private func known(_ lamp: Lamp) -> LampColour? { accepted[lamp] ?? reported(lamp)?.colour }
    private func colourPending(_ lamp: Lamp) -> Bool {
        colouring.contains(lamp) || (lamp.dims && queued[lamp].map { $0.exact == nil && $0.state.on && Self.paints($0.state, was: known(lamp)) } == true)
    }

    private func push(_ send: Send, to lamp: Lamp) async -> Bool {
        guard let c = client else { return false }
        let s = send.state, path = "/api/entities/\(lamp.entity)/"
        // By hand after a colour: the colour must get there first, or it would switch the accent lamp off again.
        if lamp.isAccent, s.on, send.exact == nil {
            while lamps.contains(where: { $0 != lamp && colourPending($0) }) { try? await Task.sleep(for: .milliseconds(50)) }
        }
        do {
            if !lamp.dims || !s.on {
                _ = try await c.post(path + "action", ["action": .string(s.on ? "turn_on" : "turn_off")])
            } else {
                var body = Self.body(s, lamp, entity: entities[lamp.entity], was: send.exact == nil ? known(lamp) : nil, colours: colours)
                if let exact = send.exact { body.merge(exact) { $1 }; body["keep_corner"] = .bool(true) }
                else if body["color_temp_kelvin"] != nil || body["rgb_color"] != nil { colouring.insert(lamp) }
                defer { colouring.remove(lamp) }
                _ = try await c.post(path + "light", body)
                coloured[lamp] = colours.isColour(s.colour, lamp); accepted[lamp] = s.colour
            }
            return true
        } catch { return false }
    }

    /// Only a change to a named colour is ever sent, so dimming never disturbs a colour set elsewhere.
    static func paints(_ s: LampState, was: LampColour?) -> Bool {
        if case .choice = s.colour { return was != s.colour }
        return false
    }
    static func body(_ s: LampState, _ lamp: Lamp, entity e: Entity?, was: LampColour?, colours: [ColourChoice] = ColourChoice.builtIn) -> [String: JSONValue] {
        let bytes = e.map(Lamp.usesByteScale) ?? false
        var b: [String: JSONValue] = ["state": .string("on"), "brightness": .number(Double(Lamp.brightnessValue(percent: s.percent, byteScale: bytes)))]
        if paints(s, was: was) {
            if let k = colours.kelvin(s.colour, lamp, in: e.map(Lamp.kelvinRange) ?? 2500...6500) { b["color_temp_kelvin"] = .number(Double(k)) }
            else if let rgb = colours.look(s.colour, lamp)?.rgb { b["rgb_color"] = .array(rgb.map { .number(Double($0)) }) }
        }
        return b
    }

    // MARK: Air

    var purifier: Entity? { layout.purifier.flatMap { entities[$0] } }
    private(set) var wantedMode: String?
    /// "auto", "silent" or "favorite"; HomeBot calls a hand-set speed "fan".
    var airMode: String? { wantedMode ?? purifier?.attributes["mode"]?.string?.lowercased() }
    var filterNeedsReplacing: Bool { (purifier?.number("filter_life_remaining")).map { $0 <= 5 } ?? false }

    func setAir(_ mode: String, evenIfShown: Bool = false) {
        guard !frozen, let id = layout.purifier, evenIfShown || mode != airMode else { return }
        wantedMode = mode
        if demo { entities[id]?.attributes["mode"] = .string(mode); wantedMode = nil; return }
        let room = modeTask
        Task {
            await room?.value
            do { _ = try await client?.post("/api/entities/\(id)/climate", ["mode": .string(mode)]) }
            catch { say("The purifier didn’t respond") }
            try? await Task.sleep(for: .seconds(6))
            if wantedMode == mode { wantedMode = nil }
        }
    }

    func setAir(on: Bool) {
        guard !frozen, let id = layout.purifier else { return }
        if demo { entities[id]?.state = on ? "on" : "off"; return }
        Task {
            do { _ = try await client?.post("/api/entities/\(id)/climate", ["state": .string(on ? "on" : "off")]) }
            catch { say("The purifier didn’t respond") }
        }
    }

    // MARK: Other readings

    func watts(_ id: String) -> Double? { entities[id].flatMap { $0.isAvailable ? $0.number("power") : nil } }
    var totalWatts: Double? {
        let v = layout.plugs.map(\.entity).compactMap(watts)
        return v.isEmpty ? nil : v.reduce(0, +)
    }
    var doorText: String {
        guard let d = layout.sensors["door"].flatMap({ entities[$0] }), d.isAvailable else { return "No reading" }
        return d.state == "on" ? "Open" : "Closed"
    }
    var clients: Int? { entities["sensor.deco_connected_clients"].flatMap { Double($0.state) }.map(Int.init) }
    var roomSensorText: String {
        guard let id = layout.sensors["temperature"] else { return "No reading" }
        return reading(id) ?? (entities[id] == nil ? "No reading" : "Offline, check battery")
    }
    /// How warm it is inside: the purifier knows best, a thermometer will do in a home without one.
    var inside: Int? {
        guard layout.purifier == nil else { return purifier?.number("temperature").map { Int($0.rounded()) } }
        return layout.sensors["temperature"].flatMap { entities[$0] }.flatMap { $0.isAvailable ? Double($0.state) : nil }.map { Int($0.rounded()) }
    }
    func reading(_ id: String) -> String? {
        guard let e = entities[id], e.isAvailable, let v = Double(e.state) else { return nil }
        return "\(Int(v.rounded()))\(e.attributes["unit_of_measurement"]?.string == "%" ? "%" : "°")"
    }

    private func loadPower() async {
        if let p = try? await client?.energy() { power = PowerHistory.hours(from: p) }
    }

    // MARK: Ask and messages

    func ask(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !asking, !frozen else { return }
        if demo { answer = "This is the sample home, so I can’t answer yet."; return }
        asking = true; answer = nil
        Task {
            do { answer = try await client?.ask(t) } catch { answer = "HomeBot didn’t answer. Try again in a moment." }
            asking = false
        }
    }
    func clearAnswer() { answer = nil }

    func say(_ text: String, undo: Bool = false) {
        toast = Toast(text: text, undo: undo)
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(undo ? 6 : 4))
            if !Task.isCancelled { self?.toast = nil }
        }
    }

    // MARK: Last known readings, so the app opens with something to show

    private static var cacheURL: URL? { FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("home.json") }
    private struct Saved: Codable { var at: Date; var entities: [Entity]; var layout: HomeLayout? }
    private func save() {
        guard !demo, let u = Self.cacheURL else { return }
        lastSave = Date()
        try? JSONEncoder().encode(Saved(at: Date(), entities: Array(entities.values), layout: known)).write(to: u, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    private func restore() {
        guard let u = Self.cacheURL, let d = try? Data(contentsOf: u), let s = try? JSONDecoder().decode(Saved.self, from: d) else { return }
        adopt(s.layout ?? .sample) // an app that did not save it knew only that home
        take(s.entities); lastSeen = s.at
    }

    // MARK: Sample home

    func startDemo(offline: Bool = false, busy: Bool = false) {
        stop(); client = nil; demo = true; adopt(.sample); modes = RoomMode.builtIn; colours = ColourChoice.builtIn; mode = nil; modeRun += 1; accepted = [:]
        homeCheck = Demo.check; take(Demo.entities + (busy ? Demo.busy : [])); speakers = Demo.speakers; hold = nil; shelves = Demo.shelves; comingUp = Demo.shelves.crates[1].songs; cinema = CinemaStore(); cinema.sample(Demo.cinema, Demo.films, Demo.screens(playing: busy)); power = Demo.power(); heardNeeds = Demo.needs
        routines = Demo.routines; prints = Demo.prints(); printNow = busy ? prints.first?.id : nil; printArt = Demo.printArt(); printShape = nil
        lastSeen = Date().addingTimeInterval(offline ? -480 : 0)
        link = offline ? .offline : .live
    }
    /// Back to the real home, if this iPad knows one.
    func leaveDemo() {
        demo = false; adopt(nil); entities = [:]; wishes = [:]; coloured = [:]; accepted = [:]; power = []; lastSeen = nil; mode = nil; before = nil; modeRun += 1
        speakers = []; hold = nil; shelves = nil; shelvesProblem = nil; comingUp = []; cinema = CinemaStore(); printerBusy = nil; heardNeeds = nil; homeCheck = nil; prints = []; printNow = nil; printArt = [:]; printShape = nil; routines = nil; routinesTurn += 1
        link = .setup
        start()
    }
    /// Another sample home, for tests and pictures.
    func pretendHome(_ l: HomeLayout, _ list: [Entity], modes m: [RoomMode], colours c: [ColourChoice]) {
        guard demo else { return }
        adopt(l); modes = m; colours = c; take(list); heardNeeds = []; homeCheck = nil
    }
    func pretend(_ id: String, _ edit: (inout Entity) -> Void) { if demo, var e = entities[id] { edit(&e); entities[id] = e } }
    private func apply(_ s: LampState, to lamp: Lamp) {
        guard var e = entities[lamp.entity] else { return }
        e.state = s.on ? "on" : "off"
        if lamp.dims {
            e.attributes["brightness"] = .number(Double(Lamp.brightnessValue(percent: s.percent, byteScale: Lamp.usesByteScale(e))))
            if case .choice = s.colour { // a colour of no name stays as it was
                e.attributes["color_temp"] = nil
                e.attributes["color_temp_kelvin"] = colours.kelvin(s.colour, lamp, in: Lamp.kelvinRange(e)).map { .number(Double($0)) }
                e.attributes["rgb_color"] = colours.look(s.colour, lamp)?.rgb.map { .array($0.map { .number(Double($0)) }) }
            }
        }
        entities[lamp.entity] = e
        wishes[lamp] = nil
    }
}
