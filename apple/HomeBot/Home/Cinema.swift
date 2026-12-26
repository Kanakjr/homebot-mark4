import SwiftUI

/// Pictures come from the same place Cinema gets them.
enum FilmArt: String {
    case poster, background, logo
    func url(_ id: String) -> URL? { URL(string: "https://images.metahub.space/\(rawValue)/medium/\(id)/img") }
}

struct Film: Codable, Equatable, Identifiable {
    let id, type, title: String
    var year: Int?, rating: Double?, minutes: Int?, genres: [String]?, reason: String?
    var isSeries: Bool { type == "series" }
    /// "2025, 7.5"
    var note: String {
        let parts = [year.map(String.init), rating.map { String(format: "%.1f", $0) }].compactMap { $0 }
        return parts.isEmpty ? (isSeries ? "Series" : "Film") : parts.joined(separator: ", ")
    }
}

struct Going: Codable, Equatable, Identifiable {
    let id, type, title: String
    let resume: Bool
    var season: Int?, episode: Int?, progress: Double?, minutesLeft: Int?
}

struct Coming: Codable, Equatable, Identifiable {
    let id, title: String
    let season, episode: Int
    var name: String?, airs: String?
    let out: Bool
    func when(_ now: Date = Date()) -> String { out ? "Out now" : FilmDates.day(airs, now) ?? "Soon" }
}

struct FilmCard: Codable, Equatable {
    struct Part: Codable, Equatable, Identifiable {
        let season, episode: Int
        var name: String?, airs: String?
        let out, watched: Bool
        var id: Int { season * 10_000 + episode }
    }
    var overview: String?
    var saved, onServer, resume: Bool
    var minutesLeft: Int?, season: Int?, episode: Int?
    var year: Int?, rating: Double?, minutes: Int?, genres: [String]?
    var episodes: [Part]

    /// Where to go on: the one half seen, else the first one out that was not seen after the last one that was.
    var next: Part? {
        if let season, let episode, let p = episodes.first(where: { $0.season == season && $0.episode == episode }) { return p }
        let main = episodes.filter { $0.season > 0 }
        let after = main.lastIndex { $0.watched }.map { main[($0 + 1)...] } ?? main[...]
        return after.first { $0.out } ?? main.first { $0.out }
    }
    func after(_ season: Int, _ episode: Int) -> Part? { episodes.first { $0.season > 0 && ($0.season, $0.episode) > (season, episode) } }
}

struct CinemaScreen: Codable, Equatable, Identifiable {
    struct Mark: Codable, Equatable { let type: String; let start: Double; var end: Double? }
    struct Playing: Codable, Equatable {
        var id: String?, type: String?
        let title: String
        var season: Int?, episode: Int?
        var seconds: Double
        let duration: Double
        var paused: Bool
        var loading: Bool? = nil
        var volume: Double?
        var age: Double
        var segments: [Mark]

        func position(_ now: Date, seen: Date) -> Double { min(duration > 0 ? duration : .infinity, seconds + (paused || loading == true ? 0 : age + max(0, now.timeIntervalSince(seen)))) }
        /// "Paused", "Loading" or "Playing"
        var doing: String { paused ? "Paused" : loading == true ? "Loading" : "Playing" }
        /// The part that can be skipped now. A scene after the credits is not one.
        func skippable(at s: Double) -> (name: String, to: Double)? {
            guard let m = segments.first(where: { ["intro", "recap", "credits"].contains($0.type) && s >= $0.start && s < ($0.end ?? 0) - 2 }), let end = m.end else { return nil }
            return ("Skip \(m.type)", end)
        }
        var part: String? { if let season, let episode { return "Season \(season), episode \(episode)" }; return nil }
    }
    let id, name: String
    let desktop: Bool
    var playing: Playing?
}

