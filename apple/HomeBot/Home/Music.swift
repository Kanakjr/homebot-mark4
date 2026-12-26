import AVFoundation
import SwiftUI

struct Song: Decodable, Equatable, Identifiable {
    let uri, title, artist, album: String
    let art: URL?
    let seconds: Int
    var id: String { uri }

    /// "Song - From “A Film”" is just "Song" where there is little room.
    static func short(_ title: String) -> String {
        let r = title.range(of: #"\s*[-–(\[]\s*(from|feat\.?|remaster(ed)?|original motion)\b.*$"#, options: [.regularExpression, .caseInsensitive])
        let t = r.map { String(title[..<$0.lowerBound]) } ?? title
        return t.isEmpty ? title : t
    }
}

/// Songs kept together, e.g. everything on repeat this month.
struct Crate: Decodable, Equatable, Identifiable { let id, name, note: String; let songs: [Song] }

/// A playlist or an album: something Spotify plays as a whole.
struct Tape: Decodable, Equatable, Identifiable {
    let uri, name, by: String
    let count: Int
    let art: URL?
    var id: String { uri }
}

struct Shelves: Decodable, Equatable {
    struct Hours: Decodable, Equatable { let minutes: [Double]; let since: Double? }
    let crates: [Crate], albums: [Tape], tapes: [Tape]
    let hours: Hours
}

/// When the music is on, in words.
struct Listening: Equatable {
    let title, detail: String
    let loud: Set<Int>
    init?(_ h: Shelves.Hours) {
        guard h.minutes.count == 24, let peak = h.minutes.indices.max(by: { h.minutes[$0] < h.minutes[$1] }), h.minutes[peak] > 0 else { return nil }
        title = peak < 5 || peak > 20 ? "Night owl" : peak < 12 ? "Morning person" : peak < 17 ? "Afternoon listener" : "Evening listener"
        let total = Int((h.minutes.reduce(0, +) / 60).rounded())
        let since = h.since.map { " since \(Date(timeIntervalSince1970: $0).formatted(.dateTime.month(.wide)))" } ?? ""
        detail = "\(Self.name(peak)) is your loudest hour, \(total) hour\(total == 1 ? "" : "s")\(since)"
        let beside = [peak - 1, peak + 1].filter(h.minutes.indices.contains).max { h.minutes[$0] < h.minutes[$1] }
        loud = Set([peak] + (beside.map { h.minutes[$0] > h.minutes[peak] * 0.6 ? [$0] : [] } ?? []))
    }
    static func name(_ hour: Int) -> String { "\(hour % 12 == 0 ? 12 : hour % 12) \(hour < 12 ? "am" : "pm")" }
}

extension HomeStore {
    /// Whether HomeBot answered. What was shown before stays when it does not.
    @discardableResult func loadShelves() async -> Bool {
        guard !demo, !frozen, client != nil else { return false }
        do {
            let got = try await get(Asks.shelves)
            if shelves != got { shelves = got }
            shelvesProblem = nil
            return true
        } catch {
            guard !Task.isCancelled, shelves == nil else { return false }
            shelvesProblem = error as? HomeError == .server(404) ? "HomeBot needs its update before it can show your records." : HomeError.words(error) ?? "Your records didn’t load. I’ll keep trying."
            return false
        }
    }

    func loadNext() async {
        guard !demo, !frozen, let client, player?.isSpotify == true else { return }
        struct Reply: Decodable { let songs: [Song] }
        if let r = try? JSONDecoder().decode(Reply.self, from: try await client.get("/api/music/next")), !Task.isCancelled, self.client?.server == client.server, comingUp != r.songs { comingUp = r.songs }

    }

    /// Plays from one record to the end of its crate, then from the front.
    func play(_ songs: [Song], from first: Song? = nil) {
        guard !songs.isEmpty else { return }
        let i = first.flatMap { f in songs.firstIndex { $0.id == f.id } } ?? 0
        let order = Array(songs[i...] + songs[..<i]).prefix(50)
        start(order[0].title, order[0], ["uris": .array(order.map { .string($0.uri) })])
    }
    func shuffle(_ songs: [Song]) { play(songs.shuffled()) }
    func play(_ t: Tape) { start(t.name, nil, ["context_uri": .string(t.uri)]) }

