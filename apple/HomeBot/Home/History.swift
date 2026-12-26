import Foundation

struct EnergyReport: Decodable, Equatable {
    struct Bucket: Decodable, Equatable { let start: Double; let units, watts, previous: Double? }
    let range: String, buckets: [Bucket], units: Double, previousUnits: Double?, plugs: [String: Double]
    let cost, rate: Double?, currency: String? // none of them when the home has set no price

    /// Only said when both periods were recorded; small differences are not news.
    var comparison: (text: String, less: Bool)? {
        guard let old = previousUnits, old > 0.05 else { return nil }
        let than = ["day": "than the 24 hours before", "week": "than the week before", "month": "than the 30 days before"][range] ?? ""
        let change = Int(((units - old) / old * 100).rounded())
        return abs(change) < 3 ? ("About the same as before", true) : ("\(abs(change))% \(change < 0 ? "less" : "more") \(than)", change < 0)
    }
}

struct AirReport: Decodable, Equatable {
    struct Point: Decodable, Equatable { let at: Double; let value: Double? }
    struct Mark: Decodable, Equatable { let value, at: Double }
    let metric, range: String, end: Double, points: [Point], average: Double?, highest, lowest: Mark?, typical: [Double?], peakHour: Int?

    var peakText: String? {
        guard let h = peakHour else { return nil }
        let part = h < 5 ? "at night" : h < 12 ? "in the morning" : h < 17 ? "in the afternoon" : h < 21 ? "in the evening" : "at night"
        let clock = h == 0 ? "midnight" : h == 12 ? "noon" : "\(h % 12) \(part)"
        return ["dust": "Dustiest", "temperature": "Warmest", "humidity": "Most humid"][metric].map { "\($0) around \(clock)" }
    }
}

struct DayReport: Decodable, Equatable {
    struct Totals: Decodable, Equatable { let units, dust, door, lampHours, musicHours: Double? }
    struct Usual: Decodable, Equatable { let days: Int; let units, dust, door, lampHours: Double? }
    struct Event: Equatable, Identifiable { let at: Double, text: String; var id: String { "\(at)\(text)" } }
    let date: String, start, end, until: Double
    let lamps, door, music: [[Double]], dust: [Double?], totals: Totals, usual: Usual

    /// The day in words, newest first.
    var events: [Event] {
        var e: [Event] = []
        for s in door where s[0] > start { e.append(Event(at: s[0], text: s[1] >= until && until < end ? "Door opened, still open" : "Door opened, \(Self.length(s[1] - s[0]))")) }
        for s in lamps {
            if s[0] > start { e.append(Event(at: s[0], text: "Lamps on")) }
            if s[1] < until { e.append(Event(at: s[1], text: "Lamps off")) }
        }
        for s in music { e.append(Event(at: s[0], text: "Music, \(Self.length(s[1] - s[0]))")) }
        return e.sorted { $0.at > $1.at }
    }
    static func length(_ seconds: Double) -> String {
        let s = Int(seconds.rounded())
        if s < 60 { return "\(max(1, s)) sec" }
        let m = Int((seconds / 60).rounded())
        return m < 60 ? "\(m) min" : m % 60 == 0 ? "\(m / 60) h" : "\(m / 60) h \(m % 60) min"
    }
}

struct Need: Decodable, Equatable, Identifiable {
    let id, title, detail: String
    var symbol: String { ["door": "door.left.hand.open", "printer": "cube.transparent", "filter": "wind", "thermometer": "thermometer.medium", "backup": "externaldrive.badge.exclamationmark"][id] ?? "exclamationmark" }
}

struct NeedsReply: Decodable { let items: [Need] }

extension HomeStore {
    private func history<T: Decodable>(_ what: String, _ query: [String: String], tag: String = "") -> Ask<T> { Ask("/api/history/\(what)", query, tag: tag, timeout: 25, snake: true) }
    // A chart of the last 24 hours goes stale much faster than one of the last month.
    func energySource(_ range: String) -> Source<EnergyReport> { Source(history("energy", ["range": range]), keep: range == "day" ? 3600 : 86400) { Demo.energy(range) } }
    func airSource(_ metric: String, _ range: String) -> Source<AirReport> { Source(history("air", ["metric": metric, "range": range]), keep: range == "day" ? 3600 : 86400) { Demo.air(metric, range) } }
    /// `ago` is 0 for today. The home's own calendar decides the date.
    func daySource(ago: Int) -> Source<DayReport> {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.calendar = Calendar(identifier: .gregorian); f.dateFormat = "yyyy-MM-dd"
        let date = f.string(from: Self.day(ago))
        // Today is asked without a date, but kept under one, or yesterday would come back as today.
        return Source(history("day", ago == 0 ? [:] : ["date": date], tag: ago == 0 ? date : "")) { Demo.day(ago) }
    }
    func energyReport(_ range: String) async throws -> EnergyReport { try await fetch(energySource(range)) }
    func airReport(_ metric: String, _ range: String) async throws -> AirReport { try await fetch(airSource(metric, range)) }
    func dayReport(ago: Int) async throws -> DayReport { try await fetch(daySource(ago: ago)) }
    nonisolated static func day(_ ago: Int) -> Date { Calendar.current.date(byAdding: .day, value: -ago, to: Date()) ?? Date() }

