import SwiftUI

/// Everything behind the home: its devices, the server, the network, and what the days were like.
struct SystemPage: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var costs = UserDefaults.standard.bool(forKey: "costs") // `-costs YES` opens there
    @State private var tab = UserDefaults.standard.string(forKey: "tab") ?? "devices"
    var body: some View {
        let p = Palette(scheme)
        if costs { CostsPage { costs = false; tab = "insights" } } else {
            GeometryReader { g in
                let wide = g.size.width > 800
                VStack(spacing: 14) {
                    if g.size.width > 640 { HStack(spacing: 14) { PageTitle(text: "System"); tabs(p).frame(width: 440) } }
                    else { VStack(spacing: 8) { PageTitle(text: "System"); tabs(p) } }
                    ScrollView {
                        Group {
                            switch tab {
                            case "server": Loading(id: "server", every: .seconds(20), failed: "The server didn’t answer. Trying again.", load: { try await home.serverReport() }) { ServerTab(r: $0, wide: wide) }
                            case "network": NetworkTab(wide: wide)
                            case "insights": InsightsTab(wide: wide) { costs = true }
                            default: DevicesTab()
                            }
                        }.padding(.bottom, 20)
                    }.scrollIndicators(.hidden).scrollClipDisabled().scrollBounceBehavior(.basedOnSize).id(tab)
                }
            }.frozen(home.frozen)
        }
    }
    private func tabs(_ p: Palette) -> some View {
        Segments(options: [("devices", "Devices"), ("server", "Server"), ("network", "Network"), ("insights", "Insights")], selected: tab, track: p.track, ink: p.ink) { tab = $0 }
    }
}

// MARK: Parts

private struct Tile: View {
    let name, value: String, unit: String, note: String, warn: Bool
    init(_ name: String, _ value: String, _ unit: String = "", note: String, warn: Bool = false) { self.name = name; self.value = value; self.unit = unit; self.note = note; self.warn = warn }
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 6) {
            Text(name).font(.system(size: 16, weight: .semibold))
            HStack(alignment: .firstTextBaseline, spacing: 6) { Text(value).font(.system(size: 34, weight: .bold)).tracking(-0.8).monospacedDigit(); Text(unit).font(.system(size: 15)).foregroundStyle(p.muted) }
            Text(note).font(.system(size: 14, weight: warn ? .semibold : .regular)).foregroundStyle(warn ? p.warn : p.muted)
        }.lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity, alignment: .leading).card(p.card).accessibilityElement(children: .combine)
    }
}
private struct Tiles<Content: View>: View {
    let count: Int
    @ViewBuilder let content: Content
    var body: some View { LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14), count: count), spacing: 14) { content } }
}
/// A card with a heading, as wide as it may be.
private struct Box<Content: View>: View {
    let title: String
    var note = ""
    @ViewBuilder let content: Content
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) { Text(title).font(.system(size: 17, weight: .bold)).accessibilityAddTraits(.isHeader); Spacer(minLength: 6); Text(note).font(.system(size: 14)).foregroundStyle(p.muted) }
            content
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card)
    }
}
private struct Plain: View {
    let text: String
    @Environment(\.colorScheme) private var scheme
    var body: some View { Text(text).font(.system(size: 15)).foregroundStyle(Palette(scheme).muted).frame(maxWidth: .infinity, minHeight: 60) }
}
private struct Badge: View {
    let symbol: String, colour: Color
    @Environment(\.colorScheme) private var scheme
    var body: some View { Image(systemName: symbol).font(.system(size: 17)).foregroundStyle(colour).frame(width: 40, height: 40).background(Palette(scheme).track, in: RoundedRectangle(cornerRadius: 13, style: .continuous)) }
}
private func bad(_ p: Palette) -> Color { Color(hex: p.dark ? 0xFF8F96 : 0xBE2837) }
private let two = [GridItem(.adaptive(minimum: 300), spacing: 28, alignment: .top)]

// MARK: Devices

