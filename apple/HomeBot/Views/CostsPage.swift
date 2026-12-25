import SwiftUI

/// What the AI behind HomeBot costs, from its own records. Reached from System, not the sidebar.
struct CostReport: Decodable, Equatable {
    struct Day: Decodable, Equatable { let day: String; let usd: Double; let features: [String: Double] }
    struct Part: Decodable, Equatable, Identifiable { let id: String; let usd: Double; let calls: Int; let seconds: Double; let tokens, unpriced: Int }
    let total, today: Double, previous, since: Double?, unpriced: Int
    let days: [Day], features, models, local: [Part], kinds: [String: Double]
}

enum CostPart {
    static let order = ["ipad_talk", "desk_talk", "chat", "voice_note", "other"]
    static func name(_ id: String) -> String { ["ipad_talk": "Talks on this iPad", "desk_talk": "Desk assistant", "chat": "Chat with Gemini", "voice_note": "Telegram voice notes"][id] ?? "Other" }
    static func colour(_ id: String) -> Color { Color(hex: ["ipad_talk": 0x7A5CFF, "desk_talk": 0x2C8CF0, "chat": 0x1FB89A, "voice_note": 0xFF9A3D][id] ?? 0x8A93A8) }
}

/// Dollars, with enough digits for small amounts.
func dollars(_ v: Double) -> String { v > 0 && v < 0.005 ? "<$0.01" : "$" + v.formatted(.number.precision(.fractionLength(2))) }

struct CostsPage: View {
    let back: () -> Void
    @Environment(HomeStore.self) private var home
    @State private var range = "month"
    var body: some View {
        GeometryReader { g in
            let wide = g.size.width > 800
            ScrollView {
                VStack(spacing: 14) {
                    HStack(spacing: 10) {
                        Button(action: back) { Image(systemName: "chevron.left").font(.system(size: 19, weight: .bold)).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel("Back to Insights")
                        PageTitle(text: "AI costs")
                    }
                    Loading(id: "costs" + range, load: { [range] in try await home.costReport(range) }) { r in
                        VStack(spacing: 14) {
                            CostChart(r: r, range: $range).frame(height: 326)
                            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top), count: wide ? 3 : 1), spacing: 14) { WhatFor(r: r); WhatKind(r: r); OnTheMac(r: r) }
                            Text("Estimates from Google’s list prices, before any free allowance." + (r.since.map { " Counting since \(Date(timeIntervalSince1970: $0).formatted(.dateTime.day().month()))." } ?? "") + (r.unpriced > 0 ? " \(r.unpriced) calls have no known price and are left out." : ""))
                                .font(.system(size: 14)).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6)
                        }
                    }
                }.padding(.bottom, 20)
            }.scrollIndicators(.hidden).scrollClipDisabled().scrollBounceBehavior(.basedOnSize)
        }.frozen(home.frozen)
    }
}

private struct CostChart: View {
    let r: CostReport
    @Binding var range: String
    @Environment(\.colorScheme) private var scheme
    @State private var share: Double?

