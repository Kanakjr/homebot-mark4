import Foundation
import Observation

/// Something the assistant put on the screen.
struct TalkCard: Equatable, Identifiable {
    struct Item: Equatable, Identifiable { let id: Int; let label: String; let value, detail, symbol: String?; let number: Double? }
    struct Title: Equatable, Identifiable { let id: Int; var imdb: String? = nil; let name: String; let year: Int?; let rating: Double?; let isSeries: Bool; let episode: String?; let minutesLeft: Int?; let saved: Bool }
    struct Point: Equatable { let at: Date; let value: Double? }
    enum Kind: Equatable {
        case devices([String]), music, printer, camera
        case titles(String, [Title])
        case shown(title: String, layout: String, items: [Item], colour: String?, note: String)
        case chart(what: String, range: String, points: [Point], unit: String, headline: Double?, before: Double?)
    }
    let id: String
    var kind: Kind

    init(id: String, kind: Kind) { self.id = id; self.kind = kind }

    init?(id: String, _ j: JSONValue) {
        self.id = id
        let int: (JSONValue?) -> Int? = { $0?.number.map { Int($0) } }
        switch j["kind"]?.string {
        case "devices":
            let e = (j["entities"]?.list ?? []).compactMap(\.string)
            guard !e.isEmpty else { return nil }
            kind = .devices(e)
        case "music": kind = .music
        case "printer": kind = .printer
        case "camera": kind = .camera
        case "titles":
            let t = (j["titles"]?.list ?? []).enumerated().compactMap { i, t in t["title"]?.string.map { name in
                Title(id: i, imdb: t["imdb_id"]?.string, name: name, year: int(t["year"]), rating: t["rating"]?.number, isSeries: t["type"]?.string == "series",
                      episode: int(t["season"]).flatMap { s in int(t["episode"]).map { "Season \(s), episode \($0)" } }, minutesLeft: int(t["minutes_left"]), saved: t["on_server"]?.bool == true) } }
            guard !t.isEmpty else { return nil }
            kind = .titles(j["title"]?.string ?? "Films and series", t)
        case "shown":
            let items = (j["items"]?.list ?? []).enumerated().compactMap { i, x in x["label"]?.string.map { Item(id: i, label: $0, value: x["value"]?.string, detail: x["detail"]?.string, symbol: x["symbol"]?.string, number: x["number"]?.number) } }
            guard let title = j["title"]?.string, !items.isEmpty else { return nil }
            kind = .shown(title: title, layout: j["layout"]?.string ?? "list", items: items, colour: j["colour"]?.string, note: j["note"]?.string ?? "")
        case "chart":
            let points = (j["points"]?.list ?? []).compactMap { p in p["at"]?.number.map { Point(at: Date(timeIntervalSince1970: $0), value: p["value"]?.number) } }
            guard points.count > 1 else { return nil }
            kind = .chart(what: j["what"]?.string ?? "", range: j["range"]?.string ?? "week", points: points, unit: j["unit"]?.string ?? "", headline: j["headline"]?.number, before: j["before"]?.number)
        default: return nil
        }
    }
    /// The colour the whole screen leans to while this card is the newest.
    var tint: UInt32 {
        switch kind {
        case .devices(let e): return e.contains { $0.hasPrefix("fan.") } ? 0x1C9FD0 : e.contains { $0.hasPrefix("light.") || $0.contains("lamp") } ? 0xFF9A4D : 0x5B7CFF
        case .music: return 0xE0428F
        case .printer, .camera: return 0x2FBBA8
        case .titles: return 0xC04BE8
        case .chart(let what, _, _, _, _, _): return what == "power" ? 0x36B58F : 0x1C9FD0
        case .shown(_, _, _, let c, _): return ["blue": 0x3F7BFF, "violet": 0x8A5CFF, "green": 0x2FB27F, "orange": 0xFF8F4D, "pink": 0xF0569A, "teal": 0x19A7B8][c ?? ""] ?? Talk.calm
        }
    }
}

/// One spoken conversation: the link to HomeBot, what is on the screen, and what she is doing.
@MainActor @Observable
final class Talk {
    enum Phase: Equatable { case connecting, listening, thinking, speaking, over(String) }
    struct Ask: Equatable { let id: String; let text: String }
    static let calm: UInt32 = 0x6A5CFF

    private(set) var open = false
    private(set) var phase: Phase = .connecting
    private(set) var name = "HomeBot"
    private(set) var heard = ""
    private(set) var said = ""
    private(set) var cards: [TalkCard] = []     // newest first
    private(set) var ask: Ask?
    private(set) var work: String?
    private(set) var micProblem: String?
    private(set) var muted = false
    @ObservationIgnored let level = TalkLevel()
    let eyes = TalkEyes()
    private(set) var sampleSight = false    // the sample home has no camera
    var seeing: Bool { eyes.on || sampleSight }