private struct DevicesTab: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var asking = false
    var body: some View {
        VStack(spacing: 14) {
            Attention()
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 330), spacing: 28)], spacing: 6) { ForEach(Array(rows.enumerated()), id: \.offset) { StatusRow(symbol: $1.0, name: $1.1, value: $1.2) } }.card(Palette(scheme).card)
            Button(home.demo ? "Leave the sample home" : "Disconnect this iPad") { if home.demo { home.leaveDemo() } else { asking = true } }.font(.system(size: 16, weight: .semibold)).frame(minHeight: 44)
        }
        .confirmationDialog("Disconnect this iPad?", isPresented: $asking) { Button("Disconnect", role: .destructive) { home.forget() } } message: { Text("The address and key are removed from this iPad. You can enter them again.") }
    }
    /// Only what this home has.
    private var rows: [(String, String, String)] {
        let has = home.layout
        func name(_ id: String, _ plain: String) -> String { home.entities[id]?.name ?? plain }
        var r = has.lamps.map { l in (l.symbol, "\(l.name) lamp", home.state(l).map { !$0.on ? "Off" : l.dims ? "\($0.percent)%" : "On" } ?? "No answer") }
        if has.purifier != nil { r.append(("wind", "Air purifier", home.purifier?.isAvailable == true ? (home.purifier?.state == "on" ? "On" : "Off") : "No answer")) }
        if has.has("printer") { r.append(("cube.transparent", "3D printer", home.printerText)) }
        if has.sensors["door"] != nil { r.append(("door.left.hand.closed", "Door", home.doorText)) }
        if let id = has.sensors["motion"] { r.append(("figure.walk.motion", name(id, "Motion sensor"), home.entities[id]?.isAvailable == true ? "Working" : "No reading")) }
        if has.sensors["temperature"] != nil { r.append(("thermometer.medium", "Room sensor", home.roomSensorText)) }
        for x in has.plugs {
            let on = home.entities[x.entity].map { $0.isAvailable ? ($0.state == "on" ? "On" : "Off") : "No answer" } ?? "No answer"
            r.append(("powerplug", "\(x.name) plug", home.watts(x.entity).map { "\(Int($0.rounded())) W" + (x.protected ? ", locked on" : "") } ?? on))
        }
        if has.has("monitor") { r.append(("display", "Monitor", home.monitorText)) }
        return r.isEmpty ? [("house", "No devices yet", "Set them up in HomeBot")] : r
    }
}

/// What HomeBot's own check found, worst first. A tap says what to do about it.
private struct Attention: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var all = false
    @State private var open: String?
    var body: some View {
        let p = Palette(scheme)
        Group {
            if let c = home.homeCheck, c.wanted != false {
                if c.state != "ok" || c.findings.isEmpty {
                    HStack(spacing: 12) { Badge(symbol: c.state == "ok" ? "checkmark" : "questionmark", colour: c.state == "ok" ? p.ok : p.muted); Text(c.state == "ok" ? "Nothing needs attention" : c.message ?? "Could not check the home just now.").font(.system(size: 15, weight: .semibold)); Spacer(minLength: 0) }.card(p.card)
                } else {
                    let found = c.worstFirst
                    Box(title: "Needs attention", note: found.count == 1 ? "1 thing" : "\(found.count) things") {
                        LazyVGrid(columns: two, spacing: 8) { ForEach(found.prefix(all ? 99 : 4)) { row($0, p) } }
                        if found.count > 4 { Button(all ? "Show fewer" : "Show \(found.count - 4) more") { all.toggle() }.font(.system(size: 14, weight: .bold)).foregroundStyle(p.accent).frame(minHeight: 44).buttonStyle(Press()) }
                    }
                }
            }
        }.task { await home.loadCheck() }.animation(.easeOut(duration: 0.2), value: open).animation(.easeOut(duration: 0.2), value: all)
    }
    private func row(_ f: HomeCheck.Finding, _ p: Palette) -> some View {
        Button { open = open == f.id ? nil : f.id } label: {
            HStack(alignment: .top, spacing: 12) {
                Badge(symbol: "exclamationmark.triangle", colour: f.level > 1 ? bad(p) : p.warn)
                VStack(alignment: .leading, spacing: 1) {
                    Text(f.title).font(.system(size: 15, weight: .semibold))
                    Text(f.meaning).font(.system(size: 14)).foregroundStyle(p.muted).lineLimit(open == f.id ? nil : 1)
                    if open == f.id, !f.step.isEmpty { Text(f.step).font(.system(size: 14)).padding(.horizontal, 12).padding(.vertical, 8).background(p.track, in: RoundedRectangle(cornerRadius: 12, style: .continuous)).padding(.top, 5) }
                }.multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }.frame(minHeight: 46).contentShape(Rectangle())
        }.buttonStyle(Press()).accessibilityElement(children: .combine)
    }
}