    private func start(_ name: String, _ song: Song?, _ what: [String: JSONValue]) {
        guard !frozen, musicStarting == nil else { return }
        if demo {
            pretend("media_player.spotify") { $0.state = "playing"; $0.attributes["media_title"] = .string(name); $0.attributes["media_artist"] = .string(song?.artist ?? "Sample playlist"); $0.attributes["media_position"] = .number(0); $0.attributes["entity_picture"] = nil }
            playerSeen["media_player.spotify"] = Date(); return
        }
        musicStarting = name
        let mixing = player?.isSpotify == true && player?.shuffle == true && song != nil
        Task {
            // Spotify would start a shuffled list anywhere, not at the record that was tapped.
            if mixing { try? await ask("shuffle", ["state": .bool(false)]) }
            do { try await ask("play", what) } catch { say(HomeError.words(error) ?? "\(name) didn’t start. Pick a speaker, then try again.") }
            musicStarting = nil
        }
    }

    private func ask(_ action: String, _ params: [String: JSONValue]) async throws {
        // HomeBot can answer "ok" and still say inside that the player refused.
        struct Reply: Decodable { struct Result: Decodable { let success: Bool?, error: String? }; let result: Result? }
        guard let d = try await client?.post("/api/entities/media_player.spotify/action", ["action": .string(action), "params": .object(params)], timeout: 20) else { throw HomeError.unreachable }
        if let r = (try? JSONDecoder().decode(Reply.self, from: d))?.result, r.success == false { throw r.error.map(HomeError.said) ?? HomeError.unreachable }
    }

    func askMood(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count > 1, !frozen, !moodBusy else { return }
        if demo { say("Moods need the real HomeBot"); return }
        struct Reply: Decodable { let line: String; let songs: [Song] }
        moodBusy = true
        Task {
            do {
                let r = try JSONDecoder().decode(Reply.self, from: try await client?.post("/api/music/mood", ["text": .string(String(t.prefix(200)))], timeout: 45) ?? Data())
                comingUp = Array(r.songs.dropFirst())
                say(r.line.isEmpty ? "\(r.songs.count) songs for that" : r.line)
            } catch { say(HomeError.words(error) ?? "I couldn’t find songs for that") }
            moodBusy = false
        }
    }

    func cycleRepeat() {
        let next = ["off": "context", "context": "track"][player?.repeating ?? "off"] ?? "off"
        if demo { pretend("media_player.spotify") { $0.attributes["repeat"] = .string(next) } } else { holdMusic { $0.repeating = next } }
        music("repeat", ["state": .string(next)])
    }
}

extension HomeError {
    /// What HomeBot itself said about it, if anything.
    static func words(_ e: Error) -> String? { if case .said(let t)? = e as? HomeError { return t }; return nil }
}

/// One spoken sentence, written down by the Mac at home.
@MainActor @Observable final class Dictation {
    private(set) var listening = false
    private(set) var writing = false
    private var recorder: AVAudioRecorder?
    private var limit: Task<Void, Never>?
    private let file = FileManager.default.temporaryDirectory.appendingPathComponent("mood.m4a")

