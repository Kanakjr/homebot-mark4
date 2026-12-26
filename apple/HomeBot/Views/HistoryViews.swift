import SwiftUI

private let amber = LinearGradient(colors: [Color(hex: 0xFFC46B), Color(hex: 0xFF8F4D)], startPoint: .leading, endPoint: .trailing)
private let violet = LinearGradient(colors: [Color(hex: 0x3F7BFF), Color(hex: 0x7A5CFF)], startPoint: .leading, endPoint: .trailing)
private let pink = LinearGradient(colors: [Color(hex: 0xE0428F), Color(hex: 0x7A5CFF)], startPoint: .leading, endPoint: .trailing)
private let ranges = [("day", "Day"), ("week", "Week"), ("month", "Month")]

private func text(_ at: Double, _ f: Date.FormatStyle) -> String { Date(timeIntervalSince1970: at).formatted(f) }
private func number(_ v: Double, _ digits: Int) -> String { v.formatted(.number.precision(.fractionLength(digits))) }
func money(_ v: Double, _ currency: String, _ digits: Int) -> String { v.formatted(.currency(code: currency).presentation(.narrow).precision(.fractionLength(digits))) }

/// Shows the report as last seen at once, keeps it fresh while on screen, and keeps the old one up while the next is on its way.
struct Loading<Report: Equatable, Content: View>: View {
    let id: String
    var every: Duration = .seconds(60)
    var failed = "The history didn’t load. Trying again."
    let source: Source<Report>
    @ViewBuilder let content: (Report) -> Content
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var report: Report?
    @State private var shown = ""
    @State private var problem: String?

    var body: some View {
        // What was kept of this very report shows from the first frame.
        let kept = shown == id ? nil : home.known(source), right = shown == id || kept != nil
        ZStack {
            if let r = kept ?? report { content(r).opacity(right ? 1 : 0.45).animation(.easeOut(duration: 0.15), value: right).onAppear { Speed.done(.page) } }
            else if let problem { Text(problem).font(.system(size: 16)).foregroundStyle(Palette(scheme).muted).multilineTextAlignment(.center).padding(30).frame(maxWidth: .infinity, maxHeight: .infinity) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task(id: "\(id)\(home.canLoad)\(home.demo)") {
            guard home.canLoad else { return }
            while !Task.isCancelled {
                var ok = false
                do {
                    let r = try await home.fetch(source)
                    guard !Task.isCancelled else { return }
                    report = r; shown = id; problem = nil; ok = true
                } catch {
                    if Task.isCancelled { return }
                    if shown != id { report = nil } // never show one period under another's name
                    problem = error as? HomeError == .server(404) ? "HomeBot needs its update before it can show this." : failed
                }
                try? await Task.sleep(for: ok ? every : .seconds(8)) // by what happened, not by what is on screen
            }
        }
    }
}

/// Lets a finger read a chart: a tap shows a value for two seconds, a sideways drag follows the finger.
struct Scrub: ViewModifier {
    let width: CGFloat
    @Binding var share: Double?
    @GestureState private var touch: SideDrag?
    func body(content: Content) -> some View {
        content.contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 8).updating($touch) { v, s, _ in s = SideDrag(s, v, width) })
            .simultaneousGesture(SpatialTapGesture().onEnded { t in
                let s = max(0, min(0.9999, t.location.x / width)); share = s
                Task { try? await Task.sleep(for: .seconds(2)); if share == s { share = nil } }
            })
            .onChange(of: touch) { _, t in share = t?.share.map { max(0, min(0.9999, $0)) } }
    }
}

// MARK: Today

struct NeedsChip: View {
    let open: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let d = scheme == .dark, n = home.needs
        Button(action: open) {
            HStack(spacing: 9) { Image(systemName: n.count == 1 ? n[0].symbol : "exclamationmark.circle.fill"); Text(n.count == 1 ? n[0].title : "\(n.count) things need you").lineLimit(1); Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)) }
                .font(.system(size: 15, weight: .bold)).foregroundStyle(Color(hex: d ? 0xFFDFA8 : 0x7A3200)).padding(.horizontal, 17).frame(height: 52).fixedSize()
                .background(Color(hex: d ? 0x4A2F12 : 0xFFEFD6), in: Capsule())
        }.buttonStyle(Press())
    }
}

