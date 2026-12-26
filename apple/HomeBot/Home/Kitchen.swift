import AudioToolbox
import SwiftUI

/// Recipes, fish and cooker settings. HomeBot has them; the app carries a copy for the sample home.
struct KitchenBook: Decodable, Equatable {
    var recipes: [Recipe]
    let fish: [FishFact]
    let settings: [CookerSetting]
    static let bundled: KitchenBook? = Bundle.main.url(forResource: "kitchen", withExtension: "json").flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(KitchenBook.self, from: $0) }
}
struct FishFact: Decodable, Equatable, Identifiable { let id, name, english: String; let omega3, protein: Int; let verdict: String }
struct CookerSetting: Decodable, Equatable { let item, name, function: String; let temp: Int?; let minutes, water, source: String }

struct Recipe: Decodable, Equatable, Identifiable {
    struct Art: Decodable, Equatable { let base, protein, veg: String }
    struct Cooker: Decodable, Equatable { let up: Bool; let function: String; let temp, minutes: Int?; let range, steam: String?; let water: Int?; let level1, level2, source: String; let note: String? }
    struct Ingredient: Decodable, Equatable { let item, text: String; let grams: Double }
    let id, title, meal, kind: String
    let serves, minutes, kcal: Int
    let protein, satfat: Double
    let art: Art
    let cooker: Cooker?
    let heat: String?
    let ingredients: [Ingredient]
    let spices: [String]
    let steps: [CookStep]
    let pan: [CookStep]?
    let done: String
}

struct CookStep: Decodable, Equatable {
    struct At: Decodable, Equatable { let left: Double; let text: String }
    let kind, title, text: String
    let points: [String]
    var minutes: Double?
    var at: At?
    var pan: String?      // bench, base or full: what the pan looks like by now
}

/// What changes: the coming week, the list, and what is on the stove. HomeBot decides; the voice reads the same.
struct KitchenState: Decodable, Equatable {
    static let local = Date.ISO8601FormatStyle(timeZone: .current).year().month().day() // the plain style is London's day
    struct Day: Decodable, Equatable, Identifiable {
        let date: String
        var recipe: String
        var id: String { date }
        var day: Date { (try? Date(date, strategy: KitchenState.local)) ?? Date() }
    }
    struct Grocery: Decodable, Equatable, Identifiable { let item, name, shop, amount: String; let days: [String]; let staple: Bool; var have: Bool; var id: String { item } }
    struct Cook: Decodable, Equatable {
        let recipe: String
        let pan: Bool
        var step: Int
        var left: Double?
        var added: Double
        var steps: [CookStep]
        var now: CookStep { steps[min(max(0, step), steps.count - 1)] }
    }
    var week: [Day]
    var groceries: [Grocery]
    var mine: [String: Int]
    var cook: Cook?
}

@MainActor @Observable final class KitchenStore {
    enum Tab: String, CaseIterable { case tonight, week, recipes, groceries, fish, cooker }
    private(set) var book: KitchenBook?
    private(set) var state: KitchenState?
    private(set) var problem: String?
    private(set) var seen = Date()          // when `state` came, so a countdown runs on between answers
    var tab = Tab(rawValue: UserDefaults.standard.string(forKey: "kitchenTab") ?? "") ?? .tonight
    var open: Recipe.ID?
    var pan = false
    var following = false                   // the cook screen is showing
    private var kept = false                // the longer time of this cook was kept
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private(set) var sending = 0   // a refresh must not undo what is still on its way
    @ObservationIgnored private var bookFresh = false
    @ObservationIgnored private var rung: Set<String> = []

    func recipe(_ id: Recipe.ID?) -> Recipe? { book?.recipes.first { $0.id == id } }
    var today: KitchenState.Day? { state?.week.first }
    var tonight: Recipe? { recipe(today?.recipe) }
    var cooking: Recipe? { recipe(state?.cook?.recipe) }
    var toBuy: [KitchenState.Grocery] { state?.groceries.filter { !$0.have } ?? [] }

    func left(_ now: Date) -> Double? { state?.cook?.left.map { max(0, $0 - now.timeIntervalSince(seen)) } }
    /// "Steam", "12 min" or "On", for the sidebar.
    func word(_ now: Date = Date()) -> String? {
        guard let c = state?.cook else { return nil }
        if c.now.kind == "steam" { return "Steam" }
        return left(now).map { $0 > 0 ? "\(Int(($0 / 60).rounded(.up))) min" : "Ready" } ?? "On"
    }

    // MARK: Talking to HomeBot

