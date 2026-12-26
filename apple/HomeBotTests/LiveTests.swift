import XCTest
@testable import HomeBot

/// Talks to fakebot.py, never to a real home. Runs only when FAKEBOT names its address.
@MainActor final class LiveTests: XCTestCase {
    private func until(_ what: String, _ seconds: Double = 5, _ ok: () -> Bool) async throws {
        let end = Date().addingTimeInterval(seconds)
        while !ok() { if Date() > end { XCTFail("timed out: \(what)"); return }; try await Task.sleep(for: .milliseconds(40)) }
    }
    private func fetch(_ url: URL) async throws -> [[Any]] { try JSONSerialization.jsonObject(with: try await URLSession.shared.data(from: url).0) as? [[Any]] ?? [] }

    func testLiveHome() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        let h = HomeStore()
        let wrong = await h.check(Server(origin: url, key: "nope")); XCTAssertEqual(wrong, .badKey)
        let gone = await h.check(Server(origin: URL(string: "http://127.0.0.1:1")!, key: "x")); XCTAssertEqual(gone, .unreachable)
        h.connect(Server(origin: url, key: "test-key"))
        try await until("live") { h.link == .live && h.state(.table)?.percent == 34 }
        try await until("power") { h.power.last?.watts == 80 }
        XCTAssertEqual(h.airMode, "fan"); XCTAssertTrue(h.filterNeedsReplacing)

        // A quick drag: the screen follows every step, the lamp gets a few commands and ends on the last.
        for v in 35...95 { h.dim(.table, to: v); XCTAssertEqual(h.state(.table)?.percent, v); try await Task.sleep(for: .milliseconds(10)) }
        try await Task.sleep(for: .seconds(1.5))
        var sent = try await fetch(url.appendingPathComponent("test/log")).filter { $0[0] as? String == "light.table_lamp" }
        XCTAssertLessThan(sent.count, 9); XCTAssertEqual((sent.last?[2] as? [String: Any])?["brightness"] as? Int, 242)
        XCTAssertNil((sent.last?[2] as? [String: Any])?["color_temp_kelvin"]); XCTAssertEqual(h.state(.table)?.percent, 95)

        // Violet and back to white: HomeBot keeps the old violet, the app must not.
        func choice(_ id: String) -> ColourChoice { h.colours.first { $0.id == id }! }
        h.paint([.table], choice("violet")); try await Task.sleep(for: .seconds(1)); XCTAssertEqual(h.state(.table)?.colour, .choice("violet"))
        h.paint([.table, .bedside], choice("candle")); try await Task.sleep(for: .seconds(1.2))
        XCTAssertEqual(h.state(.table)?.colour, .choice("candle")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("candle"))

        h.paint([.bedside], choice("violet")); try await Task.sleep(for: .seconds(1)); XCTAssertEqual(h.state(.bedside)?.colour, .choice("violet"))
        _ = try await fetchVoid(url.appendingPathComponent("test/white"))
        try await until("a white set elsewhere shows") { h.state(.bedside)?.colour == .choice("white") }

        h.setAir("silent"); try await Task.sleep(for: .seconds(0.8)); XCTAssertEqual(h.purifier?.attributes["mode"], .string("silent"))
        h.toggle(.corner); XCTAssertEqual(h.state(.corner)?.on, false)
        try await until("a lamp that fails goes back") { h.state(.corner)?.on == true }
        XCTAssertEqual(h.toast?.text, "Corner lamp didn’t respond")

        // History: every report decodes, with its gaps, and reminders join the live filter reading.
        try await until("reminders") { h.needs.map(\.id) == ["filter", "backup"] }
        let e = try await h.energyReport("week"); XCTAssertEqual(e.comparison?.text, "25% less than the week before"); XCTAssertNil(e.buckets[0].units); XCTAssertEqual(e.plugs["switch.desk"], 1.4)
        let air = try await h.airReport("dust", "week"); XCTAssertNil(air.points[1].value); XCTAssertEqual(air.peakText, "Dustiest around 11 in the morning")
        let day = try await h.dayReport(ago: 0); XCTAssertEqual(day.events.map(\.text), ["Door opened, 33 sec", "Lamps off"]); XCTAssertNil(day.usual.units); XCTAssertEqual(day.totals.lampHours, 0.17)
        let past = try await h.dayReport(ago: 1); XCTAssertEqual(past.date.count, 10)

        // Music: shown at once, confirmed by HomeBot, and silence really is silence.
        XCTAssertEqual(h.player?.title, "Test song"); h.playPause(); XCTAssertEqual(h.player?.playing, false)
        for v in stride(from: 40, through: 0, by: -2) { h.setVolume(v); XCTAssertEqual(h.player?.volume, v); try await Task.sleep(for: .milliseconds(15)) }
        h.playPause(); h.seek(100); try await Task.sleep(for: .seconds(1)); h.setVolume(0); XCTAssertGreaterThan(try XCTUnwrap(h.player).position(at: Date()), 100.8, "changing the volume must not rewind the song")
        h.playPause(); h.seek(100); h.shuffle(); try await Task.sleep(for: .seconds(4.2))
        XCTAssertNil(h.hold); XCTAssertEqual(h.player?.playing, false); XCTAssertEqual(h.player?.volume, 0); XCTAssertEqual(h.player?.position, 100); XCTAssertEqual(h.player?.shuffle, true)
        await h.loadSpeakers(); XCTAssertEqual(h.speakers.map(\.name), ["Echo"])
        let picture = try await h.client?.frame("camera.bedroom_camera"); XCTAssertNotNil(picture.flatMap(UIImage.init(data:)))

