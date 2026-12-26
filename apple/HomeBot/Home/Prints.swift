import SwiftUI

struct PrintsReply: Decodable { let current: String?; let prints: [PastPrint] }

/// A job the printer has done, or is doing.
struct PastPrint: Decodable, Identifiable, Equatable {
    let id, title: String
    let plate: Int
    let started: TimeInterval
    let minutes: Int?
    let grams: Double?
    let picture: Bool
    var model: Bool? // HomeBot has its 3D shape

    var day: String { day(.wide) }
    func day(_ month: Date.FormatStyle.Symbol.Month) -> String {
        let d = Date(timeIntervalSince1970: started)
        if Calendar.current.isDateInToday(d) { return "Today" }
        if Calendar.current.isDateInYesterday(d) { return "Yesterday" }
        return d.formatted(.dateTime.day().month(month))
    }
    var length: String? { minutes.map { $0 < 60 ? "\($0) min" : $0 % 60 == 0 ? "\($0 / 60) h" : "\($0 / 60) h \($0 % 60) min" } }
    var weight: String? { grams.map { $0 < 10 ? "\($0.formatted(.number.precision(.fractionLength(0...1)))) g" : "\(Int($0.rounded())) g" } }
    var facts: String { [length, weight].compactMap { $0 }.joined(separator: ", ") }
}

extension HomeStore {
    /// The print on the plate now, or the last one.
    var shownPrint: PastPrint? { printer.isPrinting ? prints.first { $0.id == printNow } : prints.first }

    /// Reads the list, then any picture this iPad does not have yet.
    func loadPrints(shape: Bool = true) async {
        guard !demo, !frozen, let client, let r = try? await get(Asks.prints) else { return }
        if prints != r.prints { prints = r.prints }
        if printNow != r.current { printNow = r.current }
        if shape { await loadShape(client) }
        for p in r.prints where p.picture && printArt[p.id] == nil {
            guard !Task.isCancelled, !demo else { return }
            if let i = try? await get(Asks.picture(p.id)) {
                let ready = await i.byPreparingForDisplay() ?? i
                if self.client?.server == client.server { printArt[p.id] = ready }
            }
        }
    }
}

extension HomeStore {
    private func loadShape(_ client: HomeClient) async {
        guard let p = shownPrint, p.model == true, printShape?.id != p.id, let d = try? await client.printModel(p.id) else { return }
        // Building it takes a moment, so not on the main thread.
        guard let s = await Task.detached(priority: .userInitiated, operation: { PrintShape(d) }).value, !demo, shownPrint?.id == p.id else { return }
        printShape = (p.id, s)
    }
}

extension Demo {
    static func prints() -> [PastPrint] {
        let day = 86400.0, now = Date().timeIntervalSince1970
        return [PastPrint(id: "planter", title: "Sample planter", plate: 1, started: now - 3100, minutes: 124, grams: 68, picture: true),
                PastPrint(id: "pawn", title: "Sample chess pawn", plate: 2, started: now - 3 * day, minutes: 48, grams: 9.5, picture: true),
                PastPrint(id: "vase", title: "Sample vase with a rather long name", plate: 1, started: now - 9 * day, minutes: 300, grams: 112, picture: true),
                PastPrint(id: "none", title: "Sample hook", plate: 1, started: now - 12 * day, minutes: nil, grams: nil, picture: false)]
    }
    static func printArt() -> [String: UIImage] {
        Dictionary(uniqueKeysWithValues: ["planter", "pawn", "vase"].compactMap { n in UIImage(named: "sample-\(n)").map { (n, $0) } })
    }
}