// MARK: Server

private struct ServerTab: View {
    let r: ServerReport, wide: Bool
    @Environment(\.colorScheme) private var scheme
    @State private var off = false
    var body: some View {
        let p = Palette(scheme), on = r.containers.filter { $0.state != .off }, stopped = r.containers.filter { $0.state == .off }, sick = on.filter { $0.state == .bad }.count
        let late = r.backups.filter(\.late).count, newest = r.backups.compactMap(\.at).max(), words = ago(newest).split(separator: " ")
        let tunnel = r.containers.first { ($0.name + $0.image).contains("cloudflared") }
        VStack(spacing: 14) {
            Tiles(count: 3) {
                Tile("Containers", "\(on.count)", "running", note: sick > 0 ? "\(sick) in trouble" : stopped.isEmpty ? "All of them" : "\(stopped.count) stopped", warn: sick > 0)
                Tile("Tunnel", "\(r.routes.count)", r.routes.count == 1 ? "address" : "addresses", note: r.routes.isEmpty ? "Not set up" : tunnel == nil ? "Reachable from outside" : tunnel?.state == .ok ? "Connected" : "The tunnel is down", warn: tunnel.map { $0.state != .ok } ?? false)
                Tile("Last backup", newest == nil ? "None" : words.count == 3 ? "\(words[0]) \(words[1])" : "Now", words.count == 3 ? "ago" : "", note: r.backups.isEmpty ? "Not set up" : late == 0 ? "All on time" : "\(late) of \(r.backups.count) late", warn: late > 0)
            }
            let list = Box(title: "Containers") {
                if r.containers.isEmpty { Plain(text: "No containers on this server.") }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: 26)], spacing: 0) { ForEach(on + (off ? stopped : [])) { row($0, p) } }
                if !stopped.isEmpty { Button("\(off ? "Hide" : "Show") \(stopped.count) stopped") { off.toggle() }.font(.system(size: 14, weight: .bold)).foregroundStyle(p.accent).frame(minHeight: 44).buttonStyle(Press()) }
            }
            let side = VStack(spacing: 14) {
                Box(title: "Backups") {
                    if r.backups.isEmpty { Plain(text: "No backups are set up.") }
                    ForEach(r.backups) { b in
                        HStack(spacing: 12) {
                            Badge(symbol: b.late ? "exclamationmark.triangle" : "checkmark", colour: b.late ? p.warn : p.ok)
                            VStack(alignment: .leading, spacing: 1) { Text(b.name).font(.system(size: 15, weight: .semibold)); Text(ago(b.at) + (b.late ? ", late" : "")).font(.system(size: 14, weight: b.late ? .semibold : .regular)).foregroundStyle(b.late ? p.warn : p.muted) }
                            Spacer(minLength: 4)
                            Text(b.size).font(.system(size: 15)).monospacedDigit().foregroundStyle(p.muted)
                        }.lineLimit(1).minimumScaleFactor(0.8).frame(minHeight: 50).accessibilityElement(children: .combine)
                    }
                }
                Box(title: "Tunnel") {
                    if r.routes.isEmpty { Plain(text: "No addresses are open to the internet.") }
                    ForEach(r.routes) { t in
                        HStack(spacing: 10) { Text(t.hostname).font(.system(size: 15, weight: .semibold)).layoutPriority(1); Spacer(minLength: 4); Text(t.target).font(.system(size: 14)).foregroundStyle(p.muted) }
                            .lineLimit(1).truncationMode(.middle).frame(minHeight: 36).accessibilityElement(children: .combine)
                    }
                }
            }
            if wide { HStack(alignment: .top, spacing: 14) { list; side.frame(width: 390) } } else { list; side }
        }
    }
    private func row(_ c: Container, _ p: Palette) -> some View {
        HStack(spacing: 11) {
            Circle().fill(c.state == .ok ? p.ok : c.state == .bad ? bad(p) : p.muted.opacity(0.4)).frame(width: 10, height: 10)
            Text(c.title).font(.system(size: 15, weight: .semibold)); Spacer(minLength: 4)
            Text(c.words).font(.system(size: 14, weight: c.state == .bad ? .semibold : .regular)).monospacedDigit().foregroundStyle(c.state == .bad ? bad(p) : p.muted).layoutPriority(1)
        }.lineLimit(1).frame(minHeight: 46).accessibilityElement(children: .combine)
    }
}