    func loadNeeds() async {
        if demo { heardNeeds = Demo.needs; return }
        if let r = try? await get(Asks.needs), heardNeeds != r.items { heardNeeds = r.items }
    }
    /// The filter is known from its live reading too, so it shows at once and goes as soon as the counter is reset.
    var needs: [Need] {
        let filter = Need(id: "filter", title: "Replace the purifier filter", detail: "It’s used up. Reset the counter after.")
        let others = (heardNeeds ?? []).filter { $0.id != "filter" }
        return (filterNeedsReplacing ? [heardNeeds?.first { $0.id == "filter" } ?? filter] : []) + others
    }
}

extension Demo {
    static let needs = [Need(id: "filter", title: "Replace the purifier filter", detail: "It’s used up. Reset the counter after."), Need(id: "thermometer", title: "Check the room thermometer", detail: "It has shown 27° for a week or more.")]
    private static func wave(_ i: Int, _ n: Double) -> Double { 0.5 + 0.35 * sin(Double(i) * 0.7) + 0.15 * sin(Double(i) * 2.3 + n) }

    static func energy(_ range: String) -> EnergyReport {
        let n = ["day": 24, "week": 7, "month": 30][range] ?? 7, step = range == "day" ? 3600.0 : 86400
        let base = range == "day" ? (Calendar.current.dateInterval(of: .hour, for: Date())?.start ?? Date()) : Calendar.current.startOfDay(for: Date())
        let hours = step / 3600
        let b = (0..<n).map { i -> EnergyReport.Bucket in
            let w = 30 + 60 * wave(i, 1), old = 40 + 60 * wave(i, 3)
            return .init(start: base.timeIntervalSince1970 - Double(n - 1 - i) * step, units: w * hours / 1000, watts: w, previous: old * hours / 1000)
        }
        let sum = b.reduce(0) { $0 + ($1.units ?? 0) }
        return EnergyReport(range: range, buckets: b, units: sum, previousUnits: b.reduce(0) { $0 + ($1.previous ?? 0) }, plugs: ["switch.desk": sum * 0.91, "switch.workstation": sum * 0.09], cost: sum * 0.3, rate: 0.3, currency: "EUR")
    }

    static func air(_ metric: String, _ range: String) -> AirReport {
        let (low, span) = ["dust": (3.0, 32.0), "temperature": (24.6, 2.2), "humidity": (44, 18)][metric] ?? (0, 1)
        let step: Double = range == "day" ? 1800 : range == "week" ? 3600 : 21600, start: Double, end: Double
        if range == "day" { end = (Calendar.current.dateInterval(of: .hour, for: Date())?.end ?? Date()).timeIntervalSince1970; start = end - 86400 }
        else { let t = Calendar.current.startOfDay(for: Date()).timeIntervalSince1970; end = t + 86400; start = end - (range == "week" ? 7 : 30) * 86400 }
        let shape = (0..<24).map { h in exp(-pow(Double(h) - 11, 2) / 14) }
        let pts = stride(from: start, to: min(end, Date().timeIntervalSince1970), by: step).enumerated().map { i, at -> AirReport.Point in
            let h = Calendar.current.component(.hour, from: Date(timeIntervalSince1970: at))
            return .init(at: at, value: low + span * (0.62 * shape[h] + 0.3 * wave(i / 3, 2)))
        }
        let top = pts.max { $0.value! < $1.value! }!, bottom = pts.min { $0.value! < $1.value! }!
        return AirReport(metric: metric, range: range, end: end, points: pts, average: pts.reduce(0) { $0 + $1.value! } / Double(pts.count),
                         highest: .init(value: top.value!, at: top.at), lowest: .init(value: bottom.value!, at: bottom.at), typical: shape.map { low + span * (0.15 + 0.6 * $0) }, peakHour: 11)
    }

    static func day(_ ago: Int) -> DayReport {
        let start = Calendar.current.startOfDay(for: HomeStore.day(ago)).timeIntervalSince1970, end = start + 86400
        let until = ago == 0 ? min(end, start + 21.4 * 3600) : end
        func span(_ a: Double, _ b: Double) -> [Double] { [start + a * 3600, min(until, start + b * 3600)] }
        return DayReport(date: "", start: start, end: end, until: until, lamps: [span(6.8, 8.1), span(18.5, 24)], door: [span(8.2, 8.21), span(12.4, 12.8), span(18.3, 18.35), span(20.1, 20.12)], music: [span(19, 20.6)],
                         dust: (0..<Int((until - start) / 1800)).map { 3 + 22 * exp(-pow(Double($0) / 2 - 11, 2) / 14) + 3 * wave($0, 1) },
                         totals: .init(units: 1.2, dust: 9, door: 4, lampHours: 4.2, musicHours: 1.6), usual: .init(days: 14, units: 1.0, dust: 12, door: 6, lampHours: 5.1))
    }
}