struct TodayPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var ago = UserDefaults.standard.integer(forKey: "ago")
    @State private var date = Calendar.current.startOfDay(for: .now) // so the page turns over at midnight

    var body: some View {
        let p = Palette(scheme), day = Calendar.current.date(byAdding: .day, value: -ago, to: date) ?? date
        VStack(spacing: 14) {
            HStack {
                PageTitle(text: ago == 0 ? "Today" : ago == 1 ? "Yesterday" : day.formatted(.dateTime.weekday(.wide)))
                HStack(spacing: 2) {
                    step("chevron.left", "Day before", ago < 60) { ago += 1 }
                    Text(day.formatted(.dateTime.weekday(.abbreviated).day().month(.wide))).font(.system(size: 16, weight: .semibold)).fixedSize()
                    step("chevron.right", "Day after", ago > 0) { ago -= 1 }
                }.background(p.card, in: Capsule())
            }
            Loading(id: "day\(ago) \(date.timeIntervalSince1970)", source: home.daySource(ago: ago)) { r in
                if wide {
                    VStack(spacing: 14) { DayLanes(day: r, tall: true); HStack(spacing: 14) { NeedsCard(); if home.layout.hasTotals { UsualCard(day: r, today: ago == 0) }; LatestCard(day: r, most: 4) }.frame(height: 232) }
                } else {
                    ScrollView { VStack(spacing: 14) { DayLanes(day: r, tall: false); NeedsCard(); HStack(spacing: 14) { if home.layout.hasTotals { UsualCard(day: r, today: ago == 0) }; LatestCard(day: r, most: 7) }.frame(height: 300) }.padding(.bottom, 20) }.scrollIndicators(.hidden).scrollClipDisabled()
                }
            }
        }.frozen(home.frozen)
            .task { await home.loadNeeds() }
            .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: DispatchQueue.main)) { _ in date = Calendar.current.startOfDay(for: .now); ago = 0 }
    }
    private func step(_ symbol: String, _ name: String, _ on: Bool, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { Image(systemName: symbol).font(.system(size: 14, weight: .bold)).frame(width: 46, height: 46) }.buttonStyle(Press()).disabled(!on).opacity(on ? 1 : 0.3).accessibilityLabel(name)
    }
}

struct DayLanes: View {
    let day: DayReport
    let tall: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private let left: CGFloat = 132, right: CGFloat = 108

