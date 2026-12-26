import UIKit
import XCTest
@testable import HomeBot

final class HomeTests: XCTestCase {
    private let bedside = Entity("light.bedside", "on", ["model": .string("L530"), "brightness": .number(34), "color_temp": .number(2500)])
    private let table = Entity("light.table_lamp", "on", ["model": .string("WiZ RGBW Tunable"), "brightness": .number(87), "color_temp_kelvin": .number(2500),
                                                          "min_color_temp_kelvin": .number(2200), "max_color_temp_kelvin": .number(6500)])

    func testBrightnessScales() {
        XCTAssertEqual(Lamp.percent(of: bedside), 34)
        XCTAssertEqual(Lamp.percent(of: table), 34)
        for p in 1...100 {
            XCTAssertEqual(Lamp.brightnessValue(percent: p, byteScale: false), p)
            XCTAssertEqual(Int((Double(Lamp.brightnessValue(percent: p, byteScale: true)) / 255 * 100).rounded()), p)
        }
    }

    private let all = ColourChoice.builtIn
    private func choice(_ id: String) -> ColourChoice { all.first { $0.id == id }! }
    private func rgb(_ v: [Int]) -> JSONValue { .array(v.map { .number(Double($0)) }) }
    /// A lamp as HomeBot reports it: whichever of white and colour it is not using is null.
    private func showing(_ lamp: Lamp, _ look: ColourChoice.Look) -> Entity {
        var e = lamp == .table ? table : bedside
        let key = lamp == .table ? "color_temp_kelvin" : "color_temp"
        e.attributes[key] = look.kelvin.map { .number(Double(max($0, Lamp.kelvinRange(e).lowerBound))) } ?? .null
        // The bedside lamp keeps a hue and a saturation in whole numbers.
        e.attributes["rgb_color"] = look.rgb.map { c in
            guard lamp == .bedside else { return rgb(c) }
            var h: CGFloat = 0, s: CGFloat = 0, v: CGFloat = 0, r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            UIColor(red: CGFloat(c[0]) / 255, green: CGFloat(c[1]) / 255, blue: CGFloat(c[2]) / 255, alpha: 1).getHue(&h, saturation: &s, brightness: &v, alpha: &a)
            UIColor(hue: (h * 360).rounded() / 360, saturation: (s * 100).rounded() / 100, brightness: 1, alpha: 1).getRed(&r, green: &g, blue: &b, alpha: &a)
            return rgb([r, g, b].map { Int(($0 * 255).rounded()) })
        } ?? .null
        return e
    }