    @ObservationIgnored var makeAudio: @MainActor () -> TalkSound = { TalkAudio() }
    @ObservationIgnored private var sound: TalkSound?
    @ObservationIgnored private var socket: URLSessionWebSocketTask?
    @ObservationIgnored private var jobs: [Task<Void, Never>] = []
    @ObservationIgnored private var words: [(at: Date, text: String)] = []  // speech arrives early; its words wait for the voice
    @ObservationIgnored private var tools: [String: String] = [:]
    @ObservationIgnored private var waiting = false     // they have spoken and no answer has started
    @ObservationIgnored private var newTurn = true
    @ObservationIgnored private var replied = false

    var tint: UInt32 { cards.first?.tint ?? Self.calm }
    var isOver: Bool { if case .over = phase { return true }; return false }

    func start(_ client: HomeClient?) {
        end()
        reset(); open = true; phase = .connecting
        guard let client else { phase = .over("HomeBot isn’t connected."); return }
        let s = makeAudio(), ws = client.talk()
        sound = s; socket = ws
        ws.resume()
        jobs = [Task { [weak self] in await self?.listen(ws) }, Task { [weak self] in await self?.tick() },
                Task { [weak self] in
                    let problem = await s.start { data in Task { @MainActor in self?.sendMic(data, ws) } }
                    if self?.socket === ws { self?.micProblem = problem } else { s.stop() }
                }]
    }

    func begin(_ home: HomeStore) { 
        guard home.demo else { start(home.client); return }
        home.dim(.bedside, to: 15); home.dim(.table, to: 20); home.paint([.bedside, .table], ColourChoice.builtIn[0])
        startDemo()
    }
    func close() { end(); open = false }

    private func end() {
        jobs.forEach { $0.cancel() }; jobs = []
        socket?.cancel(with: .goingAway, reason: nil); socket = nil
        sound?.stop(); sound = nil
        eyes.close(); sampleSight = false
        level.mic = 0; level.voice = 0
    }

    private func reset() {
        heard = ""; said = ""; cards = []; ask = nil; work = nil; micProblem = nil; muted = false
        words = []; tools = [:]; waiting = false; newTurn = true; replied = false
    }

    func toggleEyes() {
        if seeing { eyes.close(); sampleSight = false; return }
        guard let ws = socket else { sampleSight = true; return }
        Task { await eyes.open { [weak self] d in
            guard let self, socket === ws, phase != .connecting else { return }
            send(["type": .string("look"), "jpeg": .string(d.base64EncodedString())])
        } }
    }

    func toggleMute() { muted.toggle(); if muted { level.mic = 0 } }

    func type(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !isOver else { return }
        send(["type": .string("text"), "text": .string(t)])
    }

    func answer(_ yes: Bool) {
        guard let a = ask else { return }
        ask = nil
        send(["type": .string("confirm"), "id": .string(a.id), "yes": .bool(yes)])
    }

    func dismiss(_ card: TalkCard) { cards.removeAll { $0.id == card.id } }

    private func send(_ m: [String: JSONValue]) {
        guard let ws = socket, let d = try? JSONEncoder().encode(m) else { return }
        ws.send(.string(String(decoding: d, as: UTF8.self))) { _ in }
    }

    private func sendMic(_ d: Data, _ ws: URLSessionWebSocketTask) {
        guard socket === ws, phase != .connecting, !isOver else { return }
        level.mic = muted ? 0 : TalkLevel.loudness(d)
        ws.send(.data(muted ? Data(count: d.count) : d)) { _ in } // silence, so a sentence cut off by the button still ends
    }

    private func listen(_ ws: URLSessionWebSocketTask) async {
        while !Task.isCancelled {
            do {
                switch try await ws.receive() {
                case .data(let d): hear(d)
                case .string(let s): if let j = try? JSONDecoder().decode(JSONValue.self, from: Data(s.utf8)) { take(j) }
                @unknown default: break
                }
            } catch {
                if !Task.isCancelled, socket === ws, !isOver { finish(phase == .connecting ? "HomeBot didn’t answer. It may need its talk update." : "The connection to HomeBot dropped.") }
                return
            }
        }
    }

    private func hear(_ d: Data) {
        waiting = false; replied = true
        sound?.play(d)
    }

