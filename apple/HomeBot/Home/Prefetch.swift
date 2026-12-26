import UIKit

extension HomeStore {
    /// Fetches the other pages before anyone opens them, two at a time, skipping what is fresh.
    /// Never cameras, live video, anything that asks the AI, or the speakers.
    func prefetch(art: Bool = true) async {
        guard !demo, link == .live else { return }
        var jobs: [@MainActor () async -> Void] = []
        if layout.has("music"), !isFresh(Asks.shelves.key, 1800) { jobs.append { let was = self.shelvesProblem; if !(await self.loadShelves()) { self.shelvesProblem = was } } } // a problem is for the page to say
        if layout.has("cinema"), !isFresh(Asks.cinema.key) { jobs.append { let was = self.cinema.problem; if !(await self.cinema.loadShelf(self)) { self.cinema.problem = was } } }
        if layout.has("cinema"), !isFresh(Asks.titles("all").key, 900) { jobs.append { await self.cinema.loadRow(self, mood: "all") } }
        if !isFresh(Asks.kitchen.key) { jobs.append { await self.kitchen.warm(self) } }
        if !isFresh(Asks.routines.key) { jobs.append { await self.loadRoutines() } }
        if layout.has("printer"), !isFresh(Asks.prints.key) { jobs.append { await self.loadPrints(shape: false) } }
        func report<T>(_ s: Source<T>) {
            if !s.asks.allSatisfy({ isFresh($0.key) }) { jobs.append { _ = try? await self.fetch(s) } }
        }
        report(daySource(ago: 0)); report(energySource("week")); report(airSource("dust", "week"))
        report(serverSource); report(networkSource("day")); report(insightSource("week")); report(costSource("month"))
        await Self.twoAtATime(jobs)
        if art { await Self.twoAtATime(firstPictures.map { url in { _ = await Pictures.load(url) } }) }
    }

    private static func twoAtATime(_ jobs: [@MainActor () async -> Void]) async {
        await withTaskGroup(of: Void.self) { group in
            for (i, job) in jobs.enumerated() {
                if i >= 2 { await group.next() }
                if Task.isCancelled { return }
                group.addTask(priority: .utility) { await job() }
            }
        }
    }

    /// The pictures on the first screen of Music and Cinema, to be decoded before either is opened.
    private var firstPictures: [URL] {
        var urls: [URL?] = []
        for c in (shelves?.crates.prefix(3)).map(Array.init) ?? [] { urls += CrateBox.covers(c.songs) }
        urls += (shelves?.tapes.prefix(3))?.map(\.art) ?? []
        if let g = cinema.shelf?.continue.first { urls += [FilmArt.background.url(g.id), FilmArt.logo.url(g.id)] }
        urls += (cinema.shelf?.episodes.prefix(3))?.map { FilmArt.poster.url($0.id) } ?? []
        urls += (cinema.rows[CinemaStore.key("all", nil)]?.prefix(8))?.map { FilmArt.poster.url($0.id) } ?? []
        return urls.compactMap { $0 }
    }

    /// Whether a page has something real on it, for timing page switches. The charts of Today and Power say so themselves.
    func has(_ page: Page) -> Bool {
        switch page {
        case .today, .power: return false
        case .music: return shelves != nil
        case .cinema: return cinema.shelf != nil
        case .kitchen: return kitchen.state != nil
        case .routines: return routines != nil
        case .printer: return !prints.isEmpty
        default: return !entities.isEmpty
        }
    }
}