    var body: some View {
        let p = Palette(scheme), t = day.totals, has = home.layout, door = has.sensors["door"] != nil
        VStack(spacing: 0) {
            if !has.lamps.isEmpty { lane("Lamps", t.lampHours.map { $0 < 0.02 ? "Off" : DayReport.length($0 * 3600) }, "lamp.table", day.lamps, amber) }
            if door { lane("Door", t.door.map { $0 == 0 ? "Not opened" : $0 == 1 ? "Once" : "\(Int($0)) times" }, "door.left.hand.open", day.door, violet) }
            if has.has("music") { lane("Music", t.musicHours.map { $0 <= 0 ? "None" : DayReport.length($0 * 3600) }, "music.note", day.music, pink) }
            if has.purifier != nil { dust }
            if !has.hasDay { Text("Lamps, the door, music and the air show here once HomeBot has them.").font(.system(size: 16)).foregroundStyle(p.muted).padding(.vertical, 30) }
            if has.hasDay { HStack(spacing: 0) {
                Color.clear.frame(width: left, height: 1)
                HStack { ForEach(0..<5) { i in Text(["12 am", "6 am", "Noon", "6 pm", "12 am"][i]); if i < 4 { Spacer() } } }
                Color.clear.frame(width: right, height: 1)
            }.font(.system(size: 13)).foregroundStyle(p.muted).padding(.top, 10) }
        }.frame(maxWidth: .infinity).card(p.card, padding: 22)
    }
    private func x(_ at: Double, _ w: CGFloat) -> CGFloat { w * (at - day.start) / (day.end - day.start) }
    private func title(_ n: String, _ icon: String) -> some View {
        HStack(spacing: 11) { Image(systemName: icon).font(.system(size: 17)).frame(width: 24).foregroundStyle(Palette(scheme).muted); Text(n).font(.system(size: 16, weight: .semibold)); Spacer(minLength: 0) }.frame(width: left)
    }
    private func value(_ v: String?) -> some View { Text(v ?? "No reading").font(.system(size: 16, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8).monospacedDigit().frame(width: right, alignment: .trailing) }
    private func guides(_ g: GeometryProxy) -> some View {
        ForEach(1..<4) { i in Rectangle().fill(Palette(scheme).muted.opacity(0.22)).frame(width: 1).offset(x: g.size.width * CGFloat(i) / 4) }
    }
    private func lane(_ n: String, _ v: String?, _ icon: String, _ spans: [[Double]], _ fill: LinearGradient) -> some View {
        let p = Palette(scheme)
        return HStack(spacing: 0) {
            title(n, icon)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    guides(g)
                    // The part of the day that has happened; the rest is only hinted at.
                    RoundedRectangle(cornerRadius: 9, style: .continuous).fill(p.track.opacity(0.5)).frame(height: 30)
                    RoundedRectangle(cornerRadius: 9, style: .continuous).fill(p.track).frame(width: x(day.until, g.size.width), height: 30)
                    ForEach(spans, id: \.self) { s in
                        RoundedRectangle(cornerRadius: 6, style: .continuous).fill(fill).frame(width: max(7, x(s[1], g.size.width) - x(s[0], g.size.width)), height: 30).offset(x: min(x(s[0], g.size.width), g.size.width - 7))
                    }
                }.frame(maxHeight: .infinity)
            }
            value(v)
        }.frame(minHeight: 48, idealHeight: tall ? 70 : 60, maxHeight: tall ? 84 : 60)
            .accessibilityElement(children: .ignore).accessibilityLabel(n).accessibilityValue(v ?? "No reading")
    }
    private var dust: some View {
        let known = day.dust.compactMap { $0 }, top = max(10, (known.max() ?? 0) * 1.15)
        return HStack(spacing: 0) {
            title("Fine dust", "aqi.low")
            GeometryReader { g in
                let w = x(day.until, g.size.width)
                ZStack(alignment: .leading) {
                    guides(g)
                    GapLine(values: day.dust, low: 0, high: top, fill: true).fill(printGreen.opacity(0.28)).frame(width: w)
                    GapLine(values: day.dust, low: 0, high: top).stroke(printGreen, style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round)).frame(width: w)
                }
            }
            value(day.totals.dust.map { "\(dustWord($0).dust.capitalized), \(Int($0.rounded()))" })
        }.frame(minHeight: 80, idealHeight: tall ? 140 : 100, maxHeight: tall ? 170 : 100).padding(.top, 8)
            .accessibilityElement(children: .ignore).accessibilityLabel("Fine dust").accessibilityValue(day.totals.dust.map { "Average \(Int($0.rounded()))" } ?? "No reading")
    }
}

/// A smooth line that breaks where nothing was recorded.
struct GapLine: Shape {
    let values: [Double?], low, high: Double
    var fill = false
    func path(in r: CGRect) -> Path {
        var p = Path(), run: [CGPoint] = []
        func close() {
            defer { run = [] }
            guard let first = run.first, let last = run.last else { return }
            p.move(to: first)
            if run.count == 1 { p.addLine(to: CGPoint(x: first.x + 1, y: first.y)) }
            for (a, b) in zip(run, run.dropFirst()) { let m = (a.x + b.x) / 2; p.addCurve(to: b, control1: CGPoint(x: m, y: a.y), control2: CGPoint(x: m, y: b.y)) }
            if fill { p.addLine(to: CGPoint(x: last.x, y: r.height)); p.addLine(to: CGPoint(x: first.x, y: r.height)); p.closeSubpath() }
        }
        for (i, v) in values.enumerated() {
            guard let v else { close(); continue }
            run.append(CGPoint(x: r.width * CGFloat(i) / CGFloat(max(1, values.count - 1)), y: r.height * (1 - max(0, min(1, (v - low) / (high - low))))))
        }
        close()
        return p
    }
}