    var body: some View {
        let p = Palette(scheme), n = max(1, r.days.count), top = max(r.days.map(\.usd).max() ?? 0, 0.01)
        let picked = share.map { min(n - 1, Int($0 * Double(n))) }, ids = CostPart.order.filter { id in r.features.contains { $0.id == id && $0.usd > 0 } }
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(dollars(picked.map { r.days[$0].usd } ?? r.total)).font(.system(size: 50, weight: .bold)).tracking(-1.5).monospacedDigit().fixedSize()
                        Text(picked.map { day(r.days[$0].day, .dateTime.weekday(.wide).day().month()) } ?? (range == "week" ? "in the last 7 days" : "in the last 30 days")).font(.system(size: 17)).foregroundStyle(p.muted)
                    }
                    Text(second(picked)).font(.system(size: 16, weight: .semibold)).foregroundStyle(p.muted)
                }.lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                Segments(options: [("week", "Week"), ("month", "Month")], selected: range, track: p.track, ink: p.ink) { range = $0; share = nil }.frame(width: 170)
            }
            GeometryReader { g in
                let slot = g.size.width / CGFloat(n), few = n <= 7, h = g.size.height - (few ? 24 : 0)
                HStack(alignment: .bottom, spacing: 0) {
                    ForEach(Array(r.days.enumerated()), id: \.offset) { i, d in
                        VStack(spacing: 5) {
                            if few, d.usd > 0 { Text(dollars(d.usd)).font(.system(size: 14, weight: .bold)).monospacedDigit().fixedSize() }
                            VStack(spacing: 2) {
                                ForEach(ids.reversed().filter { (d.features[$0] ?? 0) > 0 }, id: \.self) { id in Rectangle().fill(CostPart.colour(id).gradient).frame(height: max(1.5, h * (d.features[id] ?? 0) / top - 2)) }
                            }.clipShape(RoundedRectangle(cornerRadius: few ? 10 : 5, style: .continuous))
                        }.frame(maxWidth: 76).padding(.horizontal, few ? 9 : slot * 0.13).frame(width: slot).opacity(picked == nil || picked == i ? 1 : 0.4)
                    }
                }.frame(maxHeight: .infinity, alignment: .bottom).modifier(Scrub(width: g.size.width, share: $share))
            }.accessibilityElement().accessibilityLabel("AI costs by day").accessibilityValue("\(dollars(r.total)) in all")
            HStack(spacing: 0) {
                if range == "week", n == 7 { ForEach(r.days, id: \.day) { Text(day($0.day, .dateTime.weekday(.abbreviated))).frame(maxWidth: .infinity) } }
                else { Text(day(r.days.first?.day ?? "", .dateTime.day().month())); Spacer(); Text("Today") }
            }.font(.system(size: 14)).foregroundStyle(p.muted)
        }.card(p.card, padding: 22)
    }
    private func second(_ i: Int?) -> String {
        if let i { return CostPart.order.compactMap { id in r.days[i].features[id].flatMap { $0 > 0 ? "\(CostPart.name(id)) \(dollars($0))" : nil } }.prefix(2).joined(separator: ", ") }
        guard let b = r.previous, b > 0.01 else { return "\(dollars(r.today)) today" }
        let c = Int(((r.total - b) / b * 100).rounded())
        return "\(dollars(r.today)) today, " + (abs(c) < 3 ? "about the same as before" : "\(abs(c))% \(c < 0 ? "less" : "more") than before")
    }
    private func day(_ s: String, _ f: Date.FormatStyle) -> String { (try? Date(s, strategy: Date.ISO8601FormatStyle(timeZone: .current).year().month().day()))?.formatted(f) ?? "" }
}

/// A named amount with its share as a bar.
private struct CostRow: View {
    let name, value, detail: String, share: Double, colour: Color
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 6) {
            HStack { Text(name).font(.system(size: 16, weight: .semibold)); Spacer(minLength: 6); Text(value).font(.system(size: 16, weight: .bold)).monospacedDigit() }
            GeometryReader { g in ZStack(alignment: .leading) { Capsule().fill(p.track); Capsule().fill(colour.gradient).frame(width: max(8, g.size.width * min(1, share))) } }.frame(height: 8)
            Text(detail).font(.system(size: 14)).foregroundStyle(p.muted)
        }.lineLimit(1).minimumScaleFactor(0.85).accessibilityElement(children: .combine)
    }
}

private struct CostCard<Rows: View>: View {
    let title: String
    @ViewBuilder let rows: Rows
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        VStack(alignment: .leading, spacing: 16) { Text(title).font(.system(size: 19, weight: .bold)); rows; Spacer(minLength: 0) }
            .frame(maxWidth: .infinity, minHeight: 268, alignment: .topLeading).card(Palette(scheme).card, padding: 22)
    }
}

private struct WhatFor: View {
    let r: CostReport
    var body: some View {
        CostCard(title: "What it was for") {
            ForEach(r.features.prefix(4)) { f in CostRow(name: CostPart.name(f.id), value: dollars(f.usd), detail: detail(f), share: f.usd / max(r.total, 0.0001), colour: CostPart.colour(f.id)) }
            if r.features.isEmpty { Text("Nothing yet.").font(.system(size: 16)).foregroundStyle(.secondary) }
        }
    }
    private func detail(_ f: CostReport.Part) -> String {
        guard f.id.hasSuffix("_talk"), f.seconds >= 60 else { return f.calls == 1 ? "1 time" : "\(f.calls) times" }
        return "\(f.calls) talks, \(dollars(f.usd / f.seconds * 60)) a minute"
    }
}