enum FilmDates {
    static func date(_ iso: String?) -> Date? { iso.flatMap { s in try? Date(s, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: s.contains("."))) } }
    /// "Tomorrow", "Monday" or "31 December"
    static func day(_ iso: String?, _ now: Date = Date()) -> String? {
        guard let d = date(iso) else { return nil }
        let c = Calendar.current, days = c.dateComponents([.day], from: c.startOfDay(for: now), to: c.startOfDay(for: d)).day ?? 0
        return days == 0 ? "Today" : days == 1 ? "Tomorrow" : (2...6).contains(days) ? d.formatted(.dateTime.weekday(.wide)) : d.formatted(.dateTime.day().month(.wide))
    }
}

/// Cinema, as HomeBot passes it on. Kept between visits to the page.
@MainActor @Observable final class CinemaStore {
    struct Shelf: Codable, Equatable { var `continue`: [Going]; var episodes: [Coming] }
    struct Start: Equatable { let id, name: String; let season: Int?, episode: Int?; let screen: String }

    var shelf: Shelf?
    var problem: String?
    private(set) var rows: [String: [Film]] = [:]
    private(set) var failed: Set<String> = []
    var screens: [CinemaScreen]?
    private(set) var seen = Date()
    private(set) var starting: Start?
    private(set) var card: FilmCard?       // about `open`
    private(set) var cardProblem: String?
    private(set) var following: FilmCard?  // about the series that is on
    @ObservationIgnored private var followingID: String?
    @ObservationIgnored private var heldUntil = Date.distantPast
    @ObservationIgnored private var volumeTask: Task<Void, Never>?
    @ObservationIgnored private var rowTimes: [String: Date] = [:]
    @ObservationIgnored private var turn = 0
    /// The film or series whose card is open.
    var open: Film? { didSet { if open?.id != oldValue?.id { card = nil; cardProblem = nil } } }
    var chosen = UserDefaults.standard.string(forKey: "cinemaScreen")

    /// Where things play: the one that was picked, the one that is on, else the Mac.
    var screen: CinemaScreen? {
        let s = screens ?? []
        return s.first { $0.id == chosen } ?? s.first { $0.playing != nil } ?? s.first { $0.desktop } ?? s.first
    }
    func choose(_ s: CinemaScreen) { chosen = s.id; UserDefaults.standard.set(s.id, forKey: "cinemaScreen") }

    static func key(_ mood: String, _ type: String?, _ query: String = "") -> String { query.isEmpty ? "\(mood)|\(type ?? "")" : "?" + query.lowercased() }

    // MARK: Reading

    /// What was last seen, before HomeBot has answered. No screens: what plays there is only shown once it is heard.
    func restore(shelf s: Shelf?, films: [Film]?) {
        if shelf == nil { shelf = s }
        // No time is noted for the row, so it is asked for again.
        if rows[Self.key("all", nil)] == nil, let films { rows[Self.key("all", nil)] = films }
    }

    @discardableResult func loadShelf(_ home: HomeStore) async -> Bool {
        guard !home.demo, !home.frozen, home.client != nil else { return false }
        do {
            let got = try await home.get(Asks.cinema)
            if shelf != got { shelf = got }
            problem = nil
            return true
        } catch {
            guard !Task.isCancelled, shelf == nil else { return false }
            problem = error as? HomeError == .server(404) ? "HomeBot needs its update before it can show Cinema." : HomeError.words(error) ?? "Cinema didn’t load. I’ll keep trying."
            return false
        }
    }

    func loadRow(_ home: HomeStore, mood: String, type: String? = nil, query: String = "") async {
        let k = Self.key(mood, type, query)
        if home.demo { rows[k] = Demo.films.filter { (type == nil || $0.type == type) && (query.isEmpty || $0.title.localizedCaseInsensitiveContains(query)) }; return }
        guard !home.demo, !home.frozen, home.client != nil, rows[k] == nil || Date().timeIntervalSince(rowTimes[k] ?? .distantPast) > 900 else { return }
        failed.remove(k)
        do {
            // Only the row the page opens on is kept for next time.
            let got = try await home.get(Asks.titles(mood, type, query), keep: k == Self.key("all", nil)).titles
            if rows[k] != got { rows[k] = got }
            rowTimes[k] = Date()
        } catch { if !Task.isCancelled, rows[k] == nil { failed.insert(k) } }
    }