    func load(_ home: HomeStore) async {
        guard !home.demo, !home.frozen, home.client != nil else { return }
        do {
            try await readBook(home)
            let mine = turn, got = try await home.get(Asks.kitchen)
            guard mine == turn, sending == 0, !Task.isCancelled else { return }
            take(got)
        } catch HomeError.server(404) { problem = "HomeBot needs its update before it can show the kitchen." }
        catch { if state == nil, !Task.isCancelled { problem = "HomeBot did not send the kitchen. Trying again shortly." } }
    }
    private func readBook(_ home: HomeStore) async throws {
        guard !bookFresh else { return }
        let got = try await home.get(Asks.book)
        if book != got { book = got }
        bookFresh = true
    }
    /// Read ahead of a visit. A cook is left out unless one is already on screen: nothing would keep its countdown true.
    func warm(_ home: HomeStore) async {
        guard !home.demo, !home.frozen, home.client != nil else { return }
        let mine = turn
        guard (try? await readBook(home)) != nil, var got = try? await home.get(Asks.kitchen), mine == turn, sending == 0, !Task.isCancelled else { return }
        if state?.cook == nil { got.cook = nil }
        take(got)
    }
    /// What was last seen. Never a cook or a day gone by: both would be shown as if they were now.
    func restore(book b: KitchenBook?, state s: KitchenState?) {
        if book == nil { book = b }
        guard state == nil, var s else { return }
        let today = Date().formatted(KitchenState.local)
        s.cook = nil; s.week.removeAll { $0.date < today }
        if !s.week.isEmpty { state = s; seen = Date() }
    }
    /// The minutes this cook needed, to keep for next time. Offered once: what was kept already holds the added minutes.
    func longer(_ r: Recipe) -> Int? {
        guard let c = state?.cook, !c.pan, c.added > 0, !kept else { return nil }
        return r.cookMinutes(self).map { $0 + Int(c.added) }
    }
    /// What HomeBot really has, after something failed.
    private func reload(_ home: HomeStore) async { sending -= 1; await load(home); sending += 1 }
    private func take(_ s: KitchenState) {
        state = s; seen = Date(); problem = nil
        if s.cook == nil { following = false; kept = false; rung = [] }
    }

    func start(_ r: Recipe, pan: Bool = false, _ home: HomeStore) { send("The recipe did not start", "/api/kitchen/cook", ["action": .string("start"), "recipe": .string(r.id), "pan": .bool(pan)], home, demo: { $0.begin(r, pan) }) { self.following = true; self.kept = false } }
    func cook(_ action: String, minutes: Double? = nil, step: Int? = nil, _ home: HomeStore) {
        var body: [String: JSONValue] = ["action": .string(action)]
        if let minutes { body["minutes"] = .number(minutes) }
        if let step { body["step"] = .number(Double(step)) }
        send("That did not reach HomeBot", "/api/kitchen/cook", body, home, demo: { $0.pretend(action, minutes, step) })
    }
    func plan(_ day: KitchenState.Day, _ recipe: Recipe?, _ home: HomeStore) {
        send("The dinner was not changed", "/api/kitchen/day", ["date": .string(day.date), "recipe": recipe.map { .string($0.id) } ?? .null], home) { k in
            guard let i = k.state?.week.firstIndex(where: { $0.id == day.id }), let now = k.recipe(day.recipe), let all = k.book?.recipes.filter({ $0.kind == now.kind && $0.meal == "dinner" }), let at = all.firstIndex(of: now) else { return }
            k.state?.week[i].recipe = (recipe ?? all[(at + 1) % all.count]).id
        }
    }
    /// Two dinners change places.
    func swap(_ a: KitchenState.Day, _ b: KitchenState.Day, _ home: HomeStore) {
        guard a != b, let i = state?.week.firstIndex(of: a), let j = state?.week.firstIndex(of: b) else { return }
        state?.week[i].recipe = b.recipe; state?.week[j].recipe = a.recipe
        guard !home.demo, let client = home.client else { return }
        turn += 1; sending += 1
        let mine = turn
        Task {
            defer { sending -= 1 }
            do {
                _ = try await client.post("/api/kitchen/day", ["date": .string(a.date), "recipe": .string(b.recipe)])
                let data = try await client.post("/api/kitchen/day", ["date": .string(b.date), "recipe": .string(a.recipe)])
                let got = try JSONDecoder().decode(KitchenState.self, from: data)
                if mine == turn, home.client?.server == client.server { take(got); home.keep(data, as: Asks.kitchen) }
            } catch { home.say("The dinners were not swapped"); await reload(home) }
        }
    }
    func have(_ g: KitchenState.Grocery, _ have: Bool, _ home: HomeStore) {
        if let i = state?.groceries.firstIndex(where: { $0.id == g.id }) { state?.groceries[i].have = have }   // at once: ticking a list must not lag
        send("The list was not changed", "/api/kitchen/have", ["item": .string(g.item), "have": .bool(have)], home) { _ in }
    }
    func keep(_ r: Recipe, minutes: Int?, asCooked: Bool = false, _ home: HomeStore) {
        send("The time was not kept", "/api/kitchen/minutes", ["recipe": .string(r.id), "minutes": minutes.map { .number(Double($0)) } ?? .null], home, demo: { $0.state?.mine[r.id] = minutes }) { if asCooked { self.kept = true }; home.say(minutes.map { "\($0) minutes next time" } ?? "Back to the recipe’s own time") }
    }