struct NeedsCard: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), n = home.needs
        VStack(alignment: .leading, spacing: 12) {
            Text(n.isEmpty ? "Nothing needs you" : "Needs you").font(.system(size: 17, weight: .bold))
            if n.isEmpty { Text(home.layout.purifier != nil && home.layout.sensors["door"] != nil && home.layout.has("printer") ? "Filters, sensors, the door, the printer and the backup are all fine." : "Everything HomeBot watches is fine.").font(.system(size: 15)).foregroundStyle(p.muted) }
            ForEach(n.prefix(n.count > 3 ? 2 : 3)) { i in
                HStack(alignment: .top, spacing: 13) {
                    Image(systemName: i.symbol).font(.system(size: 18, weight: .semibold)).foregroundStyle(.white).frame(width: 42, height: 42).background(amber, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(i.title).font(.system(size: 16, weight: .semibold)).minimumScaleFactor(0.85)
                        if n.count < 3 { Text(i.detail).font(.system(size: 14)).foregroundStyle(p.dark ? p.muted : Color(hex: 0x6A4A2C)) }
                    }.frame(minHeight: n.count < 3 ? nil : 42)
                }.accessibilityElement(children: .combine).accessibilityHint(i.detail)
            }
            if n.count > 3 { Text("and \(n.count - 2) more: \(n.dropFirst(2).map(\.title).joined(separator: ", "))").font(.system(size: 14)).foregroundStyle(p.muted).lineLimit(3) }
            Spacer(minLength: 0)
        }.frame(maxWidth: .infinity, alignment: .leading)
            .card(p.dark || n.isEmpty ? AnyShapeStyle(p.card) : AnyShapeStyle(LinearGradient(colors: [Color(hex: 0xFFF3DF), Color(hex: 0xFFE2BE)], startPoint: .topLeading, endPoint: .bottomTrailing)))
    }
}

struct UsualCard: View {
    let day: DayReport
    let today: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), t = day.totals, u = day.usual, has = home.layout
        VStack(alignment: .leading, spacing: 0) {
            HStack { Text(today ? "So far today" : "Against a usual day").font(.system(size: 17, weight: .bold)); Spacer(); Text(today ? "Usual by now" : "Usual").font(.system(size: 14)).foregroundStyle(p.muted) }.lineLimit(1).padding(.bottom, 6)
            if !has.plugs.isEmpty { row("Electricity", t.units.map { "\(number($0, 1)) units" }, u.units.map { number($0, 1) }) }
            if has.purifier != nil { row("Fine dust", t.dust.map { number($0, 0) }, u.dust.map { number($0, 0) }) }
            if has.sensors["door"] != nil { row("Door opened", t.door.map { number($0, 0) }, u.door.map { number($0, 0) }) }
            if !has.lamps.isEmpty { row("Lamps on", t.lampHours.map { "\(number($0, 1)) h" }, u.lampHours.map { number($0, 1) }) }
        }.frame(maxHeight: .infinity, alignment: .top).card(p.card)
    }
    private func row(_ n: String, _ v: String?, _ usual: String?) -> some View {
        let p = Palette(scheme)
        return HStack { Text(n).foregroundStyle(p.muted); Spacer(minLength: 4); Text(v ?? "–").fontWeight(.bold); Text(usual ?? "–").foregroundStyle(p.muted).frame(width: 46, alignment: .trailing) }
            .font(.system(size: 16)).lineLimit(1).monospacedDigit().frame(maxHeight: .infinity).accessibilityElement(children: .ignore).accessibilityLabel(n).accessibilityValue("\(v ?? "No reading")\(usual.map { ", usually \($0)" } ?? "")")
    }
}

struct LatestCard: View {
    let day: DayReport
    let most: Int
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), e = day.events.prefix(most)
        VStack(alignment: .leading, spacing: 0) {
            Text("Latest").font(.system(size: 17, weight: .bold)).padding(.bottom, 6)
            if e.isEmpty { Text("Nothing yet.").font(.system(size: 15)).foregroundStyle(p.muted) }
            ForEach(e) { i in
                HStack(spacing: 10) { Text(text(i.at, .dateTime.hour().minute())).foregroundStyle(p.muted).frame(width: 76, alignment: .leading); Text(i.text).fontWeight(.semibold).minimumScaleFactor(0.8); Spacer(minLength: 0) }
                    .font(.system(size: 15)).lineLimit(1).monospacedDigit().frame(maxHeight: 40).accessibilityElement(children: .combine)
            }
            Spacer(minLength: 0)
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card)
    }
}