    func loadScreens(_ home: HomeStore) async {
        guard !home.demo, !home.frozen, let client = home.client else { return }
        struct Reply: Decodable { let screens: [CinemaScreen] }
        let mine = turn
        guard let r = try? JSONDecoder().decode(Reply.self, from: try await client.get("/api/cinema/screens")), !Task.isCancelled else { return }
        // Just after a tap the screen has not reported back yet, and would undo what was shown.
        guard mine == turn, Date() >= heldUntil else { return }
        let was = screen?.playing?.id
        screens = r.screens; seen = Date()
        if let s = starting, let p = r.screens.first(where: { $0.id == s.screen })?.playing, p.id == s.id, s.season == nil || (p.season == s.season && p.episode == s.episode) { starting = nil }
        if was != screen?.playing?.id { await loadShelf(home) }
        await follow(home)
    }

    /// Knows what comes after the episode that is on.
    private func follow(_ home: HomeStore) async {
        guard let p = screen?.playing, p.type == "series", let id = p.id else { following = nil; followingID = nil; return }
        guard followingID != id else { return }
        followingID = id; following = nil
        let got = await details(home, id, "series")
        if followingID == id { if let got { following = got } else { followingID = nil } }
    }
    private func details(_ home: HomeStore, _ id: String, _ type: String) async -> FilmCard? {
        guard let client = home.client else { return nil }
        return try? JSONDecoder().decode(FilmCard.self, from: try await client.get("/api/cinema/title/\(type)/\(id)", timeout: 25))
    }

    func loadCard(_ home: HomeStore) async {
        guard let f = open, card == nil else { return }
        if home.demo { card = Demo.filmCard(f); return }
        let got = await details(home, f.id, f.type)
        guard open?.id == f.id, !Task.isCancelled else { return }
        if let got { card = got } else { cardProblem = "The details didn’t load, but you can still play it." }
    }

    // MARK: Doing

    func play(_ home: HomeStore, _ id: String, _ type: String, _ name: String, season: Int? = nil, episode: Int? = nil, fromStart: Bool = false) {
        guard !home.frozen else { return }
        guard let s = screen else { home.say(screens == nil ? "Cinema isn’t answering yet" : "Open Cinema on the Mac first, then try again"); return }
        open = nil
        if home.demo {
            change(s.id) { $0.playing = .init(id: id, type: type, title: name, season: season, episode: episode, seconds: 0, duration: 5400, paused: false, volume: 40, age: 0, segments: []) }
            return
        }
        turn += 1
        let start = Start(id: id, name: name, season: season, episode: episode, screen: s.id)
        starting = start
        var body: [String: JSONValue] = ["screen": .string(s.id), "id": .string(id), "type": .string(type), "from_start": .bool(fromStart)]
        if let season, let episode { body["season"] = .number(Double(season)); body["episode"] = .number(Double(episode)) }
        Task {
            do { _ = try await home.client?.post("/api/cinema/play", body, timeout: 25) } catch {
                if starting == start { starting = nil }
                home.say(HomeError.words(error) ?? "\(name) didn’t start"); return
            }
            try? await Task.sleep(for: .seconds(75))
            if starting == start { starting = nil; home.say("\(name) hasn’t started. Have a look at \(s.name).") }
        }
    }