    private func send(_ failed: String, _ path: String, _ body: [String: JSONValue], _ home: HomeStore, demo: @escaping (KitchenStore) -> Void, then: @escaping () -> Void = {}) {
        guard !home.demo, let client = home.client else { demo(self); seen = Date(); then(); return }
        turn += 1; sending += 1
        let mine = turn
        Task {
            defer { sending -= 1 }
            do {
                let data = try await client.post(path, body)
                let got = try JSONDecoder().decode(KitchenState.self, from: data)
                if mine == turn, home.client?.server == client.server { take(got); home.keep(data, as: Asks.kitchen); then() }

            } catch HomeError.said(let why) { home.say(why); await reload(home) }
            catch { home.say(failed); await reload(home) }
        }
    }

    // MARK: Sound

    /// Rings once when a countdown ends, and once when something has to go in.
    func listen(_ now: Date) {
        guard let c = state?.cook, let left = left(now) else { return }
        let key = "\(c.recipe)\(c.step)+\(c.added)"
        if let at = c.now.at, left <= at.left * 60, left > at.left * 60 - 20, rung.insert(key + "at").inserted { AudioServicesPlaySystemSound(1013) }
        if left <= 0, rung.insert(key).inserted { AudioServicesPlaySystemSound(1005) }
    }

    // MARK: The sample home

    func sample() {
        book = .bundled; bookFresh = true; problem = nil
        guard let book else { return }
        let c = Calendar.current, dinners = ["tandoori-chicken-turmeric-rice", "surmai-lemon-rice", "moong-khichdi", "kheema-matar", "rava-bangda", "lighter-butter-chicken", "sunday-roast-chicken"]
        let days = dinners.enumerated().map { i, r in KitchenState.Day(date: c.date(byAdding: .day, value: i, to: Date())!.formatted(KitchenState.local), recipe: r) }
        func g(_ item: String, _ name: String, _ shop: String, _ amount: String, _ on: [Int], staple: Bool = false, have: Bool = false) -> KitchenState.Grocery { .init(item: item, name: name, shop: shop, amount: amount, days: on.map { days[$0].date }, staple: staple, have: have) }
        state = KitchenState(week: days, groceries: [
            g("whole-chicken", "Whole chicken", "meat", "2 kg", [6]), g("mince", "Chicken mince", "meat", "400 g", [3]), g("thigh", "Boneless thigh", "meat", "920 g", [0, 5], have: true),
            g("bangda", "Bangda, cleaned", "fish", "200 g", [4]), g("surmai", "Surmai", "fish", "300 g", [1]),
            g("onion", "Onions", "rest", "7", [0, 3, 4, 5], have: true), g("tomato", "Tomatoes", "rest", "8", [3, 4, 5]), g("capsicum", "Capsicum", "rest", "1", [0], have: true), g("cucumber", "Cucumber", "rest", "1", [0]), g("carrot", "Carrots", "rest", "1", [2]),
            g("beans", "French beans", "rest", "200 g", [1]), g("peas", "Peas", "rest", "230 g", [2, 3]), g("potato", "Potatoes", "rest", "400 g", [6]), g("curd", "Thick curd", "rest", "360 g", [0, 2, 5], have: true), g("bread", "Wholegrain bread", "rest", "180 g", [3]),
            g("rice", "Basmati rice", "rest", "500 g", [0, 1, 2], staple: true, have: true), g("moong-dal", "Moong dal", "rest", "100 g", [2], staple: true, have: true), g("oil", "Cooking oil", "rest", "60 g", [0, 1, 3, 4, 5, 6], staple: true, have: true), g("rava", "Rava", "rest", "30 g", [4], staple: true, have: true),
            g("cashews", "Cashews", "rest", "30 g", [5], staple: true, have: false)], mine: [:], cook: nil)
        seen = Date()
    }
    private func begin(_ r: Recipe, _ pan: Bool) { state?.cook = .init(recipe: r.id, pan: pan, step: 0, left: nil, added: 0, steps: pan ? r.pan ?? r.steps : r.steps) }
    private func pretend(_ action: String, _ minutes: Double?, _ step: Int?) {
        guard var c = state?.cook else { return }
        let now = left(Date())
        switch action {
        case "more": c.left = (now ?? 0) + (minutes ?? 0) * 60; c.added += minutes ?? 0
        case "timer": c.left = c.now.minutes.map { $0 * 60 }
        case "finish", "stop": state?.cook = nil; following = false; return
        default:
            let to = step ?? c.step + (action == "back" ? -1 : 1)
            guard to < c.steps.count else { state?.cook = nil; following = false; return }
            c.step = max(0, to); c.left = c.now.kind == "cook" ? c.now.minutes.map { $0 * 60 } : nil
        }
        state?.cook = c
    }
    func sampleTonight(_ id: Recipe.ID) { state?.week[0].recipe = id }
    func pretendLeft(_ s: Double) { state?.cook?.left = s; seen = Date() }
}
