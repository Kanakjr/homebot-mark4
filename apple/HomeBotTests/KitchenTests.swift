import SwiftUI
import XCTest
@testable import HomeBot

@MainActor final class KitchenTests: XCTestCase {
    private func demo() -> (HomeStore, KitchenStore) { let h = HomeStore(); h.startDemo(); return (h, h.kitchen) }

    func testEverythingHasAPicture() throws {
        let book = try XCTUnwrap(KitchenBook.bundled), names = Art.names
        XCTAssertEqual(book.recipes.count, 28)
        for r in book.recipes {
            var need = ["dish/" + r.id] + r.ingredients.map { "item/" + $0.item }
            if let c = r.cooker { if !c.level1.isEmpty { need += ["level1/" + c.level1, "level1/" + c.level1 + "/done"] }; if !c.level2.isEmpty { need.append("level2/" + c.level2) } }
            if r.pan != nil || r.cooker == nil { need.append("pan/" + r.id) }
            for n in need { XCTAssertTrue(names.contains(n), n) }
        }
        for f in book.fish { XCTAssertTrue(names.contains("fish/" + f.id), f.id) }
        for s in book.settings { XCTAssertTrue(names.contains("item/" + s.item), s.item) }
        for n in names { for s in Art.shapes(n) { XCTAssertFalse(s.path.isEmpty, n); XCTAssertTrue(s.fill != nil || s.line != nil, n) } }
    }

    func testReadsSVG() {
        XCTAssertEqual(Path(svg: "M10 10h20v20h-20z").boundingRect, CGRect(x: 10, y: 10, width: 20, height: 20))
        let circle = Path(svg: "M0 50a50 50 0 1 0 100 0a50 50 0 1 0 -100 0z").boundingRect
        XCTAssertEqual(circle.minY, 0, accuracy: 0.5); XCTAssertEqual(circle.maxY, 100, accuracy: 0.5); XCTAssertEqual(circle.maxX, 100, accuracy: 0.5)
        XCTAssertEqual(Path(svg: "M0 0q5-5 10 0t10 0").currentPoint, CGPoint(x: 20, y: 0))
        XCTAssertEqual(Path(svg: "M1.5.5L-2-3").currentPoint, CGPoint(x: -2, y: -3))
        XCTAssertTrue(Path(svg: "M0 0a10 10 0 0 1 20 0z").contains(CGPoint(x: 10, y: -5)), "an arc bends the right way")
    }

    /// The clock starts with the cook step, never with the steam.
    func testSteamThenCook() throws {
        let (h, k) = demo(), r = try XCTUnwrap(k.tonight)
        k.start(r, h); XCTAssertTrue(k.following)
        while k.state?.cook?.now.kind != "steam" { k.cook("next", h) }
        XCTAssertNil(k.left(Date())); XCTAssertEqual(k.word(), "Steam")
        k.cook("next", h)
        XCTAssertEqual(try XCTUnwrap(k.left(Date())), 900, accuracy: 2); XCTAssertEqual(k.word(), "15 min")
        k.cook("more", minutes: 3, h); XCTAssertEqual(try XCTUnwrap(k.left(Date())), 1080, accuracy: 2)
        XCTAssertEqual(k.left(Date().addingTimeInterval(2000)), 0)
        k.cook("next", h); XCTAssertNil(k.left(Date()))
        k.cook("finish", h); XCTAssertNil(k.state?.cook); XCTAssertFalse(k.following)
    }

    /// Kept once, the longer time must not be offered again with the added minutes on top.
    func testLongerTimeIsOfferedOnce() throws {
        let (h, k) = demo(), r = try XCTUnwrap(k.tonight), own = try XCTUnwrap(r.cookMinutes(k))
        k.start(r, h); XCTAssertNil(k.longer(r))
        k.cook("more", minutes: 3, h); XCTAssertEqual(k.longer(r), own + 3)
        k.keep(r, minutes: own + 3, asCooked: true, h); XCTAssertEqual(k.state?.mine[r.id], own + 3); XCTAssertNil(k.longer(r))
        k.start(r, h); k.cook("more", minutes: 1, h); XCTAssertEqual(k.longer(r), own + 4)
    }

    func testPlanAndList() throws {
        let (h, k) = demo(), week = try XCTUnwrap(k.state?.week), a = week[0], b = week[3]
        k.swap(a, b, h); XCTAssertEqual(k.state?.week[0].recipe, b.recipe); XCTAssertEqual(k.state?.week[3].recipe, a.recipe)
        let kind = k.recipe(b.recipe)?.kind; k.plan(try XCTUnwrap(k.state?.week[0]), nil, h)
        XCTAssertNotEqual(k.state?.week[0].recipe, b.recipe); XCTAssertEqual(k.tonight?.kind, kind)
        let g = try XCTUnwrap(k.toBuy.first), n = k.toBuy.count; k.have(g, true, h); XCTAssertEqual(k.toBuy.count, n - 1)
    }

    /// The first card is today by the clock on the wall, also just after midnight.
    func testTheWeekStartsToday() throws {
        let d = try XCTUnwrap(demo().1.state?.week.first)
        XCTAssertTrue(Calendar.current.isDateInToday(d.day)); XCTAssertEqual(d.day, Calendar.current.startOfDay(for: Date()))
    }