// MARK: Network

private struct NetworkTab: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @State private var range = "day"
    var body: some View {
        Loading(id: "network" + range, every: .seconds(30), failed: "The network didn’t answer. Trying again.", load: { [range] in try await home.networkReport(range) }) { r in
            if r.clients.isEmpty && r.mesh_nodes.isEmpty { Box(title: "Network") { Plain(text: "No word from the router yet. This fills when HomeBot can read it.") } } else { page(r) }
        }
    }
    private func page(_ r: NetworkReport) -> some View {
        let here = r.clients.filter { $0.state == "home" }.sorted { ($1.down_kbps + $1.up_kbps, $0.friendly_name) < ($0.down_kbps + $0.up_kbps, $1.friendly_name) }
        let down = speed(here.reduce(0) { $0 + $1.down_kbps }), up = speed(here.reduce(0) { $0 + $1.up_kbps }), lost = r.mesh_nodes.filter { $0.state != "home" }
        return VStack(spacing: 14) {
            Tiles(count: wide ? (r.mesh_nodes.isEmpty ? 3 : 4) : 2) {
                Tile("Download now", down.value, down.unit, note: here.first.flatMap { $0.quiet ? nil : "Most by \($0.friendly_name)" } ?? "All quiet")
                Tile("Upload now", up.value, up.unit, note: "All devices together")
                Tile("Connected", "\(here.count)", here.count == 1 ? "device" : "devices", note: "\(here.filter { $0.connection_type == "wired" }.count) by cable")
                if !r.mesh_nodes.isEmpty { Tile("Routers", "\(r.mesh_nodes.count - lost.count)", "of \(r.mesh_nodes.count)", note: lost.first.map { "\($0.friendly_name) is offline" } ?? r.mesh_nodes.map(\.friendly_name).joined(separator: ", "), warn: !lost.isEmpty) }
            }
            Traffic(r: r, range: $range).frame(height: 320)
            Box(title: "Devices") { LazyVGrid(columns: two, spacing: 2) { ForEach(here) { ClientRow(c: $0) } } }
        }
    }
}
private struct ClientRow: View {
    let c: NetworkReport.Client
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        HStack(spacing: 12) {
            Badge(symbol: c.symbol, colour: p.accent)
            VStack(alignment: .leading, spacing: 1) { Text(c.friendly_name).font(.system(size: 15, weight: .semibold)); Text(c.ip.isEmpty ? c.link : "\(c.link), \(c.ip)").font(.system(size: 14)).foregroundStyle(p.muted) }
            Spacer(minLength: 4)
            if c.quiet { Text("Quiet").font(.system(size: 14)).foregroundStyle(p.muted) }
            else { VStack(alignment: .trailing, spacing: 1) { Text("\(speedText(c.down_kbps)) down").font(.system(size: 14, weight: .semibold)); Text("\(speedText(c.up_kbps)) up").font(.system(size: 14)).foregroundStyle(p.muted) }.monospacedDigit().layoutPriority(1) }
        }.lineLimit(1).frame(minHeight: 54).accessibilityElement(children: .combine)
    }
}
private struct Traffic: View {
    let r: NetworkReport
    @Binding var range: String
    @Environment(\.colorScheme) private var scheme
    @State private var share: Double?
    private let blue = Color(hex: 0x2C8CF0), green = Color(hex: 0x1FB89A)
    var body: some View {
        let p = Palette(scheme), n = range == "day" ? 48 : range == "week" ? 56 : 60, hours: Double = range == "day" ? 24 : range == "week" ? 168 : 720
        let down = r.line("download", hours: hours, steps: n), up = r.line("upload", hours: hours, steps: n), known = down.compactMap { $0 }
        let high = max(1, (down + up).compactMap { $0 }.max() ?? 1), i = share.map { min(n - 1, Int($0 * Double(n))) }
        let shown = (i.map { down[$0] } ?? (known.isEmpty ? nil : known.reduce(0, +) / Double(known.count))).map(speed)
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(shown?.value ?? "–").font(.system(size: 50, weight: .bold)).tracking(-1.5).monospacedDigit().fixedSize()
                        Text("\(shown?.unit ?? "") \(i == nil ? "on average \(["day": "in the last 24 hours", "week": "in the last 7 days"][range] ?? "in the last 30 days")" : "down")").font(.system(size: 17)).foregroundStyle(p.muted)
                    }
                    Text(i.map { k in Date().addingTimeInterval(-hours * 3600 * (1 - (Double(k) + 0.5) / Double(n))).formatted(range == "day" ? .dateTime.hour() : .dateTime.weekday(.wide).day().month().hour()) + (up[k].map { ", \(speedText($0)) up" } ?? "") } ?? (known.isEmpty ? "Nothing was recorded in this time" : "Busiest at \(speedText(high))"))
                        .font(.system(size: 16, weight: .semibold)).foregroundStyle(p.muted)
                }.lineLimit(1).minimumScaleFactor(0.7)
                Spacer(minLength: 8)
                Segments(options: [("day", "Day"), ("week", "Week"), ("month", "Month")], selected: range, track: p.track, ink: p.ink) { range = $0; share = nil }.frame(width: 220)
            }
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    GapLine(values: down, low: 0, high: high * 1.05, fill: true).fill(LinearGradient(colors: [blue.opacity(0.42), blue.opacity(0.03)], startPoint: .top, endPoint: .bottom))
                    GapLine(values: down, low: 0, high: high * 1.05).stroke(LinearGradient(colors: [blue, Color(hex: 0x7A5CFF)], startPoint: .leading, endPoint: .trailing), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                    GapLine(values: up, low: 0, high: high * 1.05).stroke(green, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                    if let i { Rectangle().fill(p.muted.opacity(0.6)).frame(width: 1).offset(x: g.size.width * (CGFloat(i) + 0.5) / CGFloat(n)) }
                }.modifier(Scrub(width: g.size.width, share: $share))
            }.accessibilityElement().accessibilityLabel("Internet traffic").accessibilityValue("Busiest at \(speedText(high))")
            HStack {
                Text(["day": "24 hours ago", "week": "7 days ago"][range] ?? "30 days ago"); Spacer()
                ForEach([("Down", blue), ("Up", green)], id: \.0) { k in Capsule().fill(k.1).frame(width: 16, height: 8); Text(k.0).padding(.trailing, 8) }
                Spacer(); Text("Now")
            }.font(.system(size: 14)).foregroundStyle(p.muted)
        }.card(p.card, padding: 22)
    }
}