    func pause(_ home: HomeStore) {
        guard let p = screen?.playing else { return }
        send(home, p.paused ? "resume" : "pause") { let at = $0.position(Date(), seen: self.seen); $0.seconds = at; $0.age = 0; $0.paused.toggle() }
    }
    func seek(_ home: HomeStore, to s: Double) {
        guard let p = screen?.playing else { return }
        let to = max(0, p.duration > 0 ? min(p.duration, s) : s)
        send(home, "seek", ["seconds": .number(to.rounded())]) { $0.seconds = to; $0.age = 0 }
    }
    func jump(_ home: HomeStore, _ by: Double) { if let p = screen?.playing { seek(home, to: p.position(Date(), seen: seen) + by) } }
    func stop(_ home: HomeStore) {
        guard let s = screen else { return }
        send(home, "stop") { _ in }
        change(s.id) { $0.playing = nil }
    }
    /// Shows every step, sends only where the finger comes to rest.
    func setVolume(_ home: HomeStore, _ v: Int) {
        guard let s = screen, s.playing != nil else { return }
        hold(); change(s.id) { $0.playing?.volume = Double(v) }
        volumeTask?.cancel()
        volumeTask = Task { try? await Task.sleep(for: .milliseconds(180)); if !Task.isCancelled { send(home, "volume", ["volume": .number(Double(v))]) { _ in } } }
    }

    private func hold() { heldUntil = Date().addingTimeInterval(3); turn += 1 }
    private func change(_ id: String, _ edit: (inout CinemaScreen) -> Void) {
        guard let i = screens?.firstIndex(where: { $0.id == id }) else { return }
        // Everything shown is counted from `seen`, so the others move along with it.
        let now = Date()
        for j in screens!.indices { if let p = screens![j].playing { screens![j].playing!.seconds = p.position(now, seen: seen); screens![j].playing!.age = 0 } }
        seen = now
        edit(&screens![i])
    }
    private func send(_ home: HomeStore, _ action: String, _ more: [String: JSONValue] = [:], show: (inout CinemaScreen.Playing) -> Void) {
        guard !home.frozen, let s = screen else { return }
        change(s.id) { if var p = $0.playing { show(&p); $0.playing = p } }
        guard !home.demo else { return }
        hold()
        let mine = turn
        Task {
            do { _ = try await home.client?.post("/api/cinema/control", ["screen": .string(s.id), "action": .string(action)].merging(more) { a, _ in a }) } catch {
                home.say(HomeError.words(error) ?? "\(s.name) didn’t answer")
                if mine == turn { heldUntil = .distantPast; await loadScreens(home) }
            }
        }
    }

    func save(_ home: HomeStore, _ f: Film) {
        guard card?.saved == false else { return }
        card?.saved = true
        guard !home.demo else { return }
        Task {
            do { _ = try await home.client?.post("/api/cinema/save", ["id": .string(f.id), "type": .string(f.type)], timeout: 20); rows = rows.filter { !$0.key.hasPrefix("saved") } }
            catch { if open?.id == f.id { card?.saved = false }; home.say(HomeError.words(error) ?? "\(f.title) was not saved") }
        }
    }
    /// "Not for me", or taking it back.
    func dismiss(_ home: HomeStore, _ f: Film, undo: Bool) async -> Bool {
        guard !home.demo else { return true }
        do {
            _ = try await home.client?.post("/api/cinema/dismiss", ["id": .string(f.id), "type": .string(f.type), "undo": .bool(undo)])
            if undo { rowTimes = [:] } else { for k in rows.keys where !k.hasPrefix("?") && !k.hasPrefix("saved") { rows[k]?.removeAll { $0.id == f.id } } }
            home.drop(Asks.titles("all"))

            return true
        } catch { home.say(HomeError.words(error) ?? "That didn’t reach Cinema"); return false }
    }

    func sample(_ s: Shelf, _ films: [Film], _ on: [CinemaScreen]) { shelf = s; screens = on; seen = Date(); following = Demo.filmCard(Demo.films[3]); for m in ["all", "scary", "funny", "hindi", "short", "anime", "saved"] { rows[Self.key(m, nil)] = films } }
}
