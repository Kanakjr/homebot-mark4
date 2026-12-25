import SceneKit
import SwiftUI
import XCTest
@testable import HomeBot

/// Draws every screen with the sample home. Runs only when SHOTS names a folder.
final class ScreenshotTests: XCTestCase {
    /// Only a door that opens while they are expected lights the room, and only once.
    @MainActor func testWelcomeIsForOneArrival() {
        let home = HomeStore(); home.startDemo()
        home.entities["binary_sensor.room_door"] = Entity("binary_sensor.room_door", "off")
        let door = { (s: String) in Entity("binary_sensor.room_door", s) }
        home.noticeDoor(door("on")); XCTAssertNil(home.arrived)
        home.expecting = true
        home.noticeDoor(door("off")); XCTAssertNil(home.arrived)
        home.noticeDoor(door("on")); XCTAssertNotNil(home.arrived); XCTAssertFalse(home.expecting)
    }

    /// In the evening a dark room gets the shared Bright mode, corner lamp too; by day, or with a lamp on, nothing changes.
    @MainActor func testWelcomeLights() {
        let home = HomeStore(); home.startDemo()
        for l in home.lamps where home.state(l)?.on == true { home.toggle(l) }
        XCTAssertEqual(home.lampsOn, 0)
        home.arrive(at: 12); XCTAssertEqual(home.lampsOn, 0)
        home.arrive(at: 20); XCTAssertEqual(home.mode, "bright"); XCTAssertEqual(home.state(.corner)?.on, true); XCTAssertEqual(home.lampsOn, 3)
        home.toggle(.corner); home.arrive(at: 20); XCTAssertEqual(home.state(.corner)?.on, false)
    }