        // Printer: a pause arrives; a stop the printer never got is reported, not assumed.
        XCTAssertEqual(h.printer.percent, 42); XCTAssertEqual(h.printer.trays.first?.colour, 0x2FBBA8); XCTAssertEqual(h.printer.timeLeft, "1 h 12 min")
        await h.loadPrints(); XCTAssertEqual(h.shownPrint?.title, "Test boat"); XCTAssertEqual(h.prints.map(\.facts), ["1 h 5 min, 4.5 g", ""]); XCTAssertEqual(Set(h.printArt.keys), ["boat"], "a missing picture is not asked for")
        XCTAssertEqual(h.printer.built, 0.5, accuracy: 0.001)
        let cube = try XCTUnwrap(h.printShape); XCTAssertEqual(cube.id, "boat"); XCTAssertEqual(cube.shape.size, SIMD3(10, 10, 10))
        XCTAssertEqual(cube.shape.height(layer: 5, fallback: 0), 5); XCTAssertEqual(cube.shape.height(layer: 99, fallback: 0), 10); XCTAssertEqual(cube.shape.height(layer: 0, fallback: 0.3), 3, accuracy: 0.01)
        XCTAssertEqual(cube.shape.geometry.elements.first?.primitiveCount, 10 * 4 * 4); XCTAssertEqual(cube.shape.outline(at: 5).count, 5)
        XCTAssertNil(PrintShape(Data())); XCTAssertNil(PrintShape(Data("HBS1".utf8) + Data([255, 255, 255, 127]))); XCTAssertNil(PrintShape(Data(repeating: 7, count: 400)))
        let raw = try await XCTUnwrap(h.client).printModel("boat"); for cut in stride(from: 0, to: raw.count, by: 7) { _ = PrintShape(raw.prefix(cut)) } // must not crash
        h.print("pause", label: "Pausing…"); XCTAssertEqual(h.printerBusy, "Pausing…")
        try await until("paused") { h.printer.isPaused && h.printerBusy == nil }
        h.print("stop", label: "Stopping…"); try await until("stop refused") { h.toast?.text == "The printer didn’t respond" }; XCTAssertTrue(h.printer.isPrinting)