// MARK: Insights

private struct InsightsTab: View {
    let wide: Bool, openCosts: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var range = "week"
    @State private var costs: CostReport?
    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            HStack { Text(range == "week" ? "The last 7 days" : "The last 30 days").font(.system(size: 20, weight: .bold)); Spacer(); Segments(options: [("week", "Week"), ("month", "Month")], selected: range, track: p.track, ink: p.ink) { range = $0 }.frame(width: 170) }
            Loading(id: "insights" + range, every: .seconds(300), load: { [range] in try await home.insightReport(range) }) { r in
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top), count: wide ? 2 : 1), spacing: 14) {
                    DayBars(title: "Things that happened", days: r.perDay(r.done) { $0.events ?? 0 }, top: 0x7A5CFF, bottom: 0x2C8CF0, words: { "\(Int($0)) changes" }, sum: { "\(few($0)) changes a day" })
                    most(r, p)
                    if let door = home.layout.sensors["door"] { DayBars(title: "Door", days: r.turns(door), top: 0xFFB04A, bottom: 0xE2553F, words: { "Opened \(Int($0.rounded(.up))) times" }, sum: { "Opened \(few($0)) times a day" }) }
                    // A sensor that never saw anything is broken or has no battery; Devices says so.
                    if let m = home.layout.sensors["motion"], r.turns(m).contains(where: { ($0.value ?? 0) > 0 }) { DayBars(title: "Motion", days: r.turns(m), top: 0x4FD6BE, bottom: 0x1F9E96, words: { "Seen \(Int($0.rounded(.up))) times" }, sum: { "Seen \(few($0)) times a day" }) }
                    if home.layout.has("wifi") { DayBars(title: "Downloads, average speed", days: r.perDay(r.network.filter { $0.entity_id?.contains("download") == true }) { $0.avg ?? 0 }, top: 0x5BB4FF, bottom: 0x2B66D0, words: speedText, sum: { "\(speedText($0)) on average" }) }
                }
            }
            Button(action: openCosts) {
                HStack(spacing: 10) { StatusRow(symbol: "chart.bar", name: "AI costs", value: costs.map { "\(dollars($0.total)) in 30 days, \(dollars($0.today)) today" } ?? ""); Image(systemName: "chevron.right").font(.system(size: 14, weight: .bold)).foregroundStyle(p.muted) }.card(p.card)
            }.buttonStyle(Press()).task { costs = try? await home.costReport("month") }
        }
    }
    private func few(_ v: Double) -> String { v.formatted(.number.precision(.fractionLength(0...(v < 10 ? 1 : 0)))) }
    private func most(_ r: InsightReport, _ p: Palette) -> some View {
        let k = r.byKind, top = Double(k.first?.count ?? 1)
        return Box(title: "What changed most") {
            if k.isEmpty { Plain(text: "Nothing changed in this time.") }
            ForEach(k.prefix(5), id: \.name) { x in
                VStack(spacing: 6) {
                    HStack { Text(x.name); Spacer(); Text(x.count.formatted()).monospacedDigit() }.font(.system(size: 15, weight: .semibold))
                    GeometryReader { g in ZStack(alignment: .leading) { Capsule().fill(p.track); Capsule().fill(p.selection).frame(width: max(8, g.size.width * Double(x.count) / top)) } }.frame(height: 8)
                }.accessibilityElement(children: .combine)
                if x.name != k.prefix(5).last?.name { Spacer(minLength: 0) }
            }
        }.frame(height: 260, alignment: .top)
    }
}
/// One column a day.
private struct DayBars: View {
    let title: String, days: [InsightReport.Day], top, bottom: UInt32, words, sum: (Double) -> String
    @Environment(\.colorScheme) private var scheme
    @State private var share: Double?
    var body: some View {
        let p = Palette(scheme), known = days.compactMap(\.value), high = max(known.max() ?? 0, 0.001), n = max(1, days.count), i = share.map { min(n - 1, Int($0 * Double(n))) }, few = n <= 7
        let line = i.map { "\(days[$0].id.formatted(.dateTime.weekday(.wide).day().month())): \(days[$0].value.map(words) ?? "not recorded")" } ?? (known.isEmpty ? "" : sum(known.reduce(0, +) / Double(known.count)))
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 17, weight: .bold))
            if known.isEmpty { Plain(text: "Nothing was recorded in this time.").frame(maxHeight: .infinity) } else {
                Text(line).font(.system(size: 15)).foregroundStyle(p.muted).lineLimit(1).minimumScaleFactor(0.8)
                GeometryReader { g in
                    let slot = g.size.width / CGFloat(n)
                    HStack(alignment: .bottom, spacing: 0) {
                        ForEach(Array(days.enumerated()), id: \.offset) { k, d in
                            RoundedRectangle(cornerRadius: few ? 10 : 4, style: .continuous).fill(LinearGradient(colors: [Color(hex: top), Color(hex: bottom)], startPoint: .top, endPoint: .bottom))
                                .frame(height: d.value.map { max(3, g.size.height * $0 / high) } ?? 0).frame(maxWidth: 56).padding(.horizontal, few ? 8 : slot * 0.14).frame(width: slot)
                                .opacity(i == nil ? (k == n - 1 ? 1 : 0.8) : i == k ? 1 : 0.4)
                        }
                    }.frame(maxHeight: .infinity, alignment: .bottom).modifier(Scrub(width: g.size.width, share: $share))
                }.padding(.top, 8).accessibilityElement().accessibilityLabel(title).accessibilityValue(line)
                HStack(spacing: 0) {
                    if few { ForEach(days) { Text($0.id.formatted(.dateTime.weekday(.abbreviated))).frame(maxWidth: .infinity) } }
                    else { Text(days.first?.id.formatted(.dateTime.day().month()) ?? ""); Spacer(); Text("Today") }
                }.font(.system(size: 13)).foregroundStyle(p.muted)
            }
        }.frame(maxWidth: .infinity, alignment: .leading).frame(height: 224).card(p.card)
    }
}