// MARK: Air

struct AirPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    var body: some View {
        VStack(spacing: 14) {
            PageTitle(text: "Air")
            PurifierCard(wide: wide)
            AirHistory(wide: wide)
        }.frozen(home.frozen)
    }
}

/// A band across the page: the reading, what it means, and the controls, side by side.
struct PurifierCard: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), a = home.purifier, on = a?.state == "on", dust = a?.number("pm25")
        VStack(spacing: 16) {
            HStack(spacing: 0) {
                AirDial(size: wide ? 136 : 128)
                Spacer(minLength: 16)
                AirFact(name: "Fine dust", value: dust.map { "\(Int($0.rounded())), \(dustWord($0).dust)" } ?? "No reading", size: 26).fixedSize()
                Spacer(minLength: 16)
                AirFact(name: "Filter", value: filterText(home), warn: home.filterNeedsReplacing, size: 26).fixedSize()
                Spacer(minLength: 16)
                if wide { VStack(spacing: 20) { power(a, on); AirModes() }.frame(width: 320) } else { power(a, on).frame(width: 210) }
            }
            if !wide { AirModes() }
        }.fixedSize(horizontal: false, vertical: true).foregroundStyle(p.airInk).card(p.air, padding: 20)
    }
    private func power(_ a: Entity?, _ on: Bool) -> some View {
        let p = Palette(scheme)
        return HStack {
            VStack(alignment: .leading, spacing: 1) { Text("Air purifier").font(.system(size: 17, weight: .bold)); Text(a?.isAvailable != true ? "No answer" : on ? "On" : "Off").font(.system(size: 15)).foregroundStyle(p.airMuted) }
            Spacer(minLength: 8)
            BigSwitch(on: on, tint: p.dark ? Color(hex: 0x3F8CFF) : Color(hex: 0x0B3F86), off: .white.opacity(0.25)) { home.setAir(on: !on) }.accessibilityLabel("Air purifier").disabled(a?.isAvailable != true)
        }
    }
}

struct AirHistory: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var metric = "dust"
    @State private var range = "week"
    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            HStack(spacing: 14) {
                Segments(options: [("dust", "Fine dust"), ("temperature", "Temperature"), ("humidity", "Humidity")], selected: metric, track: p.track, ink: p.ink) { metric = $0 }
                Segments(options: ranges, selected: range, track: p.track, ink: p.ink) { range = $0 }.frame(width: 214)
            }
            Loading(id: metric + range, source: home.airSource(metric, range)) { AirChart(r: $0, beside: wide) }
        }.card(p.card, padding: 22)
    }
}

struct AirChart: View {
    let r: AirReport
    var beside = false // the usual day next to the chart, not under it
    @Environment(\.colorScheme) private var scheme
    @State private var share: Double?

    private var start: Double { r.points.first?.at ?? 0 }
    private var unit: String { ["temperature": "°", "humidity": "%"][r.metric] ?? "" }
    private func show(_ v: Double) -> String { number(v, r.metric == "temperature" ? 1 : 0) + unit }
    private var limits: (Double, Double) {
        let top = r.highest?.value ?? 1, low = r.lowest?.value ?? 0
        if r.metric == "dust" { return (0, max(36, top * 1.15)) }
        let room = max(r.metric == "temperature" ? 0.6 : 4, (top - low) * 0.15)
        return (low - room, top + room)
    }
    private var picked: AirReport.Point? {
        guard let share else { return nil }
        let at = start + share * (r.end - start)
        return r.points.last { $0.at <= at }.flatMap { at - $0.at < 6 * 3600 + 1 && at < Date().timeIntervalSince1970 + 60 ? $0 : nil }
    }

    var body: some View {
        if beside { HStack(spacing: 24) { chart; if known { Divider().opacity(0.6); usual.frame(width: 232) } } }
        else { VStack(spacing: 12) { chart; if known { Divider().opacity(0.6); usual } } }
    }
    private var known: Bool { r.typical.allSatisfy { $0 != nil } }

