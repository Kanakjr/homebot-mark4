import Observation
import UIKit
import XCTest
@testable import HomeBot

/// Opening at once: what is kept, what is shown from it, and what never is. Talks to fakebot.py only, with a cache of its own.
@MainActor final class CacheTests: XCTestCase {
    private var dir = FileManager.default.temporaryDirectory.appendingPathComponent("cache-" + UUID().uuidString)
    private var base = URL(string: "http://127.0.0.1:1")!
    private var disk: DiskCache { DiskCache(dir) }

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("cache-" + UUID().uuidString)
        if let a = ProcessInfo.processInfo.environment["FAKEBOT"], let u = URL(string: a), u.host == "127.0.0.1" { base = u }
    }
    override func tearDown() async throws {
        if base.port != 1 { for p in ["delay/0", "down/0", "mute/0", "socket/0"] { try await fake(p) } }
        try? FileManager.default.removeItem(at: dir)
    }

    private func needBot() throws { if base.port == 1 { throw XCTSkip("FAKEBOT is not set") } }
    @discardableResult private func fake(_ path: String) async throws -> Data { try await URLSession.shared.data(from: URL(string: base.absoluteString + "/test/" + path)!).0 }
    private var server: Server { Server(origin: base, key: "test-key") }
    private func store(_ d: DiskCache? = nil) -> HomeStore { let h = HomeStore(disk: d ?? disk); h.forgetServer = {}; return h }
    private func until(_ what: String, _ seconds: Double = 6, _ ok: () -> Bool) async throws {
        let end = Date().addingTimeInterval(seconds)
        while !ok() { if Date() > end { XCTFail("timed out: \(what)"); return }; try await Task.sleep(for: .milliseconds(10)) }
    }
    private func ms(_ from: Date) -> Int { Int(Date().timeIntervalSince(from) * 1000) }

    private func reports(_ h: HomeStore) -> [(String, Bool)] {
        [("today", h.known(h.daySource(ago: 0)) != nil), ("energy", h.known(h.energySource("week")) != nil), ("air", h.known(h.airSource("dust", "week")) != nil),
         ("server", h.known(h.serverSource) != nil), ("network", h.known(h.networkSource("day")) != nil), ("insights", h.known(h.insightSource("week")) != nil), ("costs", h.known(h.costSource("month")) != nil)]
    }

    /// Everything a visit to each page would fetch.
    private func fill(_ d: DiskCache) async throws {
        let h = store(d); h.connect(server); defer { h.stop() }
        try await until("live and settled") { h.link == .live && !h.power.isEmpty && h.homeCheck != nil && h.heardNeeds != nil && h.modes.first?.detail == "From HomeBot" }
        try await until("colours") { h.colours.first?.lamps.first?.swatch == "#FF9435" }
        await h.prefetch(art: false)
        h.background()
    }

    /// With the server down or slow, a fresh start has every page's content before anything is awaited.
    func testFilledCacheShowsAtOnce() async throws {
        try needBot()
        let d = disk
        try await fill(d)
        for trouble in ["down/30", "delay/5"] {
            try await fake("down/0"); try await fake(trouble)
            let began = Date(), h = store(d)
            h.connect(server)
            // No await from here to the last assertion: this is what the first frame has.
            let took = ms(began)
            XCTAssertEqual(h.link, .connecting, trouble)
            XCTAssertEqual(h.state(.table) != nil, true); XCTAssertFalse(h.entities.isEmpty)
            XCTAssertEqual(h.modes.first?.detail, "From HomeBot"); XCTAssertEqual(h.colours.first?.lamps.first?.swatch, "#FF9435")
            XCTAssertEqual(h.power.compactMap(\.watts), [80]); XCTAssertEqual(h.heardNeeds?.map(\.id), ["backup"]); XCTAssertEqual(h.homeCheck?.findings.count, 2)
            XCTAssertEqual(h.shelves?.crates.first?.songs.count, 5)
            XCTAssertEqual(h.cinema.shelf?.continue.first?.minutesLeft, 60); XCTAssertEqual(h.cinema.rows["all|"]?.count, 2); XCTAssertNil(h.cinema.screens)
            XCTAssertNotNil(h.kitchen.book, "needs KITCHEN to point at a HomeBot with a kitchen"); XCTAssertNotNil(h.kitchen.state)
            XCTAssertEqual(h.routines?.routines.first?.detail, "From HomeBot")
            XCTAssertEqual(h.prints.map(\.id), ["boat", "old"]); XCTAssertNotNil(h.printArt["boat"]); XCTAssertNil(h.printNow)
            for (name, there) in reports(h) { XCTAssertTrue(there, "\(name), \(trouble)") }
            for page in Page.allCases where page != .today && page != .power { XCTAssertTrue(h.has(page), "\(page), \(trouble)") }
            print("SPEED relaunch with \(trouble): every page filled in \(took) ms")
            // A refresh that fails leaves what was there.
            if trouble == "down/30" {
                await h.loadShelves(); await h.cinema.loadShelf(h); await h.kitchen.load(h); await h.loadRoutines(); await h.loadPrints(); _ = try? await h.fetch(h.serverSource)
                XCTAssertNotNil(h.shelves); XCTAssertNil(h.shelvesProblem); XCTAssertNotNil(h.cinema.shelf); XCTAssertNil(h.cinema.problem); XCTAssertNotNil(h.routines); XCTAssertFalse(h.routinesMissing)
                XCTAssertNotNil(h.known(h.serverSource)); XCTAssertFalse(h.entities.isEmpty)
            }
            h.stop()
        }
    }

    func testForgetWipesEverything() async throws {
        try needBot()
        let d = disk
        try await fill(d)
        let h = store(d); h.connect(server)
        XCTAssertNotNil(h.shelves); XCTAssertNotNil(d.readHome())
        h.forget()
        XCTAssertNil(h.shelves); XCTAssertNil(h.cinema.shelf); XCTAssertNil(h.kitchen.state); XCTAssertNil(h.routines); XCTAssertTrue(h.prints.isEmpty); XCTAssertTrue(h.printArt.isEmpty); XCTAssertTrue(h.entities.isEmpty)
        d.flush()
        XCTAssertNil(d.readHome()); XCTAssertNil(d.read(Asks.shelves.key, base)); XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("homebot-pages").path))
    }

    /// A reply that arrives after the server was forgotten is not kept.
    func testLateReplyIsDropped() async throws {
        try needBot()
        let d = disk, h = store(d); h.connect(server)
        try await until("live") { h.link == .live }
        try await fake("delay/0.6")
        let asking = Task { await h.loadShelves() }
        try await Task.sleep(for: .milliseconds(200))
        h.forget(); _ = await asking.value; d.flush()
        XCTAssertNil(h.shelves); XCTAssertNil(d.read(Asks.shelves.key, base))
    }

    func testADamagedFileIsDroppedAndIgnored() async throws {
        try needBot()
        let d = disk
        try await fill(d)
        d.write(Data("{ nonsense".utf8), Asks.shelves.key, base); d.writeHome(Data("junk".utf8))
        d.write(Data("junk".utf8), Asks.picture("boat").key, base); d.flush()
        try await fake("down/30")
        let h = store(d); h.connect(server); defer { h.stop() }
        XCTAssertNil(h.shelves); XCTAssertTrue(h.entities.isEmpty); XCTAssertNil(h.printArt["boat"])
        XCTAssertNil(d.read(Asks.shelves.key, base)); XCTAssertNil(d.read(Asks.picture("boat").key, base))
        XCTAssertNotNil(h.cinema.shelf, "the others are fine")
    }

    func testTwoServersNeverMix() async throws {
        try needBot()
        let d = disk
        try await fill(d)
        // The same fake HomeBot under another name is another server.
        let other = Server(origin: URL(string: "http://localhost:\(base.port!)")!, key: "test-key")
        try await fake("down/30")
        let h = store(d); h.connect(other); defer { h.stop() }
        XCTAssertTrue(h.entities.isEmpty); XCTAssertNil(h.shelves); XCTAssertNil(h.cinema.shelf); XCTAssertNil(h.kitchen.state); XCTAssertNil(h.routines); XCTAssertTrue(h.prints.isEmpty); XCTAssertTrue(h.power.isEmpty)
        for (name, there) in reports(h) { XCTAssertFalse(there, name) }
        // And changing servers in a running app clears what was on screen.
        h.connect(server); XCTAssertNotNil(h.shelves)
        h.connect(other); XCTAssertNil(h.shelves); XCTAssertTrue(h.entities.isEmpty)
    }

    /// What was running then is not shown as running now.
    func testNothingGoneByIsShownAsLive() throws {
        let d = disk, origin = base, hourAgo = Date().addingTimeInterval(-3600)
        let playing = Entity("media_player.spotify", "playing", ["media_title": .string("Then"), "media_position": .number(20), "media_duration": .number(200)])
        let printing = Entity("sensor.printer_status", "on", ["gcode_state": .string("running"), "remaining_minutes": .number(12)])
        let lamp = Entity("light.table_lamp", "on", ["brightness": .number(100)])
        d.writeHome(try JSONEncoder().encode(HomeStore.Saved(at: hourAgo, origin: origin, entities: [playing, printing, lamp])))
        let stamp = ISO8601DateFormatter(), day = { (n: Int) in Calendar.current.date(byAdding: .day, value: n, to: Date())!.formatted(KitchenState.local) }
        d.write(Data(#"{"week":[{"date":"\#(day(-1))","recipe":"a"},{"date":"\#(day(0))","recipe":"b"}],"groceries":[],"mine":{},"cook":{"recipe":"b","pan":false,"step":0,"left":600,"added":0,"steps":[{"kind":"cook","title":"t","text":"x","points":[]}]}}"#.utf8), Asks.kitchen.key, origin)
        d.write(Data(#"{"paused":false,"routines":[],"timers":[{"id":"1","name":"gone","time":"a","due":"\#(stamp.string(from: hourAgo))"},{"id":"2","name":"to come","time":"b","due":"\#(stamp.string(from: Date().addingTimeInterval(3600)))"},{"id":"3","name":"unknown","time":"c"}]}"#.utf8), Asks.routines.key, origin)
        d.flush()
        let h = store(d); h.connect(Server(origin: origin, key: "test-key")); defer { h.stop() }
        XCTAssertNil(h.entities["media_player.spotify"]); XCTAssertNil(h.player)
        XCTAssertNil(h.entities["sensor.printer_status"], "that print has ended")
        XCTAssertEqual(h.state(.table)?.on, true)
        XCTAssertNil(h.kitchen.state?.cook); XCTAssertFalse(h.kitchen.following); XCTAssertNil(h.kitchen.word()); XCTAssertEqual(h.kitchen.state?.week.map(\.recipe), ["b"])
        XCTAssertEqual(h.routines?.timers.map(\.name), ["to come"]); XCTAssertTrue(h.routinesUnconfirmed)
        XCTAssertNil(h.cinema.screens)
        // A print that still has time to run stays.
        let fresh = Entity("sensor.printer_status", "on", ["gcode_state": .string("running"), "remaining_minutes": .number(120)])
        XCTAssertFalse(HomeStore.passed(fresh, since: hourAgo)); XCTAssertTrue(HomeStore.passed(printing, since: hourAgo))
    }

    /// "Download now" from minutes ago is not worth showing; a month's bill from an hour ago is.
    func testOldReportsAreLeftOut() throws {
        let d = disk, h = store(d)
        h.connect(Server(origin: URL(string: "http://127.0.0.1:1")!, key: "x")); defer { h.stop() }
        let origin = URL(string: "http://127.0.0.1:1")!
        let net = h.networkSource("day").asks[0].key
        d.write(Data(#"{"mesh_nodes":[],"clients":[],"bandwidth_history":[]}"#.utf8), net, origin); d.flush()
        XCTAssertNotNil(h.known(h.networkSource("day")))
        try FileManager.default.setAttributes([.modificationDate: Date().addingTimeInterval(-600)], ofItemAtPath: d.file(net, origin).path)
        h.memo = [:]
        XCTAssertNil(h.known(h.networkSource("day")))
        XCTAssertTrue(h.daySource(ago: 0).id.hasSuffix(Date().formatted(KitchenState.local)), "today is kept under its date")
    }

    func testTheCacheStaysSmall() throws {
        let d = DiskCache(dir, limit: 10_000), origin = URL(string: "http://127.0.0.1:1")!
        for i in 0..<8 { d.write(Data(repeating: 1, count: 3000), "k\(i)", origin); d.flush(); Thread.sleep(forTimeInterval: 0.02) }
        XCTAssertNil(d.read("k0", origin)); XCTAssertNotNil(d.read("k7", origin))
        XCTAssertEqual((0..<8).filter { d.read("k\($0)", origin) != nil }.count, 3)
    }

    /// Saved when the app goes to sleep, dated when HomeBot last spoke.
    func testSavedOnTheWayToSleep() async throws {
        try needBot()
        let d = disk, h = store(d); h.connect(server)
        try await until("live") { h.link == .live }
        let heard = try XCTUnwrap(h.lastSeen)
        try await Task.sleep(for: .milliseconds(300))
        h.background()
        let s = try JSONDecoder().decode(HomeStore.Saved.self, from: try XCTUnwrap(d.readHome()))
        XCTAssertEqual(s.at.timeIntervalSince1970, try XCTUnwrap(h.lastSeen).timeIntervalSince1970, accuracy: 0.01); XCTAssertEqual(s.origin, base); XCTAssertGreaterThanOrEqual(s.at, heard); XCTAssertFalse(s.entities.isEmpty)
    }

    func testARefusedKeyIsStillSaid() async throws {
        try needBot()
        let h = store(); h.connect(Server(origin: base, key: "wrong")); defer { h.stop() }
        try await until("bad key") { h.link == .badKey }
    }

    /// A socket that opens and says nothing does not keep the screen waiting.
    func testASilentSocketFallsBackToAsking() async throws {
        try needBot()
        try await fake("socket/1")
        let h = store(); h.connect(server); defer { h.stop() }
        let began = Date()
        try await until("live by the plain request") { h.link == .live && !h.entities.isEmpty }
        XCTAssertLessThan(ms(began), 4000)
    }

    /// An event that changes nothing redraws nothing.
    func testUnchangedEventsAreQuiet() async throws {
        try needBot()
        let h = store(); h.connect(server); defer { h.stop() }
        try await until("live") { h.link == .live && h.modes.first?.detail == "From HomeBot" }
        try await fake("set/light.table_lamp?brightness=87"); try await Task.sleep(for: .milliseconds(800))
        var redrawn = false
        withObservationTracking { _ = h.entities } onChange: { redrawn = true }
        try await fake("set/light.table_lamp?brightness=87"); try await Task.sleep(for: .milliseconds(800))
        XCTAssertFalse(redrawn)
        try await fake("set/light.table_lamp?brightness=90"); try await until("a real change") { redrawn }
        try await fake("set/light.table_lamp?brightness=87")
    }

    /// The new HomeBot says less, so a wish must run out without any event.
    func testAWishRunsOutWithoutEvents() async throws {
        try needBot()
        let h = store(); h.connect(server); defer { h.stop() }
        try await until("live") { h.link == .live && h.state(.table)?.on == true }
        try await fake("mute/1")
        h.toggle(.table); XCTAssertEqual(h.state(.table)?.on, false)
        try await Task.sleep(for: .seconds(2)); XCTAssertEqual(h.state(.table)?.on, false, "the wish holds for a while")
        try await until("back to what was last reported", 25) { h.state(.table)?.on == true }
        try await fake("mute/0"); try await fake("set/light.table_lamp?state=on")
    }

    /// The app's own way: after connecting it reads ahead, and asks for nothing it should not.
    func testReadsAheadOnItsOwn() async throws {
        try needBot()
        func log() async throws -> [String] { try JSONDecoder().decode([String].self, from: try await fake("paths")) }
        try await fake("delay/0.3")
        let before = try await log().count
        let h = HomeStore(disk: disk, prefetches: true); h.forgetServer = {}; h.connect(server); defer { h.stop() }
        try await until("live") { h.link == .live }
        let open = Task { await h.loadShelves() } // Music already open: it must not be asked a second time
        try await until("read ahead", 15) { h.cinema.shelf != nil && h.kitchen.state != nil && h.routines != nil && !h.prints.isEmpty && h.known(h.costSource("month")) != nil }
        _ = await open.value; try await Task.sleep(for: .seconds(1))
        let asked = Array(try await log().dropFirst(before))
        print("SPEED read ahead asked: \(asked)")
        for path in ["/api/music", "/api/cinema/home", "/api/routines", "/api/kitchen/book", "/api/printer/prints", "/api/costs?range=month", "/api/server/backups"] { XCTAssertEqual(asked.filter { $0 == path }.count, 1, path) }
        for word in ["camera", "speakers", "devices", "mood/", "/api/ask", "/api/chat", "stream", "music/next", "screens", "talk"] { XCTAssertFalse(asked.contains { $0.contains(word) }, word) }
    }

    /// The first frame with a home the size of a real one: everything restore() reads is made many times bigger.
    func testFirstFrameWithABigCache() async throws {
        try needBot()
        let d = disk
        try await fill(d)
        func grow(_ v: Any, _ times: Int) -> Any {
            if let a = v as? [Any] { let inner = a.map { grow($0, times) }; return a.first is [String: Any] ? (0..<times).flatMap { _ in inner } : inner }
            if let o = v as? [String: Any] { return o.mapValues { grow($0, times) } }
            return v
        }
        var bytes = 0
        for (key, times) in [(Asks.shelves.key, 6), (Asks.cinema.key, 8), (Asks.titles("all").key, 60), (Asks.book.key, 4)] {
            let data = try XCTUnwrap(d.read(key, base), key).data
            let big = try JSONSerialization.data(withJSONObject: grow(try JSONSerialization.jsonObject(with: data), times))
            d.write(big, key, base); bytes += big.count
        }
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 512, height: 512)).pngData { c in
            for i in 0..<4000 { UIColor(hue: CGFloat(i % 97) / 97, saturation: 0.7, brightness: 0.9, alpha: 1).setFill(); c.fill(CGRect(x: (i * 37) % 500, y: (i * 91) % 500, width: 24, height: 24)) }
        }
        var list = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(d.read(Asks.prints.key, base)).data) as? [String: Any])
        let one = try XCTUnwrap((list["prints"] as? [[String: Any]])?.first)
        list["prints"] = (0..<20).map { i in var p = one; p["id"] = "p\(i)"; p["picture"] = true; return p }
        d.write(try JSONSerialization.data(withJSONObject: list), Asks.prints.key, base)
        for i in 0..<20 { d.write(picture, Asks.picture("p\(i)").key, base); bytes += picture.count }
        d.flush()
        try await fake("down/30")
        let began = Date(), h = store(d)
        h.connect(server); defer { h.stop() }
        let took = ms(began)
        XCTAssertEqual(h.printArt.count, 20); XCTAssertNotNil(h.shelves); XCTAssertEqual(h.cinema.rows["all|"]?.count, 120); XCTAssertNotNil(h.kitchen.book)
        print("SPEED first frame, big cache (\(bytes / 1024) KB): \(took) ms; titles \(h.cinema.rows["all|"]?.count ?? 0), recipes \(h.kitchen.book?.recipes.count ?? 0), songs \(h.shelves?.crates.reduce(0) { $0 + $1.songs.count } ?? 0)")
    }

    /// Waits seen from a slow HomeBot (0.4 s a request): the first connection, then a relaunch with the cache.
    func testTimings() async throws {
        try needBot()
        let d = disk
        try await fake("delay/0.4")
        var began = Date()
        let h = store(d); h.connect(server)
        try await until("live") { h.link == .live && !h.entities.isEmpty }; print("SPEED connect to live: \(ms(began)) ms")
        try await until("home page readings") { !h.power.isEmpty && h.heardNeeds != nil && h.homeCheck != nil }; print("SPEED connect to power, needs and check: \(ms(began)) ms")
        began = Date(); await h.loadShelves(); print("SPEED first visit to Music: \(ms(began)) ms")
        began = Date(); await h.cinema.loadShelf(h); print("SPEED first visit to Cinema: \(ms(began)) ms")
        began = Date(); _ = try await h.serverReport(); print("SPEED first visit to System server tab: \(ms(began)) ms")
        h.background()
        began = Date()
        let again = store(d); again.connect(server); defer { again.stop() }
        XCTAssertNotNil(again.shelves); XCTAssertNotNil(again.cinema.shelf); XCTAssertNotNil(again.known(again.serverSource))
        print("SPEED relaunch to Home, Music, Cinema and System content: \(ms(began)) ms")
    }
}