private struct WhatKind: View {
    let r: CostReport
    var body: some View {
        let all = max(r.kinds.values.reduce(0, +), 0.0001)
        CostCard(title: "What you pay for") {
            ForEach([("in_text", "Reading", "Instructions, tools and the talk so far"), ("out_audio", "Speaking", "The assistant’s voice"), ("out_text", "Thinking and writing", "Words and tool calls"), ("in_audio", "Listening", "Your voice")].sorted { (r.kinds[$0.0] ?? 0) > (r.kinds[$1.0] ?? 0) }, id: \.0) { k in
                CostRow(name: k.1, value: "\(Int(((r.kinds[k.0] ?? 0) / all * 100).rounded()))%", detail: k.2, share: (r.kinds[k.0] ?? 0) / all, colour: Color(hex: 0x5B6CF0))
            }
        }
    }
}

private struct OnTheMac: View {
    let r: CostReport
    var body: some View {
        let most = Double(max(r.local.map(\.tokens).max() ?? 1, 1))
        CostCard(title: "Free, on your Mac") {
            ForEach(r.local.prefix(4)) { m in CostRow(name: String(m.id.split(separator: "/").last ?? ""), value: "$0", detail: "\(m.calls) answers, \(m.tokens.formatted(.number.notation(.compactName))) tokens", share: Double(m.tokens) / most, colour: Color(hex: 0x1FA672)) }
            if r.local.isEmpty { Text("No local answers in this time.").font(.system(size: 16)).foregroundStyle(.secondary) }
        }
    }
}

extension HomeClient {
    func costs(_ range: String) async throws -> CostReport { try JSONDecoder().decode(CostReport.self, from: try await get("/api/costs", [URLQueryItem(name: "range", value: range)], timeout: 25)) }
}
extension HomeStore {
    func costReport(_ range: String) async throws -> CostReport {
        if demo { return Demo.costs(range) }
        guard let client else { throw HomeError.unreachable }
        return try await client.costs(range)
    }
}
extension Demo {
    static func costs(_ range: String) -> CostReport {
        let n = range == "week" ? 7 : 30, now = Date(), f = Date.ISO8601FormatStyle(timeZone: .current).year().month().day()
        let days: [CostReport.Day] = (0..<n).map { i in
            let k = Double((n - 1 - i) * 7 % 11), busy = (n - 1 - i) % 6 == 5 ? 0.0 : 1.0
            let x = ["ipad_talk": busy * (0.04 + 0.021 * k), "desk_talk": 0.02 + 0.008 * Double((i * 5) % 7), "chat": 0.006 + 0.002 * Double(i % 4), "voice_note": i % 3 == 0 ? 0.018 : 0]
            return .init(day: now.addingTimeInterval(Double(i - n + 1) * 86400).formatted(f), usd: x.values.reduce(0, +), features: x)
        }
        let total = days.reduce(0) { $0 + $1.usd }
        func part(_ id: String, _ calls: Int, _ s: Double) -> CostReport.Part { .init(id: id, usd: days.reduce(0) { $0 + ($1.features[id] ?? 0) }, calls: calls * n / 30, seconds: s * Double(n) / 30, tokens: 0, unpriced: 0) }
        return .init(total: total, today: days.last?.usd ?? 0, previous: total * 1.18, since: nil, unpriced: 0, days: days, features: [part("ipad_talk", 74, 4980), part("desk_talk", 61, 2900), part("chat", 410, 0), part("voice_note", 38, 0)].sorted { $0.usd > $1.usd }, models: [],
                     local: [.init(id: "gemma-4-e4b", usd: 0, calls: 212 * n / 30, seconds: 0, tokens: 640_000 * n / 30, unpriced: 0)], kinds: ["in_text": total * 0.74, "out_audio": total * 0.13, "out_text": total * 0.08, "in_audio": total * 0.05])
    }
}