    private var chart: some View {
        let p = Palette(scheme), (low, high) = limits
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                if let k = picked {
                    Text(k.value.map(show) ?? "–").font(.system(size: 40, weight: .bold)).tracking(-1)
                    Text(text(k.at, r.range == "day" ? .dateTime.hour().minute() : .dateTime.weekday(.wide).day().month().hour())).font(.system(size: 16)).foregroundStyle(p.muted)
                } else {
                    Text(r.average.map(show) ?? "–").font(.system(size: 40, weight: .bold)).tracking(-1)
                    Text(r.metric == "dust" ? "average, \(r.average.map { dustWord($0).dust } ?? "no readings")" : "average").font(.system(size: 16)).foregroundStyle(p.muted)
                }
                Spacer(minLength: 8)
                if let h = r.highest, let l = r.lowest {
                    let when = text(h.at, r.range == "day" ? .dateTime.hour() : r.range == "week" ? .dateTime.weekday(.wide) : .dateTime.day().month())
                    Text(r.metric == "dust" ? "Highest \(show(h.value)), \(r.range == "day" ? "at" : "on") \(when)" : "\(show(l.value)) to \(show(h.value))").font(.system(size: 15)).foregroundStyle(p.muted)
                }
            }.lineLimit(1).monospacedDigit()

            GeometryReader { g in
                let w = g.size.width * ((r.points.last?.at ?? start) - start) / max(1, r.end - start)
                let y = { (v: Double) in g.size.height * (1 - (v - low) / (high - low)) }
                ZStack(alignment: .topLeading) {
                    ForEach(Array(ticks.dropFirst().enumerated()), id: \.offset) { _, t in Rectangle().fill(p.muted.opacity(0.16)).frame(width: 1).offset(x: g.size.width * (t.0 - start) / (r.end - start)) }
                    if r.metric == "dust" {
                        ForEach([(30.0, "Fair above 30"), (60, "High above 60")].filter { $0.0 < high }, id: \.0) { v, name in
                            Rectangle().fill(p.warn.opacity(0.5)).frame(height: 1.5).offset(y: y(v))
                            Text(name).font(.system(size: 13, weight: .semibold)).foregroundStyle(p.warn).frame(maxWidth: .infinity, alignment: .trailing).offset(y: y(v) - 20)
                        }
                    }
                    if r.metric == "dust" { GapLine(values: r.points.map(\.value), low: low, high: high, fill: true).fill(LinearGradient(colors: [Color(hex: 0x2C9BE0, 0.42), Color(hex: 0x2C9BE0, 0.03)], startPoint: .top, endPoint: .bottom)).frame(width: w) } // shading needs a true zero
                    GapLine(values: r.points.map(\.value), low: low, high: high).stroke(LinearGradient(colors: [Color(hex: 0x3F8CFF), Color(hex: 0x22B8B0)], startPoint: .leading, endPoint: .trailing), style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round)).frame(width: w)
                    if let k = picked, let v = k.value {
                        Circle().fill(p.accent).overlay(Circle().strokeBorder(.white, lineWidth: 3)).frame(width: 18, height: 18).offset(x: g.size.width * (k.at - start) / (r.end - start) - 9, y: y(v) - 9)
                    }
                }.modifier(Scrub(width: g.size.width, share: $share))
            }.accessibilityElement().accessibilityLabel("Chart").accessibilityValue("Average \(r.average.map(show) ?? "unknown"), highest \(r.highest.map { show($0.value) } ?? "unknown")")

            GeometryReader { g in
                let each = g.size.width / CGFloat(max(1, ticks.count))
                ForEach(Array(ticks.enumerated()), id: \.offset) { _, t in
                    Text(t.1).lineLimit(1).fixedSize().frame(width: r.range == "week" ? each : nil).offset(x: g.size.width * (t.0 - start) / (r.end - start))
                }
            }.font(.system(size: 14)).foregroundStyle(p.muted).frame(height: 18)
        }
    }

    private var usual: some View {
        let p = Palette(scheme), v = r.typical.compactMap { $0 }, top = v.max() ?? 1, least = v.min() ?? 0, base = r.metric == "dust" ? 0 : least - (top - least) * 0.4 - 0.01
        let words = VStack(alignment: .leading, spacing: 4) {
            Text(r.peakText ?? "A usual day").font(.system(size: 17, weight: .bold))
            Text(r.peakText == nil ? "\(show(least)) to \(show(top)), from the last two weeks" : "A usual day, from the last two weeks").font(.system(size: 14)).foregroundStyle(p.muted)
        }.fixedSize(horizontal: false, vertical: true)
        let bars = VStack(spacing: 5) {
            GeometryReader { g in
                HStack(alignment: .bottom, spacing: beside ? 3 : 4) {
                    ForEach(v.indices, id: \.self) { i in RoundedRectangle(cornerRadius: 3).fill(r.peakHour.map { abs($0 - i) <= 1 } == true ? p.barNow : p.bars).frame(height: max(3, g.size.height * (v[i] - base) / max(top - base, 0.001))) }
                }.frame(maxHeight: .infinity, alignment: .bottom)
            }
            HStack { Text("12 am"); Spacer(); Text("Noon"); Spacer(); Text("11 pm") }.font(.system(size: 13)).foregroundStyle(p.muted)
        }.accessibilityHidden(true)
        return Group {
            if beside { VStack(alignment: .leading, spacing: 18) { words; bars } }
            else { HStack(alignment: .bottom, spacing: 24) { words.frame(width: 220, alignment: .leading); bars.frame(height: 82) } }
        }
    }

    /// Where the labels go, and what they say.
    private var ticks: [(Double, String)] {
        switch r.range {
        case "day": return stride(from: start, to: r.end - 3600, by: 4 * 3600).map { ($0, text($0, .dateTime.hour())) }
        case "week": return stride(from: start, to: r.end, by: 86400).map { ($0, text($0, .dateTime.weekday(.abbreviated))) }
        default: return stride(from: start, to: r.end - 2 * 86400, by: 5 * 86400).map { ($0, text($0, .dateTime.day().month(.abbreviated))) }
        }
    }
}