    func take(_ m: JSONValue) {
        let text = m["text"]?.string ?? ""
        switch m["type"]?.string {
        case "ready":
            name = m["name"]?.string ?? name
            phase = .listening
        case "heard":
            if newTurn || replied || m["whole"]?.bool == true { heard = ""; newTurn = false; replied = false; said = ""; words = [] }
            heard += text; waiting = true
        case "said":
            replied = true; waiting = false
            words.append((Date().addingTimeInterval(sound?.pending ?? 0), text))
        case "interrupted": sound?.hush(); words = []
        case "turn": newTurn = true; waiting = false
        case "tool":
            guard let id = m["id"]?.string else { return }
            if m["state"]?.string == "running" { tools[id] = Self.doing(m["name"]?.string ?? "", m["args"]) }
            else {
                tools[id] = nil
                if m["state"]?.string == "done" { level.happyUntil = Date().addingTimeInterval(1.6) }
            }
            work = tools.values.first
        case "card":
            guard let id = m["id"]?.string, let c = m["card"].flatMap({ TalkCard(id: id, $0) }) else { return }
            show(c)
        case "confirm": ask = Ask(id: m["id"]?.string ?? "", text: text)
        case "confirmed": if ask?.id == m["id"]?.string { ask = nil }
        case "error": finish(text)
        case "closed":
            switch m["why"]?.string {
            case "goodbye": close()
            case "quiet": finish("It went quiet, so I stopped listening.")
            default: finish("That was a long talk. Start again to carry on.")
            }
        default: break
        }
    }

    private func show(_ c: TalkCard) {
        var c = c
        if case .devices(let new) = c.kind, let old = cards.first(where: { $0.id == c.id }), case .devices(let had) = old.kind { c.kind = .devices(new + had.filter { !new.contains($0) }) }
        cards.removeAll { $0.id == c.id }
        cards.insert(c, at: 0)
        if cards.count > 4 { cards.removeLast(cards.count - 4) }
    }

    private func finish(_ why: String) { end(); ask = nil; work = nil; phase = .over(why) }