    @MainActor func testDrawScreens() async throws {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("SHOTS is not set") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194)
        let shots: [(String, Page, Bool, CGSize, Bool, Bool, String?)] = [
            ("home-light", .home, false, land, true, false, nil), ("home-dark", .home, true, land, false, false, "movie"),
            ("home-answer", .home, false, land, true, false, nil), ("home-portrait", .home, false, port, false, false, nil), ("home-offline", .home, false, land, true, true, nil),
            ("lights-light", .lights, false, land, true, false, "study"), ("lights-dark", .lights, true, port, false, false, nil),
            ("music-light", .music, false, land, true, false, nil), ("music-dark", .music, true, port, false, false, nil), ("printer-light", .printer, false, land, true, false, nil), ("printer-dark", .printer, true, port, false, false, nil),
            ("camera-dark", .camera, true, land, true, false, nil), ("busy-light", .home, false, land, true, false, nil), ("busy-portrait", .home, true, port, false, false, nil), ("printer-off", .printer, false, land, true, false, nil), ("air-light", .air, false, land, true, false, nil), ("air-wide-dark", .air, true, land, true, false, nil), ("lights-wide-dark", .lights, true, land, true, false, nil), ("power-wide-dark", .power, true, land, true, false, nil), ("today-wide-dark", .today, true, land, true, false, nil), ("power-port", .power, false, port, false, false, nil), ("air-dark", .air, true, port, false, false, nil), ("power-light", .power, false, land, true, false, nil), ("power-dark", .power, true, port, false, false, nil), ("today-light", .today, false, land, true, false, nil), ("today-dark", .today, true, port, false, false, nil), ("devices-light", .devices, false, land, true, false, nil), ("monitor-light", .monitor, false, land, true, false, nil), ("monitor-dark", .monitor, true, land, false, false, nil), ("monitor-port", .monitor, false, port, false, false, nil), ("monitor-xbox", .monitor, false, land, true, false, nil), ("monitor-off", .monitor, true, port, false, false, nil),
        ]
        for (name, page, dark, size, wide, offline, run) in shots {
            let d = UserDefaults.standard
            d.set(page.rawValue, forKey: "page"); d.set(wide, forKey: "sidebarWide"); d.set(dark ? "dark" : "light", forKey: "theme")
            let home = HomeStore(); home.startDemo(offline: offline, busy: ["music", "busy", "camera"].contains { name.hasPrefix($0) } || name.hasPrefix("printer-") && name != "printer-off"); if let run, let m = home.modes.first(where: { $0.id == run }) { home.run(m) }
            if name == "home-answer" { home.ask("hi") }
            if name == "monitor-xbox" { home.setMonitor(input: "HDMI"); home.setMonitor(brightness: 100); home.setMonitor(muted: true) } else if name == "monitor-off" { home.setMonitor(on: false) }
            try await draw(RootView().environment(home), name, size, dark, scene, dir)
        }
        for (name, dark, size) in [("costs-light", false, land), ("costs-dark", true, land), ("costs-portrait", false, port)] {
            let home = HomeStore(); home.startDemo(); UserDefaults.standard.set("devices", forKey: "page"); UserDefaults.standard.set(true, forKey: "costs"); UserDefaults.standard.set(size == land, forKey: "sidebarWide"); UserDefaults.standard.set(dark ? "dark" : "light", forKey: "theme")
            try await draw(RootView().environment(home), name, size, dark, scene, dir)
        }
        UserDefaults.standard.removeObject(forKey: "costs")
        for (name, tab, dark, size) in [("system-server", "server", false, land), ("system-server-dark", "server", true, land), ("system-server-port", "server", false, port), ("system-network", "network", false, land), ("system-network-dark", "network", true, port), ("system-insights", "insights", false, land), ("system-insights-dark", "insights", true, port)] {
            let home = HomeStore(); home.startDemo(); let d = UserDefaults.standard; d.set("devices", forKey: "page"); d.set(tab, forKey: "tab"); d.set(size == land, forKey: "sidebarWide"); d.set(dark ? "dark" : "light", forKey: "theme")
            try await draw(RootView().environment(home), name, size, dark, scene, dir)
        }
        UserDefaults.standard.removeObject(forKey: "tab")
        try await draw(RootView().environment(HomeStore()), "setup", land, false, scene, dir)
        for (name, scene_, look, size) in [("talk-a-listen", "listen", "aurora", land), ("talk-a-lamp", "lamp", "aurora", land), ("talk-a-recipe", "recipe", "aurora", port), ("talk-a-chart", "chart", "aurora", land), ("talk-a-think", "thinking", "aurora", land),
                                           ("talk-b-listen", "listen", "night", land), ("talk-b-lamp", "lamp", "night", port), ("talk-b-recipe", "recipe", "night", land), ("talk-b-film", "film", "night", land), ("talk-b-think", "thinking", "night", port)] {
            UserDefaults.standard.set(look, forKey: "talkLook")
            let home = HomeStore(), talk = Talk(); home.startDemo(); if scene_ == "lamp" { talk.begin(home) } else { talk.startDemo(scene_) }
            try await draw(TalkView(talk: talk).environment(home).environment(talk), name, size, false, scene, dir, wait: 1800)
        }
        for (name, look, size, sc) in [("bed-a", "aurora", land, "bed"), ("bed-b", "night", land, "bed-only"), ("bed-port", "aurora", port, "bed"), ("eyes-a", "aurora", land, "eyes"), ("eyes-b", "night", land, "look"), ("eyes-port", "aurora", port, "eyes"), ("film-a", "aurora", land, "film")] {
            UserDefaults.standard.set(look, forKey: "talkLook")
            let home = HomeStore(), talk = Talk(); home.startDemo(); talk.startDemo(sc)
            try await draw(TalkView(talk: talk).environment(home).environment(talk), name, size, false, scene, dir, wait: 2600)
        }
        UserDefaults.standard.removeObject(forKey: "talkLook")
        let rest = HomeStore(); rest.startDemo()
        try await draw(RestView {}.environment(rest), "rest", land, true, scene, dir)
        rest.expecting = true
        try await draw(RestView {}.environment(rest), "rest-expecting", land, true, scene, dir)
        try await draw(WelcomeView {}.environment(rest), "welcome", land, false, scene, dir, wait: 2400)
        ["page", "sidebarWide", "theme"].forEach(UserDefaults.standard.removeObject)
    }

    /// The colour rows: pairs in use, the longest name chosen at the narrowest widths, and a colour with no name.
    @MainActor func testDrawColours() async throws {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("SHOTS is not set") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194), d = UserDefaults.standard
        let shots: [(String, Page, Bool, CGSize, Bool, String?)] = [
            ("home-ocean-light", .home, false, land, true, "ocean"), ("home-ocean-portrait", .home, false, port, false, "ocean"), ("lights-ocean-light", .lights, false, land, true, "ocean"), ("lights-ocean-dark", .lights, true, port, false, "ocean"),
            ("home-ember-dark", .home, true, land, true, "ember"), ("lights-daylight-narrow", .lights, false, port, false, "daylight"), ("lights-daylight-sidebar", .lights, true, port, true, "daylight"), ("home-other-dark", .home, true, land, true, nil),
        ]
        for (name, page, dark, size, wide, id) in shots {
            d.set(page.rawValue, forKey: "page"); d.set(wide, forKey: size == land ? "sidebarWide" : "sidebarWidePortrait"); d.set(dark ? "dark" : "light", forKey: "theme")
            let home = HomeStore(); home.startDemo()
            if let id { home.paint([.table, .bedside], try XCTUnwrap(home.colours.first { $0.id == id })) }
            else { home.pretend("light.table_lamp") { $0.attributes["color_temp_kelvin"] = .null; $0.attributes["rgb_color"] = .array([.number(0), .number(255), .number(0)]) } }
            try await draw(RootView().environment(home), name, size, dark, scene, dir, wait: 900)
        }
        ["page", "sidebarWide", "sidebarWidePortrait", "theme"].forEach(d.removeObject)
    }

    /// The charts with reports saved from the real history code, in every period.
    @MainActor func testDrawRealHistory() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["SHOTS"], let real = env["REALHISTORY"] else { throw XCTSkip("SHOTS and REALHISTORY are not set") }
        func read<T: Decodable>(_ n: String) throws -> T { let d = JSONDecoder(); d.keyDecodingStrategy = .convertFromSnakeCase; return try d.decode(T.self, from: Data(contentsOf: URL(fileURLWithPath: real).appendingPathComponent(n + ".json"))) }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene), home = HomeStore(); home.startDemo()
        let size = CGSize(width: 620, height: 640), p = Palette(.light)
        for n in ["dust-day", "dust-week", "dust-month", "temperature-day", "temperature-week", "humidity-month"] { let r: AirReport = try read("air-" + n); try await draw(AirChart(r: r).card(p.card, padding: 22).environment(home), "real-air-" + n, size, false, scene, dir) }
        _ = try JSONDecoder().decode(CostReport.self, from: Data(contentsOf: URL(fileURLWithPath: real).appendingPathComponent("costs.json")))
        for n in ["day", "week", "month"] { let r: EnergyReport = try read("energy-" + n); try await draw(EnergyChart(r: r, range: .constant(n)).environment(home), "real-energy-" + n, size, false, scene, dir) }
        for n in ["0", "1"] { let r: DayReport = try read("day-" + n); try await draw(VStack { DayLanes(day: r, tall: true); HStack { UsualCard(day: r, today: n == "0"); LatestCard(day: r, most: 4) }.frame(height: 232) }.environment(home), "real-day-" + n, CGSize(width: 930, height: 640), false, scene, dir) }
    }

    @MainActor func draw(_ v: some View, _ name: String, _ size: CGSize, _ dark: Bool, _ scene: UIWindowScene, _ dir: String, wait: Int = 500) async throws {
        let w = UIWindow(windowScene: scene)
        w.frame = CGRect(origin: .zero, size: size); w.overrideUserInterfaceStyle = dark ? .dark : .light
        let c = UIHostingController(rootView: v); c.safeAreaRegions = []
        w.rootViewController = c; w.isHidden = false; c.view.frame = w.bounds; c.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(wait))
        let f = UIGraphicsImageRendererFormat(); f.scale = ProcessInfo.processInfo.environment["SHOTS_SCALE"].flatMap { Double($0) } ?? 1
        let img = UIGraphicsImageRenderer(size: size, format: f).image { _ in c.view.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true) }
        try XCTUnwrap(img.pngData()).write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
        w.isHidden = true
    }

    @MainActor func testDrawRoutines() async throws {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("SHOTS is not set") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene), land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194)
        UserDefaults.standard.set("routines", forKey: "page")
        for (name, dark, size, change) in [("routines-light", false, land, 0), ("routines-dark", true, land, 0), ("routines-port", false, port, 0), ("routines-paused", false, land, 1), ("routines-missing", false, land, 2)] {
            UserDefaults.standard.set(size == land, forKey: "sidebarWide"); UserDefaults.standard.set(dark ? "dark" : "light", forKey: "theme")
            let home = HomeStore(); home.startDemo()
            if change == 1 { home.pauseRoutines(true); home.routines?.timers = [] }
            if change == 2 { home.routines = nil; home.routinesMissing = true }
            try await draw(RootView().environment(home), name, size, dark, scene, dir, wait: 900)
        }
    }

    /// A smaller home and an empty one: nothing on any screen for what is not there.
    @MainActor func testDrawOtherHomes() async throws {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("SHOTS is not set") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene), land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194)
        for (what, fill) in [("other", TestHomes.other), ("empty", TestHomes.empty)] as [(String, @MainActor (HomeStore) -> Void)] {
            for (page, size) in [(Page.home, land), (.home, port), (.today, land), (.lights, land), (.power, land), (.devices, land), (.routines, land), (.printer, land)] {
                UserDefaults.standard.set(page.rawValue, forKey: "page"); UserDefaults.standard.set(size == land, forKey: "sidebarWide"); UserDefaults.standard.set("light", forKey: "theme")
                let home = HomeStore(); home.startDemo(); fill(home)
                try await draw(RootView().environment(home), "\(what)-\(page.rawValue)\(size == port ? "-tall" : "")", size, false, scene, dir)
            }
        }
        ["page", "sidebarWide", "theme"].forEach(UserDefaults.standard.removeObject)
    }

    /// The printer page while printing, at rest and switched off, and the recent prints.
    @MainActor func testDrawPrinter() async throws {
        let dir = ProcessInfo.processInfo.environment["SHOTS"] ?? NSTemporaryDirectory()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194)
        UserDefaults.standard.set("printer", forKey: "page")
        for (name, state, dark, size) in [("print-light", "running", false, land), ("print-dark", "pause", true, land), ("print-tall", "running", false, port), ("print-start", "prepare", false, land),
                                          ("print-ready", "idle", false, land), ("print-done", "finish", true, land), ("print-ready-tall", "idle", false, port), ("print-off", "offline", false, land)] {
            UserDefaults.standard.set(size == land, forKey: "sidebarWide"); UserDefaults.standard.set(dark ? "dark" : "light", forKey: "theme")
            let home = HomeStore(); home.startDemo(busy: true)
            home.pretend("sensor.printer_status") { $0.attributes["gcode_state"] = .string(state); if state == "prepare" { $0.attributes["current_layer"] = .number(0); $0.attributes["progress"] = .number(0); $0.attributes["remaining_minutes"] = .number(0); $0.attributes["nozzle_temp"] = .number(140) } }
            XCTAssertEqual(home.shownPrint?.id, "planter")
            try await draw(RootView().environment(home), name, size, dark, scene, dir, wait: 1200)
        }
        let home = HomeStore(); home.startDemo(busy: true)
        for dark in [false, true] { try await draw(RecentPrints().environment(home), dark ? "prints-dark" : "prints-light", CGSize(width: 704, height: 760), dark, scene, dir) }
    }
    /// The words lie over the model, but a finger between them still reaches it.
    @MainActor func testTheModelCanBeHeld() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        UserDefaults.standard.set("printer", forKey: "page"); UserDefaults.standard.set(true, forKey: "sidebarWide"); UserDefaults.standard.set("light", forKey: "theme")
        let head = Data(##"{"layers":[[5,5]],"colours":["#0085D5"],"size":[10,10,5]}"##.utf8)
        func le(_ v: Int16) -> [UInt8] { let u = UInt16(bitPattern: v); return [UInt8(u & 255), UInt8(u >> 8)] }
        var d = Data("HBS1".utf8); d += le(Int16(head.count)) + [0, 0]; d += head; d += le(0) + [0, 0] + le(5) + le(42)
        for v: Int16 in [-500, -500, 500, -500, 500, 500, -500, 500, -500, -500] { d += le(v) }
        let home = HomeStore(); home.startDemo(busy: true); home.printShape = ("planter", try XCTUnwrap(PrintShape(d)))
        let w = UIWindow(windowScene: scene); w.frame = CGRect(x: 0, y: 0, width: 1194, height: 834)
        let c = UIHostingController(rootView: RootView().environment(home)); c.safeAreaRegions = []
        w.rootViewController = c; w.isHidden = false; c.view.frame = w.bounds; c.view.layoutIfNeeded(); defer { w.isHidden = true }
        try await Task.sleep(for: .milliseconds(900))
        func at(_ x: CGFloat, _ y: CGFloat) -> UIView? { c.view.hitTest(CGPoint(x: x, y: y), with: nil) }
        for p in [(510, 340), (330, 300), (720, 420), (510, 500)] { XCTAssertTrue(at(CGFloat(p.0), CGFloat(p.1)) is SCNView, "\(p) \(String(describing: at(CGFloat(p.0), CGFloat(p.1))))") }
        XCTAssertFalse(at(700, 132) is SCNView, "the Recent prints button"); XCTAssertFalse(at(990, 200) is SCNView)
        let v = try XCTUnwrap(at(510, 340) as? SCNView); XCTAssertEqual(v.gestureRecognizers?.count, 4)
    }

    /// Cinema: the front, everything, a film, a series, the remote. CINEMA can name a file with real titles, to see real pictures.
    @MainActor func testDrawCinema() async throws {
        let dir = ProcessInfo.processInfo.environment["SHOTS"] ?? NSTemporaryDirectory(), scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        struct Real: Decodable { let shelf: CinemaStore.Shelf; let films: [Film]; let screens: [CinemaScreen] }
        let real = try ProcessInfo.processInfo.environment["CINEMA"].map { try JSONDecoder().decode(Real.self, from: Data(contentsOf: URL(fileURLWithPath: $0))) }
        let land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194)
        for (name, dark, size, what) in [("cine-light", false, land, "bar"), ("cine-dark", true, land, "bar"), ("cine-quiet", false, land, ""), ("cine-tall", false, port, "bar"), ("cine-all", true, land, "all"), ("cine-remote", false, land, "remote"), ("cine-loading", false, land, "remote"), ("cine-loading-bar", true, land, "bar"),
                                         ("cine-remote-tall", true, port, "remote"), ("cine-film", false, land, "movie"), ("cine-series", false, land, "series"), ("cine-series-tall", true, port, "series"), ("cine-old", false, land, "old")] {
            let home = HomeStore(); home.startDemo(busy: ["bar", "remote", "series"].contains(what))
            if let real { home.cinema.sample(real.shelf, real.films, real.screens.map { var s = $0; if !["bar", "remote", "series"].contains(what) { s.playing = nil }; return s }) }
            if name.contains("loading") { home.cinema.screens = home.cinema.screens?.map { var s = $0; s.playing?.loading = true; return s } }
            if what == "old" { home.cinema.shelf = nil; home.cinema.problem = "Cinema needs its update before HomeBot can use it" }
            if ["movie", "series"].contains(what) { home.cinema.open = home.cinema.rows["all|"]?.first { $0.type == what } }
            UserDefaults.standard.set(size == land, forKey: "sidebarWide"); UserDefaults.standard.set(dark ? "dark" : "light", forKey: "theme")
            let v = ZStack { Backdrop(); HStack(spacing: 0) { Sidebar(page: .constant(.cinema), resting: .constant(false), portrait: size == port); CinemaPage(wide: size == land, all: what == "all", remote: what == "remote").padding(.vertical, 18).padding(.trailing, 20) }; if let f = home.cinema.open { FilmPopup(film: f) } }.foregroundStyle(Palette(dark ? .dark : .light).ink)
            try await draw(v.environment(home).environment(Talk()).ignoresSafeArea(), name, size, dark, scene, dir, wait: real == nil ? 600 : 2200)
        }
    }

    /// The music page and an open crate. SHELVES can name a real reply, to see real covers.
    @MainActor func testDrawMusic() async throws {
        let dir = ProcessInfo.processInfo.environment["SHOTS"] ?? NSTemporaryDirectory(), scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194)
        let real = try ProcessInfo.processInfo.environment["SHELVES"].map { try JSONDecoder().decode(Shelves.self, from: Data(contentsOf: URL(fileURLWithPath: $0))) }
        UserDefaults.standard.set("music", forKey: "page")
        for (name, dark, size, open, state) in [("music-light", false, land, nil, 0), ("music-dark", true, land, nil, 0), ("music-tall", false, port, nil, 0), ("music-crate", false, land, "film", 0), ("music-crate-tall", true, port, "repeat", 0),
                                                ("music-tapes", true, land, "tapes", 0), ("music-idle", false, land, nil, 1), ("music-old", false, land, nil, 2)] as [(String, Bool, CGSize, String?, Int)] {
            UserDefaults.standard.set(size == land, forKey: "sidebarWide"); UserDefaults.standard.set(dark ? "dark" : "light", forKey: "theme")
            let home = HomeStore(); home.startDemo(busy: state != 1)
            if let real { home.shelves = real; home.comingUp = real.crates[0].songs }
            if let s = real?.crates[0].songs[3] { home.pretend("media_player.spotify") { $0.attributes["media_title"] = .string(s.title); $0.attributes["media_artist"] = .string(s.artist); $0.attributes["entity_picture"] = s.art.map { .string($0.absoluteString) } } }
            if state == 2 { home.shelves = nil; home.shelvesProblem = "HomeBot needs its update before it can show your records." }
            let v = ZStack { Backdrop(); HStack(spacing: 0) { Sidebar(page: .constant(.music), resting: .constant(false), portrait: size == port); MusicPage(wide: size == land, open: open).padding(.vertical, 18).padding(.trailing, 20) } }.foregroundStyle(Palette(dark ? .dark : .light).ink)
            try await draw(v.environment(home).environment(Talk()).ignoresSafeArea(), name, size, dark, scene, dir, wait: real == nil ? 700 : 2600)
        }
    }

    func testColourNames() {
        XCTAssertEqual([0x000000, 0xFFFFFF, 0xEEAECD, 0x0085D5, 0xFF1702, 0x2FBBA8, 0x2A2D3A, 0x7A4A20, 0x888888].map { colourName($0) }, ["Black", "White", "Pink", "Blue", "Red", "Teal", "Black", "Brown", "Grey"])
    }
}