    /// The real routes of HomeBot's kitchen, with files of their own.
    func testLiveKitchen() async throws {
        guard let a = ProcessInfo.processInfo.environment["FAKEBOT"], let url = URL(string: a), url.host == "127.0.0.1" else { throw XCTSkip("FAKEBOT is not set") }
        let h = HomeStore(); h.connect(Server(origin: url, key: "test-key")); let k = h.kitchen
        func until(_ what: String, _ ok: () -> Bool) async throws { let end = Date().addingTimeInterval(6); while !ok() { if Date() > end { XCTFail("timed out: \(what)"); return }; try await Task.sleep(for: .milliseconds(40)) } }
        try await until("live") { h.link == .live }
        await k.load(h); if k.state?.cook != nil { k.cook("stop", h); try await until("clean") { k.state?.cook == nil } }
        XCTAssertNil(k.problem); XCTAssertEqual(k.book?.recipes, KitchenBook.bundled?.recipes, "the app's copy is out of date"); XCTAssertEqual(k.state?.week.count, 7); XCTAssertFalse(k.toBuy.isEmpty)

        let r = try XCTUnwrap(k.recipe("surmai-lemon-rice"))
        k.keep(r, minutes: 13, h); try await until("own time") { k.state?.mine[r.id] == 13 }
        k.start(r, h); try await until("started") { k.following && k.state?.cook?.recipe == r.id }
        while let c = k.state?.cook, c.now.kind != "steam", c.step < 10 { k.cook("next", h); try await until("next") { k.state?.cook?.step == c.step + 1 } }
        XCTAssertNil(k.left(Date()))
        k.cook("more", minutes: 3, h); try await until("told why not") { h.toast?.text.contains("still steaming") == true }
        k.cook("next", h); try await until("counting") { k.left(Date()) != nil }
        XCTAssertEqual(try XCTUnwrap(k.left(Date())), 780, accuracy: 5)
        k.cook("stop", h); try await until("stopped") { k.state?.cook == nil && !k.following }

        let g = try XCTUnwrap(k.toBuy.first); k.have(g, true, h); try await until("ticked") { !k.toBuy.contains { $0.id == g.id } }
        await k.load(h); XCTAssertFalse(k.toBuy.contains { $0.id == g.id }, "a refresh undid a tick that was on its way")
        try await until("sent") { k.sending == 0 }; await k.load(h); XCTAssertFalse(k.toBuy.contains { $0.id == g.id })
        let w = try XCTUnwrap(k.state?.week); k.swap(w[1], w[2], h); try await Task.sleep(for: .seconds(1)); await k.load(h)
        XCTAssertEqual(k.state?.week[1].recipe, w[2].recipe); XCTAssertEqual(k.state?.week[2].recipe, w[1].recipe)
        k.keep(r, minutes: nil, h); try await until("recipe's time") { k.state?.mine[r.id] == nil }
        h.stop()
    }
}

extension ScreenshotTests {
    @MainActor func testDrawKitchen() async throws {
        guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("SHOTS is not set") }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene), land = CGSize(width: 1194, height: 834), port = CGSize(width: 834, height: 1194), d = UserDefaults.standard
        func shot(_ name: String, _ dark: Bool = false, _ size: CGSize? = nil, _ set: (HomeStore, KitchenStore) -> Void) async throws {
            let size = size ?? land
            d.set("kitchen", forKey: "page"); d.set(size == land, forKey: "sidebarWide"); d.set(dark ? "dark" : "light", forKey: "theme")
            let home = HomeStore(); home.startDemo(); set(home, home.kitchen)
            try await draw(RootView().environment(home), "kitchen-" + name, size, dark, scene, dir, wait: 250)
        }
        for t in KitchenStore.Tab.allCases {
            try await shot(t.rawValue) { $1.tab = t }
            try await shot(t.rawValue + "-dark", true) { $1.tab = t }
            try await shot(t.rawValue + "-tall", false, port) { $1.tab = t }
        }
        try await shot("recipe") { $1.open = "tandoori-chicken-turmeric-rice" }
        try await shot("recipe-pan") { $1.open = "tandoori-chicken-turmeric-rice"; $1.pan = true }
        try await shot("recipe-tall", true, port) { $1.open = "lighter-butter-chicken" }
        try await shot("tonight-pan") { _, k in k.sampleTonight("pan-lemon-fish") }
        try await shot("tonight-sear", true) { _, k in k.sampleTonight("rava-bangda") }
        func cook(_ id: String, _ step: Int, _ name: String, pan: Bool = false, left: Double? = nil, _ size: CGSize? = nil) async throws {
            try await shot(name, false, size) { h, k in k.start(k.recipe(id)!, pan: pan, h); if step > 0 { k.cook("go", step: step, h) }; if let left { k.pretendLeft(left) } }
        }
        for i in 0..<8 { try await cook("tandoori-chicken-turmeric-rice", i, "cook-\(i)", left: i == 5 ? 680 : nil) }
        try await cook("tandoori-chicken-turmeric-rice", 5, "cook-over", left: 0)
        try await cook("tandoori-chicken-turmeric-rice", 5, "cook-tall", left: 680, port)
        try await cook("rava-bangda", 5, "cook-fry", left: 400)
        try await cook("pan-lemon-fish", 1, "pan-step", left: 130)
        try await cook("kokum-fish-curry", 1, "pan-long")
        try await cook("tandoori-chicken-turmeric-rice", 2, "pan-version", pan: true)
        try await cook("kokum-fish-curry", 0, "pan-bench")
        try await cook("tandoori-chicken-turmeric-rice", 6, "cook-check")
        try await cook("home-chicken-curry", 3, "pan-tall", left: 1200, port)
        d.removeObject(forKey: "page")
    }
}