    /// Twenty times a second: which words have been spoken by now, and what she is doing.
    private func tick() async {
        while !Task.isCancelled {
            while let w = words.first, w.at <= Date() { said += w.text; words.removeFirst() }
            level.voice = sound?.voiceLevel ?? 0
            if phase != .connecting, !isOver {
                let now: Phase = (sound?.pending ?? 0) > 0 ? .speaking : waiting || !tools.isEmpty ? .thinking : .listening
                if now != phase { phase = now }
            }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }

    static func doing(_ tool: String, _ args: JSONValue?) -> String {
        let action = args?["action"]?.string ?? ""
        switch tool {
        case "home_control": return args?["device"]?.string.map { "Setting \($0)" } ?? "Changing the room"
        case "home_state", "now": return "Looking around the house"
        case "home_history": return "Reading the records"
        case "cinema_find": return "Looking through films"
        case "cinema_mine": return "Checking your Cinema"
        case "cinema_get": return action == "save" ? "Saving it" : "Talking to Cinema"
        case "music": return action == "play" ? "Finding music" : "Music"
        case "printer": return "Checking the printer"
        case "room_camera": return "Taking a look"
        case "memory": return "Remembering"
        default: return "Working on it"
        }
    }
}

extension Talk {
    /// The sample home has no Gemini: a short scene, spoken in captions only.
    func startDemo(_ scene: String = "lamp") {
        end(); reset(); open = true; name = "HomeBot"; phase = .listening
        let say: (String) -> JSONValue = { .object(["type": .string("said"), "text": .string($0)]) }
        switch scene {
        case "lamp":
            heard = "Make it cosy in here"; said = "Done. Both lamps are low and warm now."; phase = .speaking; level.voice = 0.55; level.happyUntil = .distantFuture
            show(TalkCard(id: "devices", kind: .devices(["light.bedside", "light.table_lamp", "switch.corner_lamp"])))
        case "recipe":
            heard = "How do I make masala chai?"; said = "Crush the spices, simmer them with the tea leaves, then add milk and let it rise once."; phase = .speaking; level.voice = 0.4
            show(TalkCard(id: "chai", kind: .shown(title: "Masala chai for two", layout: "steps", items: [
                .init(id: 0, label: "Crush the spices", value: "1 min", detail: "Ginger, four cardamom pods, two cloves", symbol: "leaf", number: nil),
                .init(id: 1, label: "Simmer with water", value: "4 min", detail: "One and a half cups, two spoons of tea", symbol: "flame", number: nil),
                .init(id: 2, label: "Add milk and sugar", value: "3 min", detail: "One cup of milk, let it rise once", symbol: "cup.and.saucer", number: nil),
                .init(id: 3, label: "Strain and serve", value: nil, detail: nil, symbol: "checkmark.circle", number: nil)], colour: "orange", note: "About eight minutes in all")))
        case "chart":
            heard = "How much power did my desk use this week?"; said = "Seven and a half units, a bit less than last week."; phase = .speaking; level.voice = 0.3
            let day = Calendar.current.startOfDay(for: Date())
            show(TalkCard(id: "tiles", kind: .shown(title: "Where it went", layout: "tiles", items: [
                .init(id: 0, label: "Desk", value: "5.1 kWh", detail: nil, symbol: "lamp.table", number: nil), .init(id: 1, label: "Workstation", value: "2.5 kWh", detail: nil, symbol: "bolt", number: nil)], colour: "green", note: "")))
            show(TalkCard(id: "chart", kind: .chart(what: "power", range: "week", points: [1.1, 1.4, 0.9, 1.6, 1.2, 1.0, 0.4].enumerated().map { .init(at: day.addingTimeInterval(Double($0.offset - 6) * 86400), value: $0.element) }, unit: "kWh", headline: 7.6, before: 8.8)))
        case "film":
            heard = "Download Interstellar"; said = "It isn’t on the server yet. Shall I download it?"
            show(TalkCard(id: "film", kind: .titles("Films and series", [.init(id: 0, imdb: "tt0816692", name: "Interstellar", year: 2014, rating: 8.5, isSeries: false, episode: nil, minutesLeft: nil, saved: false),
                                                                        .init(id: 1, name: "The Science of Interstellar", year: 2014, rating: 6.9, isSeries: false, episode: nil, minutesLeft: nil, saved: false)])))
            ask = Ask(id: "x", text: "download it to the server and use disk space")
        case "eyes":
            heard = "Can you turn this into steps for me?"; said = "Dal tadka. I’ve put it on the screen, step by step."; phase = .speaking; level.voice = 0.4; sampleSight = true
            show(TalkCard(id: "dal", kind: .shown(title: "Dal tadka", layout: "steps", items: [
                .init(id: 0, label: "Pressure cook the dal", value: "4 whistles", detail: "One cup, with two tomatoes", symbol: nil, number: nil),
                .init(id: 1, label: "Heat the ghee", value: nil, detail: "Cumin first, then three cloves of garlic", symbol: nil, number: nil),
                .init(id: 2, label: "Pour it over and serve", value: nil, detail: nil, symbol: nil, number: nil)], colour: "orange", note: "")))
        case "bed":
            heard = "If I print it again, what would you improve?"; said = "A finer layer for the hair, and the seam at the back."; phase = .speaking; level.voice = 0.4
            show(TalkCard(id: "camera", kind: .camera))
            show(TalkCard(id: "tips", kind: .shown(title: "Next time", layout: "list", items: [
                .init(id: 0, label: "Layer height", value: "0.12 mm", detail: "Smoother curves on the hair", symbol: nil, number: nil),
                .init(id: 1, label: "Seam", value: "Back", detail: "Out of sight", symbol: nil, number: nil),
                .init(id: 2, label: "Supports", value: "Tree", detail: "Under the arms and the boat", symbol: nil, number: nil)], colour: "teal", note: "")))
        case "bed-only": heard = "What’s on my printer?"; said = "A little figure in a red jacket."; phase = .speaking; level.voice = 0.4; show(TalkCard(id: "camera", kind: .camera))
        case "look": heard = "What do you think of my room?"; said = "The yellow chair is my favourite part."; phase = .speaking; level.voice = 0.4; sampleSight = true
        case "thinking": heard = "What’s left on the printer?"; phase = .thinking; work = "Checking the printer"
        default: level.mic = 0.35
        }
    }
}

/// How loud things are right now; read by the animation on every frame.
final class TalkLevel: @unchecked Sendable {
    var mic: Float = 0, voice: Float = 0
    var happyUntil = Date.distantPast

    /// 0 for silence to 1 for a raised voice, from 16-bit sound.
    static func loudness(_ d: Data) -> Float {
        d.withUnsafeBytes { raw in
            let s = raw.bindMemory(to: Int16.self)
            guard !s.isEmpty else { return 0 }
            var sum: Float = 0
            for v in s { let f = Float(v) / 32768; sum += f * f }
            let db = 10 * log10(max(sum / Float(s.count), 1e-9))
            return min(1, max(0, (db + 48) / 36))
        }
    }
}

extension HomeClient {
    func talk() -> URLSessionWebSocketTask { live(path: "/api/live") }
}