    /// HomeBot's own reply, as core/colours.py `describe()` writes it: the app's copy must say the same.
    func testBuiltInColoursAreTheServers() throws {
        let json = ##"{"colours":[{"id":"candle","name":"Candle","kind":"white","lamps":[{"entity_id":"light.table_lamp","kelvin":2200,"swatch":"#FF9434"},{"entity_id":"light.bedside","kelvin":2200,"swatch":"#FF9434"}]},{"id":"warm","name":"Warm","kind":"white","lamps":[{"entity_id":"light.table_lamp","kelvin":2700,"swatch":"#FFB760"},{"entity_id":"light.bedside","kelvin":2700,"swatch":"#FFB760"}]},{"id":"white","name":"White","kind":"white","lamps":[{"entity_id":"light.table_lamp","kelvin":4000,"swatch":"#FFDCAE"},{"entity_id":"light.bedside","kelvin":4000,"swatch":"#FFDCAE"}]},{"id":"daylight","name":"Daylight","kind":"white","lamps":[{"entity_id":"light.table_lamp","kelvin":6500,"swatch":"#D3E2FF"},{"entity_id":"light.bedside","kelvin":6500,"swatch":"#D3E2FF"}]},{"id":"ember","name":"Ember","kind":"colour","lamps":[{"entity_id":"light.table_lamp","rgb":[255,25,0],"swatch":"#FF2A12"},{"entity_id":"light.bedside","rgb":[255,106,16],"swatch":"#FF6A10"}]},{"id":"sunset","name":"Sunset","kind":"colour","lamps":[{"entity_id":"light.table_lamp","rgb":[255,106,0],"swatch":"#FF7A1A"},{"entity_id":"light.bedside","rgb":[255,46,122],"swatch":"#FF2E7A"}]},{"id":"rose","name":"Rose","kind":"colour","lamps":[{"entity_id":"light.table_lamp","rgb":[255,0,92],"swatch":"#FF2E7A"},{"entity_id":"light.bedside","rgb":[255,122,176],"swatch":"#FF7AB0"}]},{"id":"violet","name":"Violet","kind":"colour","lamps":[{"entity_id":"light.table_lamp","rgb":[122,0,255],"swatch":"#9A3CFF"},{"entity_id":"light.bedside","rgb":[74,92,255],"swatch":"#4A5CFF"}]},{"id":"ocean","name":"Ocean","kind":"colour","lamps":[{"entity_id":"light.table_lamp","rgb":[0,87,255],"swatch":"#1E6BFF"},{"entity_id":"light.bedside","rgb":[24,225,255],"swatch":"#17D4F0"}]},{"id":"forest","name":"Forest","kind":"colour","lamps":[{"entity_id":"light.table_lamp","rgb":[0,255,100],"swatch":"#1FD968"},{"entity_id":"light.bedside","rgb":[25,255,223],"swatch":"#14C9B0"}]}]}"##
        let server = try JSONDecoder().decode(ColoursReply.self, from: Data(json.utf8)).colours
        XCTAssertEqual(server, all)
        XCTAssertEqual(all.map(\.name), ["Candle", "Warm", "White", "Daylight", "Ember", "Sunset", "Rose", "Violet", "Ocean", "Forest"])
    }

    func testEveryChoiceIsRecognisedFromWhatEachLampReports() {
        for c in all {
            for lamp in [Lamp.table, .bedside] {
                XCTAssertEqual(lamp.state(from: showing(lamp, c.look(lamp)!))?.colour, .choice(c.id), "\(c.name) on \(lamp.name)")
            }
        }
    }

    func testOtherColours() {
        var e = table
        e.attributes["color_temp_kelvin"] = .null
        func colour(_ v: [Int]) -> LampColour? { e.attributes["rgb_color"] = rgb(v); return Lamp.table.state(from: e)?.colour }
        XCTAssertEqual(colour([0, 255, 0]), .other([0, 255, 0]))
        XCTAssertEqual(colour([0, 44, 128]), .choice("ocean"), "a dimmer reading of the same colour")
        XCTAssertEqual(colour([0, 111, 255]), .choice("ocean"), "24 off")
        XCTAssertEqual(colour([0, 112, 255]), .other([0, 112, 255]), "25 off")
        XCTAssertEqual(colour([0, 0, 0]), .other(nil))
        // An older HomeBot: a Tapo lamp in colour says only that it has no white.
        var old = bedside; old.attributes["color_temp"] = .number(0)
        XCTAssertEqual(Lamp.bedside.state(from: old)?.colour, .other(nil))
    }

    func testAReportThatMatchesTheWish() {
        XCTAssertTrue(LampColour.other([0, 128, 0]).looks(like: .other([0, 255, 10])), "the same colour, dimmer")
        XCTAssertFalse(LampColour.other([255, 0, 0]).looks(like: .other([0, 255, 0])))
        XCTAssertTrue(LampColour.choice("ocean").looks(like: .other(nil)), "switched on with no colour known yet")
        XCTAssertFalse(LampColour.other(nil).looks(like: .choice("ocean")))
    }

    func testStaleColourIsIgnored() {
        var both = table
        both.attributes["rgb_color"] = rgb([122, 0, 255])
        XCTAssertEqual(Lamp.table.state(from: both, coloured: false)?.colour, .choice("warm"))
        XCTAssertEqual(Lamp.table.state(from: both, coloured: true)?.colour, .choice("violet"))
    }