    /// The first tap listens, the second one is done. Stops by itself after 12 seconds.
    func tap(_ home: HomeStore, heard: @escaping (String) -> Void) {
        guard !writing else { return }
        if listening { finish(home, heard) } else { Task { await listen(home, heard) } }
    }
    private func listen(_ home: HomeStore, _ heard: @escaping (String) -> Void) async {
        guard await AVAudioApplication.requestRecordPermission() else { home.say("The microphone is off for HomeBot. Turn it on in Settings, Apps, HomeBot."); return }
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(.record); try s.setActive(true)
            let r = try AVAudioRecorder(url: file, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1])
            guard r.record() else { throw HomeError.unreachable }
            recorder = r; listening = true
            limit = Task { try? await Task.sleep(for: .seconds(12)); if !Task.isCancelled { finish(home, heard) } }
        } catch { cancel(); home.say("The microphone didn’t start") }
    }
    private func finish(_ home: HomeStore, _ heard: @escaping (String) -> Void) {
        guard listening else { return }
        quiet()
        guard let data = try? Data(contentsOf: file) else { return }
        try? FileManager.default.removeItem(at: file)
        writing = true
        Task {
            let text = (try? await home.client?.transcribe(data)) ?? ""
            writing = false
            if text.isEmpty { home.say("I didn’t catch that") } else { heard(text) }
        }
    }
    func cancel() { if listening || recorder != nil { quiet(); try? FileManager.default.removeItem(at: file) } }
    private func quiet() {
        limit?.cancel(); limit = nil; recorder?.stop(); recorder = nil; listening = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// Pictures from the web, kept in memory so that covers don't flicker while flipping through them.
@MainActor enum Pictures {
    private static let kept: NSCache<NSURL, UIImage> = { let c = NSCache<NSURL, UIImage>(); c.totalCostLimit = 160 << 20; return c }()
    static func known(_ url: URL?) -> UIImage? { url.flatMap { kept.object(forKey: $0 as NSURL) } }
    static func load(_ url: URL) async -> UIImage? {
        if let i = known(url) { return i }
        guard let (d, r) = try? await URLSession.shared.data(from: url), (r as? HTTPURLResponse).map({ $0.statusCode == 200 }) ?? true,
              let i = await UIImage(data: d)?.byPreparingForDisplay() else { return nil }
        kept.setObject(i, forKey: url as NSURL, cost: Int(i.size.width * i.size.height * i.scale * i.scale * 4))
        return i
    }
}

/// Three colours taken from a cover, dark enough for white words.
struct CoverColours: Equatable {
    var stops: [Color]
    static func plain(dark: Bool) -> CoverColours { CoverColours(stops: (dark ? [0x3B2C66, 0x2E1F52, 0x191234] : [0x7A5CFF, 0x8A3FC0, 0x3B1D5E]).map { Color(hex: $0) }) }

    static func from(_ image: UIImage, dark: Bool) -> CoverColours {
        let n = 24
        var px = [UInt8](repeating: 0, count: n * n * 4)
        guard let cg = image.cgImage, let c = CGContext(data: &px, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return plain(dark: dark) }
        c.interpolationQuality = .medium
        c.draw(cg, in: CGRect(x: 0, y: 0, width: n, height: n))
        var weight = [Double](repeating: 0, count: 24), rich = weight
        for i in stride(from: 0, to: px.count, by: 4) {
            var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0
            UIColor(red: CGFloat(px[i]) / 255, green: CGFloat(px[i + 1]) / 255, blue: CGFloat(px[i + 2]) / 255, alpha: 1).getHue(&h, saturation: &s, brightness: &b, alpha: nil)
            let w = Double(s * b), k = min(23, Int(h * 24))
            weight[k] += w; rich[k] += w * Double(s)
        }
        let top = weight.indices.max { weight[$0] < weight[$1] }!
        guard weight[top] > 4 else { return CoverColours(stops: (dark ? [0x3A4358, 0x2A3145, 0x171B2A] : [0x6C7A96, 0x46516C, 0x23293C]).map { Color(hex: $0) }) } // black and white
        // The second colour is the next strongest one that is clearly different, or a neighbour of the first.
        let far = weight.indices.filter { let d = abs($0 - top); return min(d, 24 - d) > 2 }.max { weight[$0] < weight[$1] }!
        let other = weight[far] > weight[top] * 0.3 ? far : (top + 23) % 24
        let sat = min(0.78, max(0.45, rich[top] / weight[top]))
        func shade(_ k: Int, _ s: Double, _ b: Double) -> Color {
            var b = dark ? b * 0.6 : b
            let hue = (Double(k) + 0.5) / 24
            while b > 0.2, whiteContrast(UIColor(hue: hue, saturation: s, brightness: b, alpha: 1)) < 3.6 { b -= 0.03 }
            return Color(hue: hue, saturation: s, brightness: b)
        }
        return CoverColours(stops: [shade(top, sat, 0.78), shade(other, min(0.8, sat + 0.1), 0.6), shade(other, 0.6, 0.27)])
    }
    static func whiteContrast(_ c: UIColor) -> Double {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0
        c.getRed(&r, green: &g, blue: &b, alpha: nil)
        func f(_ x: CGFloat) -> Double { x <= 0.04045 ? Double(x) / 12.92 : pow((Double(x) + 0.055) / 1.055, 2.4) }
        return 1.05 / (0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) + 0.05)
    }
    var wash: LinearGradient { LinearGradient(colors: stops, startPoint: .topLeading, endPoint: .bottomTrailing) }
}