        // A short restart is not an outage; a long one is, and it recovers alone.
        _ = try await fetchVoid(url.appendingPathComponent("test/down/2")); try await Task.sleep(for: .seconds(4)); XCTAssertEqual(h.link, .live)
        _ = try await fetchVoid(url.appendingPathComponent("test/down/9"))
        try await until("offline", 8) { h.link == .offline }
        h.toggle(.table); XCTAssertEqual(h.state(.table)?.on, true)
        try await until("back", 14) { h.link == .live }; XCTAssertEqual(h.toast?.text, "HomeBot is back")
        sent = []; h.stop()
    }
    /// The app follows whatever home HomeBot describes, and an odd answer never empties the screen or blames the key.
    func testHomes() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        func test(_ path: String) async throws { _ = try await fetchVoid(URL(string: a + "/test/" + path)!) }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("homes-" + UUID().uuidString), disk = DiskCache(dir)
        defer { try? FileManager.default.removeItem(at: dir) }
        func fresh(_ which: String) async throws -> HomeStore { // nothing remembered from before
            disk.wipe(); try await test("home?which=" + which)
            let h = HomeStore(disk: disk); h.connect(Server(origin: url, key: "test-key")); return h
        }
        var h = try await fresh("other"); try await until("the other home") { h.link == .live && h.colours.first?.lamps.count == 1 }
        XCTAssertEqual(h.lamps, [TestHomes.spot, TestHomes.shelf]); XCTAssertEqual(h.modes.map(\.id), ["bright"]); XCTAssertNil(h.layout.purifier); XCTAssertEqual(h.layout.pages, [.home, .today, .kitchen, .lights, .routines, .power, .devices])
        h.dim(TestHomes.spot, to: 20); try await Task.sleep(for: .seconds(1))
        let sent = try await fetch(url.appendingPathComponent("test/log")); XCTAssertEqual(sent.last?[0] as? String, "light.reading_spot"); XCTAssertEqual(h.state(TestHomes.spot)?.percent, 20)
        h.background()
        // The last visit is remembered, also what the home has.
        try await test("home?which=broken"); h = HomeStore(disk: disk); h.connect(Server(origin: url, key: "test-key")); XCTAssertEqual(h.lamps.count, 2, "from the last visit")
        try await until("live again") { h.link == .live }; XCTAssertEqual(h.lamps.count, 2, "an error changes nothing"); h.stop()

        h = try await fresh("empty"); try await until("an empty home") { h.link == .live && h.known == .nothing }
        try await Task.sleep(for: .milliseconds(600)); XCTAssertEqual(h.modes, []); XCTAssertEqual(h.colours, []); XCTAssertEqual(h.summary, "Connected"); h.stop()

        h = try await fresh("broken"); try await Task.sleep(for: .seconds(1)); XCTAssertNil(h.known, "not known, so not empty"); XCTAssertNotEqual(h.link, .live); XCTAssertNotEqual(h.link, .badKey)
        try await test("home?which=yours"); try await until("known at last", 8) { h.known?.lamps == HomeLayout.sample.lamps && h.link == .live }; h.stop()

        // An accent lamp with colours of its own: its commands never wait for each other.
        h = try await fresh("dims"); try await until("a dimming accent lamp") { h.link == .live && h.paintable.count == 2 }
        for id in ["violet", "daylight"] { h.paint(h.lamps, h.colours.first { $0.id == id }!); try await Task.sleep(for: .milliseconds(60)) }
        h.dim(h.lamps[1], to: 30); try await Task.sleep(for: .seconds(2))
        let last = try await fetch(url.appendingPathComponent("test/log")).last { $0[0] as? String == "light.shelf" }
        XCTAssertEqual((last?[2] as? [String: Any])?["brightness"] as? Int, 30); XCTAssertEqual(h.state(h.lamps[1])?.colour, .choice("daylight")); h.stop()

        for odd in ["none", "locked"] { h = try await fresh(odd); try await until("an older HomeBot, " + odd) { h.link == .live && h.known == .sample }; h.stop() }
        try await test("home?which=yours")
    }
    /// A mode is one request; Undo puts every lamp back exactly; an older HomeBot gets the lamps one by one.
    func testModes() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        func test(_ path: String, _ query: String = "") async throws { _ = try await fetchVoid(URL(string: a + "/test/" + path + (query.isEmpty ? "" : "?" + query))!) }
        var mark = 0
        /// What was asked of HomeBot since the last call.
        func sent() async throws -> [[Any]] { let all = try await fetch(url.appendingPathComponent("test/log")); defer { mark = all.count }; return Array(all.dropFirst(mark)) }
        func body(_ list: [[Any]], _ entity: String) -> [String: Any]? { list.last { $0[0] as? String == entity }?[2] as? [String: Any] }
        // A white between the named ones, so Undo has to remember the number itself.
        try await test("modes", "corner=1"); try await test("set/switch.corner_lamp")
        try await test("set/light.table_lamp", "brightness=128&kelvin=3000"); try await test("set/light.bedside", "brightness=55&kelvin=2700")
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); defer { h.stop() }
        try await until("live, with HomeBot's list") { h.link == .live && h.modes.first?.detail == "From HomeBot" && h.state(.table)?.percent == 50 }
        func mode(_ id: String) -> RoomMode { h.modes.first { $0.id == id }! }
        func choice(_ id: String) -> ColourChoice { h.colours.first { $0.id == id }! }
        _ = try await sent()

        h.run(mode("relax"))
        XCTAssertEqual(h.state(.table)?.percent, 40); XCTAssertEqual(h.state(.table)?.colour, .choice("candle")); XCTAssertEqual(h.state(.corner)?.on, false); XCTAssertEqual(h.mode, "relax")
        try await Task.sleep(for: .seconds(1.5))
        var s = try await sent(); XCTAssertEqual(s.count, 1, "one request, not three lamp commands"); XCTAssertEqual(s.first?[1] as? String, "relax")
        XCTAssertEqual(h.mode, "relax"); XCTAssertEqual(h.state(.bedside)?.percent, 30)

        h.undo()
        try await Task.sleep(for: .seconds(1.5)); s = try await sent()
        XCTAssertEqual(body(s, "light.table_lamp")?["color_temp_kelvin"] as? Int, 3000); XCTAssertEqual(body(s, "light.table_lamp")?["brightness"] as? Int, 128)
        XCTAssertEqual(body(s, "light.bedside")?["color_temp_kelvin"] as? Int, 2700); XCTAssertEqual(body(s, "light.bedside")?["keep_corner"] as? Bool, true)
        XCTAssertEqual(body(s, "light.table_lamp")?["keep_corner"] as? Bool, true); XCTAssertEqual(body(s, "switch.corner_lamp")?["action"] as? String, "turn_on")
        XCTAssertEqual(h.state(.table)?.percent, 50); XCTAssertEqual(h.state(.corner)?.on, true); XCTAssertNil(h.mode)

        // Picking a warm colour switches the corner lamp off; by hand it comes back and stays.
        h.paint([.table], choice("daylight")); try await Task.sleep(for: .seconds(1)); s = try await sent(); XCTAssertNil(body(s, "switch.corner_lamp"))
        h.paint([.table], choice("warm")); XCTAssertEqual(h.state(.corner)?.on, false); try await Task.sleep(for: .seconds(1)); s = try await sent()
        XCTAssertEqual(body(s, "switch.corner_lamp")?["action"] as? String, "turn_off"); XCTAssertNil(body(s, "light.table_lamp")?["keep_corner"])
        h.toggle(.corner); try await Task.sleep(for: .seconds(1)); XCTAssertEqual(h.state(.corner)?.on, true); _ = try await sent()

        // A dim still on its way when the mode is tapped must not land after it.
        for v in [60, 70, 80] { h.dim(.table, to: v) }
        h.run(mode("study")); try await Task.sleep(for: .seconds(1.5)); s = try await sent()
        XCTAssertEqual(s.last?[0] as? String, "mode"); XCTAssertEqual(h.state(.table)?.percent, 100); XCTAssertEqual(h.mode, "study")
        XCTAssertEqual(h.airMode, "silent")

        // Dimming straight after a change of colour, before the lamp has reported, sends no colour again.
        h.paint([.table], choice("daylight")); try await Task.sleep(for: .seconds(1))
        h.run(mode("study")); h.dim(.table, to: 70); try await Task.sleep(for: .seconds(1.5)); s = try await sent()
        XCTAssertNil(body(s, "light.table_lamp")?["color_temp_kelvin"]); XCTAssertEqual(h.state(.corner)?.on, true)
        h.paint([.table], choice("daylight")); try await Task.sleep(for: .seconds(1))
        h.paint([.table], choice("warm")); try await Task.sleep(for: .milliseconds(200)); h.toggle(.corner); h.dim(.table, to: 60)
        try await Task.sleep(for: .seconds(1.5)); XCTAssertEqual(h.state(.corner)?.on, true, "by hand, then a dim")
        // The corner lamp tapped while the colour is still on its way waits for it.
        h.paint([.table], choice("daylight")); try await Task.sleep(for: .seconds(1))
        h.paint([.table], choice("warm")); h.toggle(.corner); try await Task.sleep(for: .seconds(1.5))
        XCTAssertEqual(h.state(.corner)?.on, true, "by hand, at once")
        _ = try await sent()

        // A lamp that does not answer is named, and shows what it really is.
        try await test("modes", "corner=1&fail=Bedside")
        h.run(mode("goodnight")); XCTAssertEqual(h.state(.bedside)?.on, false)
        try await until("told") { h.toast?.text == "Goodnight is on, but Bedside didn’t respond" }
        XCTAssertEqual(h.state(.bedside)?.on, true); XCTAssertEqual(h.state(.table)?.on, false); XCTAssertNil(h.mode)

        // An older HomeBot has no modes: the same lamps, one by one.
        try await test("modes", "corner=1&older=1"); _ = try await sent()
        h.run(mode("movie")); try await Task.sleep(for: .seconds(1.5)); s = try await sent()
        XCTAssertEqual(s.first?[0] as? String, "mode"); XCTAssertEqual(s.count, 4)
        XCTAssertEqual(body(s, "light.bedside")?["brightness"] as? Int, 10); XCTAssertEqual(body(s, "light.bedside")?["color_temp_kelvin"] as? Int, 2500)
        XCTAssertEqual(body(s, "light.table_lamp")?["action"] as? String, "turn_off"); XCTAssertEqual(h.mode, "movie")
        try await test("modes")
    }
    /// A pair sends each lamp its own colour; the list, the reports and Undo all agree on which is which.
    /// Named to run after testLiveHome, which expects the fake home as it starts.
    @MainActor func testRoutines() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); defer { h.stop() }
        try await until("live") { h.link == .live }
        await h.loadRoutines()
        let first = try XCTUnwrap(h.routines?.routines.first)
        XCTAssertEqual(first.detail, "From HomeBot"); XCTAssertTrue(first.last.hasSuffix(": Done"), first.last)
        h.switchRoutine(first); XCTAssertEqual(h.routines?.routines.first?.on, false, "shown at once")
        h.pauseRoutines(true); try await Task.sleep(for: .seconds(1)); await h.loadRoutines()
        XCTAssertEqual(h.routines?.paused, true); XCTAssertEqual(h.routines?.routines.first?.on, false)
        h.lightsOff(in: 30); try await until("the timer") { h.routines?.timers.first?.name == "lights off 30" }
        let why = await h.setTimer("tell me when the print finishes"); XCTAssertEqual(why, "Nothing is printing right now."); XCTAssertEqual(h.routines?.timers.count, 1)
        let fine = await h.setTimer("lights off every night at 11"); XCTAssertNil(fine); XCTAssertEqual(h.routines?.timers.last?.name, "lights off every night at 11 0")
        _ = try await fetchVoid(URL(string: a + "/test/refuse/1")!)
        let broken = await h.setTimer("lights off at 11"); XCTAssertEqual(broken, "The timer was not set.")
        h.pauseRoutines(false); try await until("goes back when refused") { h.routines?.paused == true && h.toast?.text == "Nothing was changed" }
        _ = try await fetchVoid(URL(string: a + "/test/refuse/0")!)
        h.cancelTimer(try XCTUnwrap(h.routines?.timers.first)); XCTAssertEqual(h.routines?.timers, [])
        h.pauseRoutines(false); try await Task.sleep(for: .seconds(1)); await h.loadRoutines()
        XCTAssertEqual(h.routines?.timers, []); XCTAssertEqual(h.routines?.paused, false)
    }
    private func bot() async throws -> (HomeStore, URL) {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); try await until("live") { h.link == .live && h.player != nil }
        return (h, url)
    }
    /// The records: they load, play from the one tapped, and a mood that fails says why.
    func testRecords() async throws {
        let (h, url) = try await bot(); defer { h.stop() }
        await h.loadShelves(); await h.loadNext()
        let songs = try XCTUnwrap(h.shelves?.crates.first?.songs); XCTAssertEqual(songs.count, 5); XCTAssertEqual(h.comingUp.map(\.uri), ["spotify:track:8", "spotify:track:9"])
        XCTAssertEqual(h.player?.repeating, "off"); h.cycleRepeat(); XCTAssertEqual(h.player?.repeating, "context")
        h.play(songs, from: songs[2]); XCTAssertEqual(h.musicStarting, songs[2].title); try await until("started") { h.musicStarting == nil && h.player?.title == "spotify:track:3" }
        let sent = try await fetch(url.appendingPathComponent("test/log")).last { (($0[2] as? [String: Any])?["params"] as? [String: Any])?["uris"] != nil }
        XCTAssertEqual(((sent?[2] as? [String: Any])?["params"] as? [String: Any])?["uris"] as? [String], [3, 4, 5, 1, 2].map { "spotify:track:\($0)" })
        try await until("repeat confirmed", 6) { h.hold == nil && h.player?.repeating == "context" }
        _ = try await fetchVoid(URL(string: url.absoluteString + "/test/music?refuse=inside")!)
        h.play(songs); try await until("refused inside") { h.musicStarting == nil }; XCTAssertEqual(h.toast?.text, "No speaker is awake")
        _ = try await fetchVoid(URL(string: url.absoluteString + "/test/music?refuse=error")!)
        h.play(try XCTUnwrap(h.shelves?.tapes.first)); try await until("refused") { h.musicStarting == nil }; XCTAssertEqual(h.toast?.text, "A tape didn’t start. Pick a speaker, then try again.")
        _ = try await fetchVoid(url.appendingPathComponent("test/music"))
        h.askMood("a long drive"); XCTAssertTrue(h.moodBusy); try await until("mood") { !h.moodBusy }; XCTAssertEqual(h.toast?.text, "Songs for a long drive"); XCTAssertEqual(h.comingUp.count, 1)
        h.askMood("nothing"); try await until("refused") { !h.moodBusy }; XCTAssertEqual(h.toast?.text, "Spotify is not open anywhere"); XCTAssertEqual(h.link, .live)
    }
    /// The remote: what was tapped shows at once and is not undone by a screen that reports late.
    func testCinema() async throws {
        let (h, url) = try await bot(); defer { h.stop() }
        let c = h.cinema
        _ = try await fetchVoid(URL(string: url.absoluteString + "/test/cinema?down=Cinema%20needs%20its%20update")!)
        await c.loadShelf(h); XCTAssertEqual(c.problem, "Cinema needs its update"); await c.loadRow(h, mood: "all"); XCTAssertEqual(c.failed, ["all|"])
        _ = try await fetchVoid(url.appendingPathComponent("test/cinema"))
        c.chosen = nil; await c.loadShelf(h); await c.loadScreens(h); await c.loadRow(h, mood: "all"); await c.loadRow(h, mood: "scary", type: "series")
        XCTAssertNil(c.problem); XCTAssertEqual(c.shelf?.continue.first?.minutesLeft, 60); XCTAssertEqual(c.shelf?.episodes.first?.when(), "Out now"); XCTAssertEqual(c.rows["all|"]?.count, 2); XCTAssertEqual(c.rows["scary|series"]?.map(\.type), ["series"]); XCTAssertEqual(c.failed, [])

        let show = try XCTUnwrap(c.rows["all|"]?.last)
        c.open = show; await c.loadCard(h); XCTAssertEqual(c.card?.next?.episode, 3)
        c.play(h, show.id, show.type, show.title, season: 1, episode: 3); XCTAssertNil(c.open); XCTAssertEqual(c.starting?.name, "A series")
        await c.loadScreens(h); XCTAssertNotNil(c.starting, "still looking for the best version")
        try await Task.sleep(for: .seconds(1.5)); await c.loadScreens(h); XCTAssertNil(c.starting); XCTAssertEqual(c.screen?.playing?.part, "Season 1, episode 3"); XCTAssertEqual(c.following?.after(1, 3)?.episode, 4)

        c.pause(h); XCTAssertEqual(c.screen?.playing?.paused, true); await c.loadScreens(h); XCTAssertEqual(c.screen?.playing?.paused, true, "an old report must not undo the tap")
        c.seek(h, to: 500); XCTAssertEqual(c.screen?.playing?.seconds, 500)
        for v in stride(from: 50, through: 20, by: -5) { c.setVolume(h, v); try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(c.screen?.playing?.volume, 20); XCTAssertEqual(c.screen?.playing?.seconds ?? 0, 500, accuracy: 0.1)
        try await Task.sleep(for: .seconds(3.4)); await c.loadScreens(h); XCTAssertEqual(c.screen?.playing?.volume, 20); XCTAssertEqual(c.screen?.playing?.seconds, 500); XCTAssertEqual(c.screen?.playing?.paused, true)
        let volumes = try await fetch(url.appendingPathComponent("test/log")).filter { ($0[2] as? [String: Any])?["action"] as? String == "volume" && $0[0] as? String == "cinema" }; XCTAssertEqual(volumes.count, 1)
        c.stop(h); XCTAssertNil(c.screen?.playing); try await Task.sleep(for: .seconds(3.2)); await c.loadScreens(h); XCTAssertNil(c.screen?.playing)

        c.open = show; await c.loadCard(h); c.save(h, show); XCTAssertEqual(c.card?.saved, true)
        let gone = await c.dismiss(h, show, undo: false); XCTAssertTrue(gone); XCTAssertEqual(c.rows["all|"]?.count, 1)
    }

    func testPairColours() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        func test(_ path: String, _ query: String = "") async throws { _ = try await fetchVoid(URL(string: a + "/test/" + path + (query.isEmpty ? "" : "?" + query))!) }
        var mark = 0
        func sent() async throws -> [[Any]] { let all = try await fetch(url.appendingPathComponent("test/log")); defer { mark = all.count }; return Array(all.dropFirst(mark)) }
        func bodies(_ list: [[Any]], _ entity: String) -> [[String: Any]] { list.filter { $0[0] as? String == entity }.compactMap { $0[2] as? [String: Any] } }
        func rgb(_ list: [[Any]], _ entity: String) -> [Int]? { bodies(list, entity).last?["rgb_color"] as? [Int] }
        let table = "light.table_lamp", bedside = "light.bedside"
        try await test("modes", "corner=1"); try await test("set/switch.corner_lamp")
        try await test("set/light.table_lamp", "brightness=128&kelvin=3000"); try await test("set/light.bedside", "brightness=55&kelvin=2700")
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); defer { h.stop() }
        try await until("live, with HomeBot's list") { h.link == .live && h.colours.first?.lamps.first?.swatch == "#FF9435" && h.state(.table)?.percent == 50 }
        func choice(_ id: String) -> ColourChoice { h.colours.first { $0.id == id }! }
        /// What the lamps themselves say, once the app has stopped showing its own wish.
        func settled() async throws { try await Task.sleep(for: .seconds(1.5)) }
        _ = try await sent()

        h.paint([.table, .bedside], choice("ocean")); XCTAssertEqual(h.state(.corner)?.on, false); try await settled()
        var s = try await sent()
        XCTAssertEqual(rgb(s, table), [0, 87, 255]); XCTAssertEqual(rgb(s, bedside), [24, 225, 255])
        XCTAssertEqual(bodies(s, "switch.corner_lamp").last?["action"] as? String, "turn_off")
        XCTAssertEqual(h.entities[bedside]?.attributes["color_temp"], .null)
        XCTAssertEqual(h.state(.table)?.colour, .choice("ocean")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("ocean"))
        XCTAssertEqual(h.state(.table)?.percent, 50); XCTAssertEqual(h.state(.bedside)?.percent, 55)

        h.dim(.table, to: 70); h.dim(.bedside, to: 20); try await settled(); s = try await sent()
        XCTAssertFalse(bodies(s, table).isEmpty); XCTAssertTrue((bodies(s, table) + bodies(s, bedside)).allSatisfy { $0["rgb_color"] == nil && $0["color_temp_kelvin"] == nil })

        h.paint([.bedside], choice("rose")); try await settled(); s = try await sent()
        XCTAssertEqual(rgb(s, bedside), [255, 122, 176]); XCTAssertTrue(bodies(s, table).isEmpty, "one lamp only")
        XCTAssertEqual(h.state(.bedside)?.colour, .choice("rose")); XCTAssertEqual(h.state(.table)?.colour, .choice("ocean"))
        h.paint([.table, .bedside], choice("ocean")); try await settled()

        // A mode after a pair, and Undo back to the pair.
        h.run(h.modes.first { $0.id == "relax" }!); try await settled()
        XCTAssertEqual(h.state(.table)?.colour, .choice("candle")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("candle")); XCTAssertEqual(h.mode, "relax")
        let bedsideWas = [24, 225, 255]
        _ = try await sent(); h.undo(); try await settled(); s = try await sent()
        XCTAssertEqual(rgb(s, table), [0, 87, 255]); XCTAssertEqual(bodies(s, table).last?["keep_corner"] as? Bool, true)
        XCTAssertLessThanOrEqual(ColourChoice.distance(rgb(s, bedside) ?? [], bedsideWas), 3, "as the lamp reported it")
        XCTAssertEqual(bodies(s, bedside).last?["keep_corner"] as? Bool, true)
        XCTAssertEqual(h.state(.table)?.colour, .choice("ocean")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("ocean"))

        // A colour set by voice has no name, is left alone by dimming, and comes back exactly.
        try await test("set/light.table_lamp", "rgb=0-255-0")
        try await until("another colour") { h.state(.table)?.colour == .other([0, 255, 0]) }
        _ = try await sent(); h.dim(.table, to: 40); try await settled(); s = try await sent()
        XCTAssertNil(rgb(s, table)); XCTAssertNil(bodies(s, table).last?["color_temp_kelvin"])
        h.allOffOrOn(); try await settled(); h.undo(); try await settled(); s = try await sent()
        XCTAssertEqual(rgb(s, table), [0, 255, 0])
        h.run(h.modes.first { $0.id == "study" }!); try await settled(); _ = try await sent()
        h.undo(); try await settled(); s = try await sent(); XCTAssertEqual(rgb(s, table), [0, 255, 0])

        // An older HomeBot has no list: the app's own.
        try await test("modes", "corner=1&older=1"); h.stop(); h.resume()
        try await until("the app's own list") { h.colours == ColourChoice.builtIn }
        try await test("modes")
    }
    /// Saved replies from the real HomeBot, kept outside the project.
    func testRealReplies() throws {
        guard let dir = ProcessInfo.processInfo.environment["REAL"] else { throw XCTSkip("REAL is not set") }
        func file(_ n: String) throws -> Data { try Data(contentsOf: URL(fileURLWithPath: dir).appendingPathComponent(n)) }
        let all = try JSONDecoder().decode(EntitiesReply.self, from: file("entities.json")).all
        let live = try XCTUnwrap(JSONDecoder().decode(LiveMessage.self, from: file("init.json")).entities)
        for list in [all, live] {
            for l in HomeLayout.sample.lamps { let e = try XCTUnwrap(list.first { $0.id == l.entity }); XCTAssertNotNil(l.state(from: e), l.name) }
            XCTAssertNotNil(list.first { $0.id == "fan.air_purifier" }?.number("humidity")); XCTAssertNotNil(list.first { $0.id == "switch.desk" }?.number("power"))
        }
        let h = PowerHistory.hours(from: try JSONDecoder().decode(EnergyReply.self, from: file("energy.json")).history)
        XCTAssertGreaterThan(h.compactMap(\.watts).count, 18)
    }
    /// Reports saved from the real history code decode and make sense. Runs only when REALHISTORY names their folder.
    func testRealHistory() throws {
        guard let dir = ProcessInfo.processInfo.environment["REALHISTORY"] else { throw XCTSkip("REALHISTORY is not set") }
        func read<T: Decodable>(_ n: String, _ t: T.Type) throws -> T { let d = JSONDecoder(); d.keyDecodingStrategy = .convertFromSnakeCase; return try d.decode(T.self, from: Data(contentsOf: URL(fileURLWithPath: dir).appendingPathComponent(n + ".json"))) }
        for (r, n) in [("day", 24), ("week", 7), ("month", 30)] {
            let e = try read("energy-" + r, EnergyReport.self); XCTAssertEqual(e.buckets.count, n); XCTAssertGreaterThan(e.units, 0.2); XCTAssertEqual(e.plugs.values.reduce(0, +), e.units, accuracy: 0.03)
            for m in ["dust", "temperature", "humidity"] { let a = try read("air-\(m)-\(r)", AirReport.self); XCTAssertNotNil(a.average); XCTAssertEqual(a.typical.count, 24) }
        }
        let y = try read("day-1", DayReport.self); XCTAssertEqual(Double(y.events.filter { $0.text.hasPrefix("Door") }.count), y.totals.door); XCTAssertNotNil(y.usual.units)
        _ = try read("day-0", DayReport.self)
        struct Reply: Decodable { let items: [Need] }; XCTAssertFalse(try read("attention", Reply.self).items.isEmpty)
    }
    /// The monitor is slow and may refuse: the screen shows the wish at once, sends only the newest, and ends on the truth.
    func testMonitor() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); defer { h.stop() }
        try await until("live") { h.link == .live && h.monitor?.brightness == 100 }
        XCTAssertEqual(h.monitorText, "Mac")
        for v in stride(from: 98, through: 40, by: -2) { h.setMonitor(brightness: v); XCTAssertEqual(h.monitor?.brightness, v); try await Task.sleep(for: .milliseconds(20)) }
        h.setMonitor(on: false); XCTAssertEqual(h.monitorText, "Off"); h.setMonitor(on: true)
        try await until("sent", 8) { h.monitorTask == nil && h.monitorQueue.isEmpty && h.entities["switch.monitor"]?.number("brightness") == 40 }
        XCTAssertEqual(h.monitor?.brightness, 40); XCTAssertEqual(h.monitor?.on, true)
        let sent = try await fetch(url.appendingPathComponent("test/log")).filter { $0[0] as? String == "switch.monitor" }
        let levels = sent.compactMap { (($0[2] as? [String: Any])?["params"] as? [String: Any])?["brightness"] as? Int }
        XCTAssertLessThan(levels.count, 5); XCTAssertEqual(levels.last, 40)
        XCTAssertFalse(sent.contains { ($0[2] as? [String: Any])?["action"] as? String == "turn_off" }, "off then on quickly sends only the last")
        h.setMonitor(volume: 5); try await until("refused volume goes back") { h.monitor?.volume == 68 && h.toast?.text == "The monitor didn’t respond" }
        h.setMonitor(input: "HDMI"); XCTAssertEqual(h.monitorText, "Xbox"); XCTAssertNil(h.monitor?.advice)
        try await until("back to the Mac, and it says why", 14) { h.monitorText == "Mac" && h.monitor?.advice?.contains("Is the Xbox on?") == true }
    }
    /// Plays into silence and keeps time like the real thing.
    private final class Quiet: TalkSound {
        var ends = Date.distantPast, bytes = 0, hushed = 0, stopped = false, mic: (@Sendable (Data) -> Void)?
        var pending: Double { max(0, ends.timeIntervalSinceNow) }
        var voiceLevel: Float { pending > 0 ? 0.5 : 0 }
        func start(_ mic: @escaping @Sendable (Data) -> Void) async -> String? { self.mic = mic; return nil }
        func play(_ pcm: Data) { bytes += pcm.count; ends = max(ends, Date()).addingTimeInterval(Double(pcm.count) / 48000) }
        func hush() { hushed += 1; ends = .distantPast }
        func stop() { stopped = true }
    }

    func testTalk() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); defer { h.stop() }
        try await until("live") { h.link == .live }
        let t = Talk(), s = Quiet(); t.makeAudio = { s }
        t.begin(h); XCTAssertTrue(t.open); XCTAssertEqual(t.phase, .connecting)
        try await until("listening") { t.phase == .listening && s.mic != nil }; XCTAssertEqual(t.name, "Nova")

        // The microphone reaches HomeBot, and not while it is off.
        func heardMic() async throws -> Int { try await fetch(url.appendingPathComponent("test/log")).filter { $0[0] as? String == "mic" }.count }
        s.mic?(Data(repeating: 9, count: 1280)); try await Task.sleep(for: .milliseconds(200)); let one = try await heardMic(); XCTAssertEqual(one, 1)
        t.toggleMute(); s.mic?(Data(repeating: 9, count: 1280)); try await Task.sleep(for: .milliseconds(200)); let still = try await heardMic(); XCTAssertEqual(still, 1); t.toggleMute()

        // A lamp: thinking, a note of what is happening, then its live control and words in time with the voice.
        t.type("lamp"); try await until("thinking") { t.phase == .thinking && t.work == "Setting table lamp" && t.heard == "lamp" }
        try await until("card") { t.cards.first?.kind == .devices(["light.table_lamp"]) }; XCTAssertNil(t.work)
        try await until("speaking") { t.phase == .speaking && t.said == "First. " }
        try await until("all said") { t.said == "First. Second." && t.phase == .listening }; XCTAssertEqual(s.bytes, 57600)
        try await until("the lamp itself") { h.state(.table)?.percent == 40 }

        // Talking over her stops her at once.
        t.type("tea"); try await until("speaking again") { t.phase == .speaking }; XCTAssertEqual(t.cards.map(\.id), ["show:tea", "devices"]); XCTAssertEqual(t.tint, 0xFF8F4D)
        t.take(.object(["type": .string("interrupted")])); XCTAssertEqual(s.hushed, 1); try await until("listening again") { t.phase == .listening }; XCTAssertEqual(t.said, "First. ")

        // A question that needs a yes shows two buttons, once.
        t.type("film"); try await until("asked") { t.ask?.text == "download it" }; t.answer(false); XCTAssertNil(t.ask)
        try await until("no reached HomeBot") { t.said.contains("Left alone.") }

        t.type("quiet"); try await until("stopped by itself") { t.isOver }; XCTAssertTrue(t.open); XCTAssertTrue(s.stopped)
        t.begin(h); try await until("again") { t.phase == .listening }; XCTAssertTrue(t.cards.isEmpty)
        t.type("bye"); try await until("goodbye closes it") { !t.open }
        t.start(HomeClient(server: Server(origin: url, key: "wrong"))); try await until("a refusal is said") { t.isOver }; t.close()
    }
    /// The same code against HomeBot's real talk link and the real Gemini, with pretend devices. Needs TALKSERVER and a spoken sentence.
    func testTalkWithGemini() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let a = env["TALKSERVER"], let url = URL(string: a), url.host == "127.0.0.1", let f = env["SPOKEN"] else { throw XCTSkip("TALKSERVER is not set") }
        let t = Talk(), s = Quiet(), voice = try Data(contentsOf: URL(fileURLWithPath: f)); t.makeAudio = { s }
        t.start(HomeClient(server: Server(origin: url, key: "test-key")))
        try await until("ready", 15) { t.phase == .listening && s.mic != nil }
        let mic = Task { for i in 0..<700 { let at = i * 1280; s.mic?(at < voice.count ? voice.subdata(in: at..<min(voice.count, at + 1280)) : Data(count: 1280)); try await Task.sleep(for: .milliseconds(40)) } }
        defer { mic.cancel(); t.close() }
        try await until("lamp card", 15) { t.cards.first?.kind == .devices(["light.table_lamp"]) }
        try await until("her voice", 15) { t.phase == .speaking && s.bytes > 0 }
        try await until("finished", 20) { t.phase == .listening && !t.said.isEmpty }
        print("GEMINI heard: \(t.heard) said: \(t.said)")
    }
    /// The System page: what it reads, and a server that has none of it.
    func testSystem() async throws {
        let (h, url) = try await bot(); defer { h.stop() }
        try await until("live") { h.link == .live }
        let s = try await h.serverReport()
        XCTAssertEqual(s.containers.map(\.name), ["notes", "home-cinema", "tunnel", "old-test"]); XCTAssertEqual(s.containers.map(\.words), ["Not healthy", "Up 19 hours", "Up 3 days", "Stopped"])
        XCTAssertEqual(s.routes.map(\.target), ["this Mac:3001"]); XCTAssertEqual(s.backups.map(\.late), [false, true]); XCTAssertEqual(ago(s.backups[0].at), "9 hours ago")
        let n = try await h.networkReport("day")
        XCTAssertEqual(n.line("download", hours: 24, steps: 48).last, 300); XCTAssertEqual(n.clients.map(\.link), ["2.4 GHz", "Cable"])
        let i = try await h.insightReport("week")
        XCTAssertEqual(i.byKind.map(\.count), [12]); XCTAssertEqual(i.turns("binary_sensor.room_door").last?.value, 3); XCTAssertEqual(i.days, 7)
        await h.loadCheck(); XCTAssertEqual(h.homeCheck?.worstFirst.map(\.id), ["b", "a"]); XCTAssertEqual(h.checkWord, "Check")
        _ = try await fetchVoid(url.appendingPathComponent("test/sick/1"))
        do { _ = try await h.serverReport(); XCTFail("nothing answers") } catch { XCTAssertEqual(error as? HomeError, .server(404)) }
        await h.loadCheck(); XCTAssertEqual(h.checkWord, "Check") // one missed answer keeps the last
        _ = try await fetchVoid(url.appendingPathComponent("test/sick/0"))
    }
    private func fetchVoid(_ u: URL) async throws -> Int { try await URLSession.shared.data(from: u).0.count }
}