    @MainActor func testCommandOnlyCarriesWhatChanged() {
        func body(_ id: String, _ lamp: Lamp, was: LampColour?, percent: Int = 50) -> [String: JSONValue] {
            HomeStore.body(LampState(on: true, percent: percent, colour: .choice(id)), lamp, entity: lamp == .table ? table : bedside, was: was)
        }
        XCTAssertEqual(body("candle", .bedside, was: .choice("candle")), ["state": .string("on"), "brightness": .number(50)])
        XCTAssertEqual(body("candle", .bedside, was: .choice("warm"))["color_temp_kelvin"], .number(2500))
        XCTAssertEqual(body("ocean", .bedside, was: .choice("ocean")), ["state": .string("on"), "brightness": .number(50)])
        let ocean = body("ocean", .table, was: .choice("warm"), percent: 100)
        XCTAssertEqual(ocean["brightness"], .number(255)); XCTAssertEqual(ocean["rgb_color"], rgb([0, 87, 255])); XCTAssertNil(ocean["color_temp_kelvin"])
        XCTAssertEqual(body("ocean", .bedside, was: .other(nil))["rgb_color"], rgb([24, 225, 255]))
        let other = HomeStore.body(LampState(on: true, percent: 50, colour: .other([0, 255, 0])), .table, entity: table, was: .other([3, 255, 0]))
        XCTAssertEqual(Set(other.keys), ["state", "brightness"], "dimming never resends a colour set elsewhere")
    }

    @MainActor func testPairsAndSingleLamps() {
        let h = HomeStore(); h.startDemo()
        h.paint([.table, .bedside], choice("ocean"))
        XCTAssertEqual(h.state(.table)?.colour, .choice("ocean")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("ocean"))
        XCTAssertEqual(h.entities["light.table_lamp"]?.attributes["rgb_color"], rgb([0, 87, 255]))
        XCTAssertEqual(h.entities["light.bedside"]?.attributes["rgb_color"], rgb([24, 225, 255]))
        XCTAssertEqual(h.state(.table)?.percent, 87); XCTAssertEqual(h.state(.bedside)?.percent, 34, "picking a colour keeps the brightness")
        h.dim(.table, to: 50); XCTAssertEqual(h.state(.table)?.colour, .choice("ocean"))
        h.paint([.bedside], choice("forest"))
        XCTAssertEqual(h.state(.bedside)?.colour, .choice("forest")); XCTAssertEqual(h.state(.table)?.colour, .choice("ocean"), "one lamp only")
        h.run(mode("relax")); XCTAssertEqual(h.state(.table)?.colour, .choice("candle")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("candle"))
    }

    @MainActor func testScenesUndoAndOffline() {
        let h = HomeStore(); h.startDemo()
        XCTAssertEqual(h.state(.table)?.percent, 87)
        h.run(mode("movie"))
        XCTAssertEqual(h.state(.bedside)?.percent, 10); XCTAssertEqual(h.state(.table)?.on, false); XCTAssertEqual(h.state(.corner)?.on, false); XCTAssertEqual(h.mode, "movie")
        h.undo()
        XCTAssertEqual(h.state(.table)?.percent, 87); XCTAssertNil(h.mode); XCTAssertEqual(h.state(.corner)?.on, true)
        h.dim(.bedside, to: 0); XCTAssertEqual(h.state(.bedside)?.on, false)
        h.paint([.table], choice("violet")); XCTAssertEqual(h.state(.table)?.colour, .choice("violet"))
        h.paint([.table], choice("white")); XCTAssertEqual(h.state(.table)?.colour, .choice("white"))
        h.startDemo(offline: true); h.toggle(.corner)
        XCTAssertEqual(h.state(.corner)?.on, true, "nothing changes while offline")
    }

    private func mode(_ id: String) -> RoomMode { RoomMode.builtIn.first { $0.id == id }! }