// MARK: Power

struct PowerPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @State private var range = "week"
    var body: some View {
        VStack(spacing: 14) {
            PageTitle(text: "Power")
            Loading(id: "energy" + range, source: home.energySource(range)) { r in
                VStack(spacing: 14) {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14), count: wide ? min(4, (r.cost == nil ? 1 : 2) + home.layout.plugs.count) : 2), spacing: 14) {
                        PowerTile(name: "Right now", value: home.totalWatts.map { number($0, 0) } ?? "–", unit: "W", note: home.layout.plugNames)
                        if let cost = r.cost, let rate = r.rate, let c = r.currency { PowerTile(name: "Cost", value: money(cost, c, 0), unit: "", note: "at \(money(rate, c, 2)) a unit") }
                        ForEach(home.layout.plugs) { plug($0, r) }
                    }
                    EnergyChart(r: r, range: $range)
                }
            }
        }.frozen(home.frozen)
    }
    private func plug(_ x: HomeLayout.Plug, _ r: EnergyReport) -> some View {
        PowerTile(name: x.name, value: number(r.plugs[x.entity] ?? 0, 1), unit: "units", note: home.watts(x.entity).map { "\(number($0, 0)) W now" } ?? "No answer now", share: (r.plugs[x.entity] ?? 0) / max(r.units, 0.001), locked: x.protected)
    }
}

private func periodWords(_ range: String) -> String { ["day": "in the last 24 hours", "week": "in the last 7 days", "month": "in the last 30 days"][range] ?? "" }

struct EnergyChart: View {
    let r: EnergyReport
    @Binding var range: String
    @Environment(\.colorScheme) private var scheme
    @State private var share: Double?