    func testModesDecode() throws {
        let json = #"{"active":null,"modes":[{"id":"study","name":"Study","icon":"x","symbol":"book","detail":"Table full","lamps":[{"entity_id":"light.table_lamp","on":true,"percent":100,"kelvin":2700},{"entity_id":"light.bedside","on":true,"percent":40,"kelvin":2700},{"entity_id":"switch.corner_lamp","on":true}],"purifier":"silent"},{"id":"goodnight","name":"Goodnight","icon":"x","symbol":"moon","detail":"All lamps off","lamps":[{"entity_id":"light.bedside","on":false}],"purifier":null}]}"#
        let m = try JSONDecoder().decode(ModesReply.self, from: Data(json.utf8)).modes
        XCTAssertEqual(m.map(\.id), ["study", "goodnight"]); XCTAssertEqual(m[0].lamps, mode("study").lamps); XCTAssertEqual(m[0].purifier, "silent"); XCTAssertNil(m[1].purifier)
        XCTAssertEqual(RoomMode.builtIn.map(\.name), ["Bright", "Study", "Relax", "Movie", "Goodnight"])
        let r = try JSONDecoder().decode(ModeReply.self, from: Data(#"{"status":"partial","mode":"study","name":"Study","failed":["Bedside"],"active":null}"#.utf8))
        XCTAssertEqual(r.failed, ["Bedside"])
    }

    /// The lamps' own limits: the bedside lamp cannot go below 2500K.
    @MainActor func testEveryModeShowsAsChosen() {
        let h = HomeStore(); h.startDemo()
        for m in h.modes {
            h.run(m); XCTAssertEqual(h.mode, m.id)
            h.pretend("sensor.deco_connected_clients") { $0.state = "3" }
            for want in m.lamps { XCTAssertEqual(h.state(h.lamp(want.entity)!)?.on, want.on, m.id) }
        }
        h.run(mode("relax")); XCTAssertEqual(h.state(.bedside)?.colour, .choice("candle")); XCTAssertEqual(h.state(.table)?.percent, 40)
    }

    @MainActor func testColourAndTheCornerLamp() {
        let h = HomeStore(); h.startDemo()
        for c in all {
            let quiet = !["white", "daylight"].contains(c.id)
            for lamps in [[Lamp.table], [.bedside], [.table, .bedside]] {
                h.startDemo(); h.paint(lamps, c)
                XCTAssertEqual(h.state(.corner)?.on, !quiet, "\(c.name) \(lamps.count)")
            }
        }
        h.startDemo(); h.paint([.table, .bedside], choice("ocean"))
        h.toggle(.corner); h.dim(.table, to: 50); h.dim(.bedside, to: 60)
        XCTAssertEqual(h.state(.corner)?.on, true, "switched on by hand, it stays on")
    }

    @MainActor func testSingleLampCommandsLeaveTheCornerRuleOn() {
        XCTAssertNil(HomeStore.body(LampState(on: true, percent: 50, colour: .choice("warm")), .table, entity: table, was: .choice("white"))["keep_corner"])
    }

    // MARK: Homes

    private func decode(_ json: String) throws -> HomeLayout { try JSONDecoder().decode(HomeLayout.self, from: Data(json.utf8)) }

    /// HomeBot's own words for the home this app was first made for, and for one with nothing in it.
    func testHomeLayouts() throws {
        let full = try decode(#"{"room":"Bedroom","lamps":[{"role":"bedside_light","entity_id":"light.bedside","name":"Bedside","dims":true},{"role":"main_light","entity_id":"light.table_lamp","name":"Table","dims":true},{"role":"accent_light","entity_id":"switch.corner_lamp","name":"Corner","dims":false}],"purifier":"fan.air_purifier","plugs":[{"entity_id":"switch.desk","name":"Desk","protected":true}],"sensors":{"door":"binary_sensor.room_door"},"cameras":[{"kind":"room","entity_id":"camera.bedroom_camera","stream":"bedroom_camera_hd","name":"Bedroom Cam"}],"parts":["printer","wifi","monitor","music","downloads","cinema"]}"#)
        XCTAssertEqual(full.lamps, [.bedside, .table, .corner]); XCTAssertEqual(full.pages, Page.allCases); XCTAssertEqual(full.roomCamera, HomeLayout.sample.roomCamera)
        XCTAssertEqual(HomeLayout.sample.pages, Page.allCases); XCTAssertEqual(HomeLayout.sample.plugNames, "Desk and Workstation"); XCTAssertEqual(full.example, "Dim the bedside lamp")
        let none = try decode(#"{"room":"Room","lamps":[],"purifier":null,"plugs":[],"sensors":{},"cameras":[],"parts":[]}"#)
        XCTAssertEqual(none, .nothing); XCTAssertEqual(none.pages, [.home, .today, .kitchen, .routines, .devices]); XCTAssertEqual(none.timerExamples, [])
        for bad in ["{}", "[]", #"{"detail":"Not Found"}"#, #"{"room":"Room","lamps":null,"plugs":[],"sensors":{},"cameras":[],"parts":[]}"#] { XCTAssertThrowsError(try decode(bad), "never taken for an empty home") }
    }

    func testLampWords() {
        XCTAssertEqual((0...3).map { HomeStore.lampWords(on: $0, of: 3) }, ["All lamps off", "One lamp on", "Two lamps on", "All three lamps on"])
        XCTAssertEqual((0...2).map { HomeStore.lampWords(on: $0, of: 2) }, ["All lamps off", "One lamp on", "Both lamps on"])
        XCTAssertEqual((0...1).map { HomeStore.lampWords(on: $0, of: 1) }, ["Lamp off", "Lamp on"]); XCTAssertNil(HomeStore.lampWords(on: 0, of: 0))
    }

    @MainActor func testAnotherHome() {
        let h = HomeStore(); XCTAssertNil(h.known, "not known is not the same as empty")
        h.startDemo(); h.toggle(.table); TestHomes.other(h)
        let spot = TestHomes.spot, shelf = TestHomes.shelf
        XCTAssertEqual(h.lampsOn, 2); XCTAssertEqual(h.summary, "Both lamps on"); XCTAssertEqual(h.paintable, [spot]); XCTAssertEqual(h.inside, 23); XCTAssertNil(h.purifier); XCTAssertEqual(h.totalWatts, 12)
        XCTAssertEqual(h.layout.pages, [.home, .today, .kitchen, .lights, .routines, .power, .devices])
        h.paint([spot], h.colours[0]); XCTAssertEqual(h.state(shelf)?.on, false, "the accent lamp's rule follows the role"); XCTAssertEqual(h.state(spot)?.on, true)
        h.setAir("silent"); h.setAir(on: false); XCTAssertNil(h.airMode)
        h.undo(); h.allOffOrOn(); XCTAssertEqual(h.summary, "All lamps off")
        h.expecting = true; h.noticeDoor(Entity("binary_sensor.front_entrance", "on")); XCTAssertNotNil(h.arrived)
        TestHomes.empty(h); XCTAssertEqual(h.summary, "Connected"); XCTAssertEqual(h.lampsOn, 0); h.allOffOrOn(); XCTAssertNil(h.mode); XCTAssertNil(h.inside)
        h.startDemo(); XCTAssertEqual(h.lamps.count, 3); XCTAssertEqual(h.state(.table)?.percent, 87); XCTAssertEqual(h.modes, RoomMode.builtIn)
    }

    /// Screens ask the layout which devices there are. Only the sample home may name them, and the few parts with one name everywhere.
    func testNoScreenNamesADevice() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("HomeBot")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil)).compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 20)
        let device = try NSRegularExpression(pattern: #""(light|switch|fan|camera|binary_sensor|sensor|climate)\.[a-z0-9_]+"#)
        let parts: Set = ["\"switch.2" /* an icon */, "\"switch.monitor", "\"sensor.printer_status", "\"switch.printer_chamber_light", "\"sensor.deco_connected_clients"]
        for f in files where !["Demo.swift", "HomeLayout.swift"].contains(f.lastPathComponent) {
            for (n, line) in try String(contentsOf: f, encoding: .utf8).components(separatedBy: "\n").enumerated() {
                if f.lastPathComponent == "Lamps.swift", line.contains("static let") { continue }
                if f.lastPathComponent == "History.swift", line.contains("return EnergyReport(") { continue } // the sample home's
                if f.lastPathComponent == "System.swift", line.contains("entity_id: \"binary_sensor.room_door\"") { continue } // the sample home's
                if f.lastPathComponent == "Talk.swift", line.contains(#"TalkCard(id: "devices""#) { continue }
                for m in device.matches(in: line, range: NSRange(line.startIndex..., in: line)) {
                    let id = String(line[Range(m.range, in: line)!]); XCTAssertTrue(parts.contains(id), "\(f.lastPathComponent):\(n + 1) names \(id)")
                }
            }
        }
    }

    func testSongTitles() {
        XCTAssertEqual(Song.short("Vaari - From “A Film”"), "Vaari"); XCTAssertEqual(Song.short("Vaari (From \"A Film\")"), "Vaari")
        XCTAssertEqual(Song.short("Song (feat. Someone)"), "Song"); XCTAssertEqual(Song.short("Far From Home"), "Far From Home"); XCTAssertEqual(Song.short("Ten - Live"), "Ten - Live")
    }
    func testListening() throws {
        var m = [Double](repeating: 0, count: 24); XCTAssertNil(Listening(.init(minutes: m, since: nil)), "nothing heard yet"); XCTAssertNil(Listening(.init(minutes: [], since: nil)))
        m[10] = 90; m[9] = 80; m[11] = 20
        let l = try XCTUnwrap(Listening(.init(minutes: m, since: nil))); XCTAssertEqual(l.title, "Morning person"); XCTAssertEqual(l.detail, "10 am is your loudest hour, 3 hours"); XCTAssertEqual(l.loud, [9, 10])
        m = m.map { _ in 0 }; m[0] = 60; XCTAssertEqual(Listening(.init(minutes: m, since: nil))?.detail, "12 am is your loudest hour, 1 hour"); XCTAssertEqual(Listening(.init(minutes: m, since: nil))?.title, "Night owl")
    }
    @MainActor func testCoverColoursStayReadable() {
        for rgb in [(1.0, 1.0, 0.2), (0.2, 1, 1), (1, 0.4, 0.7), (1, 1, 1), (0, 0, 0)] {
            let i = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 40)).image { c in UIColor(red: rgb.0, green: rgb.1, blue: rgb.2, alpha: 1).setFill(); c.fill(CGRect(x: 0, y: 0, width: 40, height: 40)) }
            for dark in [false, true] { for s in CoverColours.from(i, dark: dark).stops { XCTAssertGreaterThan(CoverColours.whiteContrast(UIColor(s)), 3, "white words on \(rgb)") } }
        }
    }
    func testFilmTimes() throws {
        func part(_ s: Int, _ e: Int, _ seen: Bool, _ out: Bool = true) -> FilmCard.Part { .init(season: s, episode: e, out: out, watched: seen) }
        var c = FilmCard(saved: false, onServer: true, resume: false, episodes: [part(0, 1, false), part(1, 1, true), part(1, 2, true), part(2, 1, false), part(2, 2, false, false)])
        XCTAssertEqual(c.next, part(2, 1, false)); XCTAssertEqual(c.after(1, 2), part(2, 1, false)); XCTAssertNil(c.after(2, 2))
        c.season = 1; c.episode = 2; XCTAssertEqual(c.next, part(1, 2, true), "the half seen one comes first")
        c.season = nil; c.episodes = [part(1, 1, true), part(1, 2, true, true)]; XCTAssertEqual(c.next, part(1, 1, true), "all seen: from the front")
        c.episodes = []; XCTAssertNil(c.next)

        let now = Date(), p = CinemaScreen.Playing(title: "A", seconds: 100, duration: 200, paused: false, age: 5, segments: [.init(type: "intro", start: 90, end: 120), .init(type: "postcredits", start: 180, end: 200), .init(type: "credits", start: 150, end: nil)])
        XCTAssertEqual(p.position(now.addingTimeInterval(10), seen: now), 115); XCTAssertEqual(p.position(now.addingTimeInterval(500), seen: now), 200, "never past the end")
        var still = p; still.paused = true; XCTAssertEqual(still.position(now.addingTimeInterval(10), seen: now), 100)
        var slow = p; slow.loading = true; XCTAssertEqual(slow.position(now.addingTimeInterval(10), seen: now), 100, "loading: the clock waits"); XCTAssertEqual(slow.doing, "Loading"); slow.paused = true; XCTAssertEqual(slow.doing, "Paused"); XCTAssertEqual(p.doing, "Playing")
        XCTAssertEqual(p.skippable(at: 100)?.name, "Skip intro"); XCTAssertEqual(p.skippable(at: 100)?.to, 120); XCTAssertNil(p.skippable(at: 119), "too late to matter"); XCTAssertNil(p.skippable(at: 185), "a scene after the credits is worth watching"); XCTAssertNil(p.skippable(at: 160))
        let noon = try XCTUnwrap(FilmDates.date("2026-12-25T06:30:00.000Z"))
        XCTAssertEqual(FilmDates.day("2026-12-26T06:30:00Z", noon), "Tomorrow"); XCTAssertEqual(FilmDates.day("2026-12-28T06:30:00.000Z", noon), "Monday"); XCTAssertNil(FilmDates.day("soon", noon))
    }

    func testElectricityWithAndWithoutAPrice() throws {
        let d = JSONDecoder(); d.keyDecodingStrategy = .convertFromSnakeCase
        func read(_ price: String) throws -> EnergyReport { try d.decode(EnergyReport.self, from: Data(#"{"range": "week", "buckets": [], "units": 1.5, "previous_units": null, "plugs": {}, \#(price)}"#.utf8)) }
        let none = try read(#""cost": null, "rate": null, "currency": null"#); XCTAssertNil(none.cost); XCTAssertNil(none.rate); XCTAssertNil(none.currency)
        let some = try read(#""cost": 11.25, "rate": 7.5, "currency": "INR""#); XCTAssertEqual(some.cost, 11.25)
        XCTAssertTrue(money(11.25, "INR", 2).contains("₹")); XCTAssertTrue(money(3.6, "EUR", 0).contains("€"))
    }

    func testPowerUsesClockHours() {
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "Asia/Kolkata")!
        let now = ISO8601DateFormatter().date(from: "2026-12-24T19:50:00Z")! // 1:20 am in India
        let pts = [("switch.desk", 80.0, "2026-12-24T19:30:00"), ("switch.desk", 100, "2026-12-24T19:45:00"), ("switch.workstation", 4, "2026-12-24T19:30:00"), ("switch.desk", 60, "2026-12-24T19:15:00")]
            .map { EnergyReply.Point(entity: $0.0, value: $0.1, ts: $0.2) }
        let h = PowerHistory.hours(from: pts, now: now, calendar: cal)
        XCTAssertEqual(h.count, 24); XCTAssertEqual(h[23].watts, 94); XCTAssertEqual(h[22].watts, 60); XCTAssertNil(h[0].watts)
        XCTAssertEqual(cal.component(.hour, from: h[23].start), 1); XCTAssertEqual(cal.component(.minute, from: h[23].start), 0)
    }

    func testAddresses() {
        XCTAssertEqual(Server.parse("my-mac.local:8321")?.absoluteString, "http://my-mac.local:8321")
        XCTAssertEqual(Server.parse(" http://192.168.1.9:8321/x?y=1 ")?.absoluteString, "http://192.168.1.9:8321")
        XCTAssertEqual(Server.parse("bot.example.com")?.absoluteString, "https://bot.example.com")
        for bad in ["", "http://example.com", "ftp://my-mac.local", "http://10.evil.com", "http://172.32.0.1"] { XCTAssertNil(Server.parse(bad), bad) }
    }

    func testLiveMessages() throws {
        let one = #"{"type":"state_changed","event":{"x":1},"entity":{"entity_id":"fan.air_purifier","state":"on","friendly_name":"P","attributes":{"mode":"Fan","pm25":3.0,"ok":true,"none":null}},"timestamp":"t"}"#
        let m = try JSONDecoder().decode(LiveMessage.self, from: Data(one.utf8))
        XCTAssertEqual(m.entity?.number("pm25"), 3); XCTAssertEqual(m.entity?.attributes["ok"], .bool(true))
        let all = #"{"type":"init","states":{},"entities":[{"entity_id":"a.b","state":5,"attributes":{}}]}"#
        XCTAssertEqual(try JSONDecoder().decode(LiveMessage.self, from: Data(all.utf8)).entities?.first?.state, "5.0")
        XCTAssertNil(try JSONDecoder().decode(LiveMessage.self, from: Data(#"{"type":"pong","timestamp":"t"}"#.utf8)).entity)
    }

    // MARK: System

    func testContainersInTroubleComeFirst() {
        func c(_ n: String, _ s: String = "running", _ h: String? = nil, _ u: String? = nil) -> Container { .init(name: n, image: n, status: s, health: h, uptime: u) }
        XCTAssertEqual(Container.sorted([c("b"), c("old", "exited", "unhealthy"), c("sick", "running", "unhealthy"), c("a")]).map(\.name), ["sick", "a", "b", "old"])
        XCTAssertEqual(c("x", "exited", "unhealthy").words, "Stopped") // its last note says nothing about now
        XCTAssertEqual([c("a", "running", nil, "19h 22m").words, c("a", "running", nil, "1d 2h").words, c("a-b_c").title], ["Up 19 hours", "Up 1 day", "A b c"])
        XCTAssertEqual(TunnelRoute(hostname: "x", service: "http://host.docker.internal:80/").target, "this Mac:80")
    }
    func testABackupIsLateOnlyByItsOwnRhythm() throws {
        let b = try JSONDecoder().decode(BackupReport.self, from: Data(#"{"gdrive_mirror":{"last_sync":"2030-05-19 12:30:00","size":"23.2G"},"gdrive_snapshots":{"snapshots":[{"name":"a","size":"1G","date":"2030-05-01 02:00"},{"name":"b","size":"17G","date":"2030-05-10 02:00"}]}}"#.utf8))
        let c = b.copies(now: BackupReport.date("2030-05-20T12:00:00")!)
        XCTAssertEqual(c.map(\.late), [false, true]); XCTAssertEqual(c.map(\.size), ["23.2 GB", "17 GB"])
        XCTAssertEqual(try JSONDecoder().decode(BackupReport.self, from: Data(#"{"status":"no_data"}"#.utf8)).copies(), [])
    }
    func testTrafficFallsInItsOwnStep() {
        let now = ISO8601DateFormatter().date(from: "2030-05-20T12:00:00Z")!
        func p(_ e: String, _ v: Double, _ t: String) -> NetworkReport.Point { .init(entity_id: e, value: v, ts: t) }
        let r = NetworkReport(mesh_nodes: [], clients: [], bandwidth_history: [p("x_download", 10, "2030-05-20T11:50:00"), p("x_download", 30, "2030-05-20T11:40:00.123"), p("x_upload", 5, "2030-05-20T08:30:00")], stale: nil)
        XCTAssertEqual(r.line("download", hours: 4, steps: 4, now: now), [nil, nil, nil, 20]); XCTAssertEqual(r.line("upload", hours: 4, steps: 4, now: now), [5, nil, nil, nil])
        XCTAssertEqual([0, 512, 2714, 147_296].map(speedText), ["0 kB/s", "512 kB/s", "2.7 MB/s", "147 MB/s"])
    }
    func testDaysWithoutARecordAreNotZero() {
        func r(_ d: String, _ n: Double) -> InsightReport.Row { .init(day: d, domain: "light", entity_id: nil, events: n, avg: nil, transitions: nil) }
        let now = Calendar.current.date(from: DateComponents(year: 2030, month: 5, day: 20, hour: 9))!, x = InsightReport(days: 3, activity: [r("2030-05-19", 2), r("2030-05-19", 3), r("2030-05-20", 0)], presence: [], network: [])
        XCTAssertEqual(x.perDay(x.done, now: now) { $0.events ?? 0 }.map(\.value), [nil, 5, 0]); XCTAssertEqual(x.byKind.map(\.count), [5])
    }
}