    var body: some View {
        let p = Palette(scheme), n = r.buckets.count, day = r.range == "day"
        let top = max(r.buckets.flatMap { [$0.units ?? 0, $0.previous ?? 0] }.max() ?? 0, 0.001)
        let picked = share.map { min(n - 1, Int($0 * Double(n))) }
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    if let i = picked {
                        let b = r.buckets[i]
                        head(b.units.map { number(day ? b.watts ?? 0 : $0, day ? 0 : 2) } ?? "–", day ? "watts" : "units")
                        Text(text(b.start, day ? .dateTime.weekday(.wide).hour() : .dateTime.weekday(.wide).day().month())).font(.system(size: 16, weight: .semibold)).foregroundStyle(p.muted)
                    } else {
                        head(number(r.units, 1), "units \(periodWords(r.range))")
                        if let c = r.comparison { Text(c.text).font(.system(size: 16, weight: .semibold)).foregroundStyle(c.less ? p.ok : p.warn) }
                        else { Text("Not enough history to compare yet").font(.system(size: 16)).foregroundStyle(p.muted) }
                    }
                }.lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 8)
                Segments(options: ranges, selected: range, track: p.track, ink: p.ink) { range = $0; share = nil }.frame(width: 220)
            }
            GeometryReader { g in
                let h = g.size.height - 24, slot = g.size.width / CGFloat(max(1, n)), few = n <= 7
                HStack(alignment: .bottom, spacing: 0) {
                    ForEach(Array(r.buckets.enumerated()), id: \.offset) { i, b in
                        HStack(alignment: .bottom, spacing: few ? 5 : 0) {
                            if few { RoundedRectangle(cornerRadius: 7, style: .continuous).fill(p.muted.opacity(0.22)).frame(width: 16, height: h * (b.previous ?? 0) / top) }
                            VStack(spacing: 5) {
                                if few, let u = b.units { Text(number(u, 1)).font(.system(size: 14, weight: .bold)).monospacedDigit().fixedSize() }
                                RoundedRectangle(cornerRadius: few ? 10 : 4, style: .continuous).fill(i == n - 1 ? p.barNow : p.bars).frame(height: b.units.map { max(3, h * $0 / top) } ?? 0)
                            }.frame(maxWidth: 64)
                        }.padding(.horizontal, few ? 9 : slot * 0.13).frame(width: slot).opacity(picked == nil || picked == i ? 1 : 0.4)
                    }
                }.frame(maxHeight: .infinity, alignment: .bottom).modifier(Scrub(width: g.size.width, share: $share))
            }.accessibilityElement().accessibilityLabel("Electricity \(periodWords(r.range))").accessibilityValue("\(number(r.units, 1)) units")
            HStack(spacing: 0) {
                if r.range == "week" { ForEach(r.buckets, id: \.start) { Text(text($0.start, .dateTime.weekday(.abbreviated))).frame(maxWidth: .infinity) } }
                else { Text(day ? "24 hours ago" : text(r.buckets.first?.start ?? 0, .dateTime.day().month())); Spacer(); Text(day ? "Now" : "Today") }
            }.font(.system(size: 14)).foregroundStyle(p.muted)
            if r.range == "week", r.buckets.contains(where: { $0.previous != nil }) { HStack(spacing: 7) { Capsule().fill(p.muted.opacity(0.35)).frame(width: 16, height: 8); Text("Same day, week before") }.font(.system(size: 14)).foregroundStyle(p.muted) }
        }.card(p.card, padding: 22)
    }
    private func head(_ v: String, _ unit: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) { Text(v).font(.system(size: 50, weight: .bold)).tracking(-1.5).monospacedDigit().fixedSize(); Text(unit).font(.system(size: 17)).foregroundStyle(Palette(scheme).muted) }
    }
}

struct PowerTile: View {
    let name: String, value: String, unit: String, note: String
    var share: Double? // of all the electricity; only plugs have one
    var locked = false
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 6) {
            HStack { Text(name).font(.system(size: 16, weight: .semibold)); Spacer(minLength: 4); if locked { Image(systemName: "lock").font(.system(size: 13)).foregroundStyle(p.muted) } }
            HStack(alignment: .firstTextBaseline, spacing: 5) { Text(value).font(.system(size: 34, weight: .bold)).tracking(-0.8).monospacedDigit(); Text(unit).font(.system(size: 15)).foregroundStyle(p.muted) }
            HStack(spacing: 10) {
                Text(note).font(.system(size: 14)).foregroundStyle(p.muted).fixedSize()
                if let share { GeometryReader { g in ZStack(alignment: .leading) { Capsule().fill(p.track); Capsule().fill(p.selection).frame(width: max(8, g.size.width * min(1, share))) } }.frame(height: 8) }
            }.frame(height: 18)
        }.lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).card(p.card)
            .accessibilityElement(children: .ignore).accessibilityLabel(name).accessibilityValue("\(value) \(unit), \(note)").accessibilityHint(locked ? "Locked on" : "")
    }
}
