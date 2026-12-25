import SwiftUI

struct HomeView: View {
    @Binding var page: Page
    let wide: Bool
    @Environment(HomeStore.self) private var home

    var body: some View {
        VStack(spacing: 14) {
            if !home.frozen { // the offline message takes this place
                HStack(spacing: 14) {
                    AskField()
                    if !home.needs.isEmpty { NeedsChip { page = .today } }
                }.frame(height: 52)
                if home.answer != nil { AnswerBubble().transition(.opacity.combined(with: .offset(y: -12))) }
            }
            let has = home.layout, side = has.roomCamera != nil || has.has("music") || home.printer.isPrinting, below = side || has.purifier != nil || !has.plugs.isEmpty
            if wide {
                GeometryReader { g in
                    let gap = 14.0, w = g.size.width - gap, top = below ? (g.size.height - gap) * 0.574 : g.size.height
                    VStack(spacing: gap) {
                        HStack(spacing: gap) {
                            RoomPicture().frame(width: has.lamps.isEmpty ? g.size.width : w * 0.585)
                            if !has.lamps.isEmpty { LightsCard { page = .lights } }
                        }.frame(height: top)
                        if below {
                            HStack(spacing: gap) {
                                if has.purifier != nil { AirCard { page = .air } }
                                if !has.plugs.isEmpty { PowerCard { page = .power } }
                                if side { sideCards }
                            }
                        }
                    }
                }.frozen(home.frozen)
            } else {
                ScrollView {
                    VStack(spacing: 14) {
                        RoomPicture().aspectRatio(1.6, contentMode: .fit)
                        if !has.lamps.isEmpty { LightsCard { page = .lights }.frame(height: 400) }
                        if side || has.purifier != nil {
                            HStack(spacing: 14) { if has.purifier != nil { AirCard { page = .air } }; if side { sideCards } }.frame(height: has.purifier != nil || has.roomCamera != nil ? 310 : nil)
                        }
                        if !has.plugs.isEmpty { PowerCard { page = .power }.frame(height: 300) }
                    }.padding(.bottom, 20)
                }.scrollIndicators(.hidden).scrollClipDisabled().frozen(home.frozen)
            }
        }
        .animation(.spring(duration: 0.4), value: home.answer)
    }
}

extension HomeView {
    private var sideCards: some View {
        VStack(spacing: 12) {
            if let c = home.layout.roomCamera { CameraCard(camera: c) { page = .camera } }
            if home.printer.isPrinting { PrintCard { page = .printer }.transition(.scale(scale: 0.95).combined(with: .opacity)) }
            if home.layout.has("music") { MusicCard { page = .music } }
            if home.layout.roomCamera == nil { Spacer(minLength: 0) }
        }.animation(.spring(duration: 0.35), value: home.printer.isPrinting)
    }
}

struct AskField: View {
    @Environment(HomeStore.self) private var home
    @Environment(Talk.self) private var talk
    @Environment(\.colorScheme) private var scheme
    @State private var text = ""
    @FocusState private var typing: Bool
    var body: some View {
        let p = Palette(scheme)
        HStack(spacing: 11) {
            Image(systemName: "bubble.left").font(.system(size: 17))
            TextField("", text: $text, prompt: Text("Ask HomeBot, like “\(home.layout.example.lowercased())”").foregroundStyle(p.muted)).font(.system(size: 16)).focused($typing).submitLabel(.send).onSubmit(send)
            // Empty, the button starts a talk; with words in the box it sends them.
            Button { if quiet { typing = false; talk.begin(home) } else { send() } } label: {
                Group { if home.asking { ProgressView().tint(.white) } else { Image(systemName: quiet ? "waveform" : "arrow.right").font(.system(size: 17, weight: .bold)).contentTransition(.symbolEffect(.replace)) } }
                    .foregroundStyle(.white).frame(width: 44, height: 44).background(p.selection, in: Circle())
            }.buttonStyle(Press()).accessibilityLabel(quiet ? "Talk to HomeBot" : "Send").disabled(home.asking)
        }
        .padding(.leading, 18).padding(.trailing, 4).frame(height: 52)
        .onAppear { if UserDefaults.standard.bool(forKey: "type") { typing = true } } // `-type YES` opens with the keyboard up
        .background(Capsule().fill(p.card).shadow(color: Color(hex: 0x325096, p.dark ? 0 : 0.10), radius: 15, y: 8))
    }
    private var quiet: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private func send() { guard !quiet else { typing = false; return }; home.ask(text); text = ""; typing = false }
}

struct AnswerBubble: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        ZStack {
            if let a = home.answer {
                HStack(spacing: 12) {
                    ScrollView { VStack(alignment: .leading, spacing: 4) {
                        Text(a.replacingOccurrences(of: "(Gemini)", with: "").trimmingCharacters(in: .whitespacesAndNewlines)).font(.system(size: 16)).textSelection(.enabled)
                        if a.hasSuffix("(Gemini)") { Text("Answered by Gemini").font(.system(size: 13)).foregroundStyle(Palette(scheme).muted) }
                    }.frame(maxWidth: .infinity, alignment: .leading) }.frame(maxHeight: 118).fixedSize(horizontal: false, vertical: true)
                    Button { home.clearAnswer() } label: { Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel("Close the answer")
                }
                .padding(.vertical, 6).padding(.leading, 18).padding(.trailing, 4).background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Palette(scheme).card))
                .task(id: a) { try? await Task.sleep(for: .seconds(max(10, Double(a.count) / 12))); if !Task.isCancelled { home.clearAnswer() } } // long enough to read
            }
        }
    }
}

struct AirDial: View {
    var size: CGFloat = 118
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), hum = home.purifier?.number("humidity"), t = home.purifier?.number("temperature")
        let line = StrokeStyle(lineWidth: size * 0.085, lineCap: .round)
        ZStack {
            Circle().trim(from: 0, to: 0.75).stroke(p.dark ? p.track : .white.opacity(0.28), style: line).rotationEffect(.degrees(135))
            Circle().trim(from: 0, to: 0.75 * (hum ?? 0) / 100).stroke(p.dial, style: line).rotationEffect(.degrees(135)).animation(.easeOut(duration: 0.6), value: hum)
            VStack(spacing: 0) {
                Text(t.map { "\(Int($0.rounded()))°" } ?? "–").font(.system(size: size * 0.29, weight: .bold))
                Text(hum.map { "\(Int($0.rounded()))% humid" } ?? "No reading").font(.system(size: max(13, size * 0.115)))
            }.lineLimit(1)
        }
        .frame(width: size, height: size).padding(size * 0.05).accessibilityElement(children: .combine)
    }
}

/// Fine dust in µg/m³, in the bands Indian air quality reports use.
func dustWord(_ v: Double) -> (dust: String, air: String) {
    v <= 30 ? ("low", "Clean") : v <= 60 ? ("fair", "Fair") : v <= 90 ? ("high", "Dusty") : ("very high", "Poor")
}

struct AirModes: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        // HomeBot can report a speed set by hand on the purifier, but cannot choose it.
        Segments(options: [("auto", "Auto"), ("silent", "Silent"), ("favorite", "Favorite")] + (home.airMode == "fan" ? [("fan", "Manual")] : []), selected: home.purifier?.state == "on" ? home.airMode : nil,
                 track: p.dark ? p.track : .white.opacity(0.24), ink: p.airInk) { home.setAir($0) }
            .disabled(home.purifier?.isAvailable != true)
    }
}

struct AirCard: View {
    var open: (() -> Void)?
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), dust = home.purifier?.number("pm25")
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                CardTitle(text: "Air", open: open)
                Spacer()
                if let dust { Text(dustWord(dust).air).font(.system(size: 15, weight: .bold)).foregroundStyle(p.dark ? (dust <= 60 ? p.ok : p.warn) : .white) }
            }
            Spacer(minLength: 4)
            HStack(spacing: 18) {
                AirDial()
                VStack(alignment: .leading, spacing: 10) {
                    AirFact(name: "Fine dust", value: dust.map { "\(Int($0.rounded())) \(dustWord($0).dust)" } ?? "No reading")
                    AirFact(name: "Filter", value: filterText(home), warn: home.filterNeedsReplacing)
                }
            }
            Spacer(minLength: 4)
            AirModes()
        }
        .foregroundStyle(p.airInk).card(p.air)
    }
}

@MainActor func filterText(_ home: HomeStore) -> String {
    home.filterNeedsReplacing ? "Replace" : home.purifier?.number("filter_life_remaining").map { "\(Int($0))% left" } ?? "No reading"
}

struct AirFact: View {
    let name: String, value: String
    var warn = false
    var size: CGFloat = 18
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 1) {
            Text(name).font(.system(size: 14)).foregroundStyle(p.airMuted)
            Text(value).font(.system(size: size, weight: .bold)).foregroundStyle(warn && p.dark ? p.warn : p.airInk).lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}

struct PowerCard: View {
    var open: (() -> Void)?
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var picked: PowerHour?
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                CardTitle(text: open == nil ? home.layout.plugNames : "Power", open: open)
                Spacer()
                Text(picked.map { "\($0.start.formatted(.dateTime.hour())), \($0.watts.map { "\(Int($0.rounded())) W" } ?? "no reading")" } ?? (home.demo ? "Sample history" : "Last 24 hours")).font(.system(size: 14)).foregroundStyle(p.muted)
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(home.totalWatts.map { "\(Int($0.rounded()))" } ?? "–").font(.system(size: 40, weight: .bold)).tracking(-1).monospacedDigit().fixedSize()
                Text("W").font(.system(size: 15)).foregroundStyle(p.muted).fixedSize()
                Spacer(minLength: 4)
                VStack(spacing: 2) { ForEach(home.layout.plugs.prefix(3)) { plug($0) } }.fixedSize()
            }.lineLimit(1)
            PowerBars(picked: $picked).padding(.top, 8)
            HStack { Text("24 hours ago"); Spacer(); Text("Now") }.font(.system(size: 13)).foregroundStyle(p.muted).padding(.top, 6)
        }.card(p.card)
    }
    private func plug(_ x: HomeLayout.Plug) -> some View {
        HStack(spacing: 7) {
            if x.protected { Image(systemName: "lock").font(.system(size: 11)).foregroundStyle(Palette(scheme).muted) }
            Text(x.name).foregroundStyle(Palette(scheme).muted)
            Spacer(minLength: 6)
            Text(home.watts(x.entity).map { "\(Int($0.rounded())) W" } ?? "–").fontWeight(.semibold).monospacedDigit()
        }.font(.system(size: 13)).accessibilityElement(children: .combine).accessibilityHint(x.protected ? "Locked on" : "")
    }
}

struct PowerBars: View {
    @Binding var picked: PowerHour?
    @GestureState private var touch: SideDrag?
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), bars = home.power, most = max(bars.compactMap(\.watts).max() ?? 1, 1)
        GeometryReader { g in
            if bars.isEmpty {
                Text("No history yet").font(.system(size: 15)).foregroundStyle(p.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                HStack(alignment: .bottom, spacing: g.size.width / 24 * 0.32) {
                    ForEach(bars) { b in
                        UnevenRoundedRectangle(topLeadingRadius: 4, bottomLeadingRadius: 2, bottomTrailingRadius: 2, topTrailingRadius: 4)
                            .fill(b.id == bars.last?.id ? p.barNow : p.bars)
                            .frame(height: b.watts.map { max(3, g.size.height * $0 / most) } ?? 0).frame(maxWidth: .infinity)
                            .opacity(picked == nil || picked == b ? 1 : 0.4)
                    }
                }
                .frame(maxHeight: .infinity, alignment: .bottom).contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 8).updating($touch) { v, s, _ in s = SideDrag(s, v, g.size.width) })
                .simultaneousGesture(SpatialTapGesture().onEnded { t in
                    let b = bar(t.location.x / g.size.width, bars)
                    picked = b
                    Task { try? await Task.sleep(for: .seconds(2)); if picked == b { picked = nil } }
                })
                .onChange(of: touch) { _, t in picked = t?.share.map { bar($0, bars) } }
            }
        }
        .accessibilityElement().accessibilityLabel("Power in the last 24 hours").accessibilityValue("Up to \(Int(most)) watts")
    }
    private func bar(_ share: Double, _ bars: [PowerHour]) -> PowerHour { bars[max(0, min(bars.count - 1, Int(share * Double(bars.count))))] }
}

struct StatusRow: View {
    let symbol: String, name: String, value: String
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        HStack(spacing: 13) {
            Image(systemName: symbol).font(.system(size: 17)).foregroundStyle(p.accent).frame(width: 40, height: 40).background(p.track, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
            Text(name).font(.system(size: 15, weight: .semibold)).layoutPriority(1)
            Spacer(minLength: 6)
            Text(value).font(.system(size: 15)).foregroundStyle(p.muted).lineLimit(1)
        }.frame(minHeight: 46, maxHeight: 62).accessibilityElement(children: .combine)
    }
}

struct PageTitle: View {
    let text: String
    var body: some View { Text(text).font(.system(size: 34, weight: .bold)).frame(maxWidth: .infinity, minHeight: 52, alignment: .leading).accessibilityAddTraits(.isHeader) }
}

struct LightsPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                PageTitle(text: "Lights")
                if !home.modes.isEmpty { HStack(spacing: 14) { ForEach(home.modes) { SceneButton(mode: $0, detailed: true) } } }
                LightsCard(large: true).frame(height: 390)
                HStack(spacing: 14) { ForEach(home.paintable) { OneLamp(lamp: $0) } }
            }.padding(.bottom, 20)
        }.scrollIndicators(.hidden).scrollClipDisabled().scrollBounceBehavior(.basedOnSize).frozen(home.frozen)
    }
    private struct OneLamp: View {
        let lamp: Lamp
        @Environment(\.colorScheme) private var scheme
        var body: some View {
            VStack(alignment: .leading, spacing: 6) { Text("\(lamp.name) colour").font(.system(size: 16, weight: .bold)); ColourRow(lamps: [lamp], onWhite: true, twoRows: true) }.card(Palette(scheme).card)
        }
    }
}

struct DevicesPage: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var asking = false
    @State private var costs = UserDefaults.standard.bool(forKey: "costs") // `-costs YES` opens there
    @State private var spent: Double?
    var body: some View {
        if costs { CostsPage { costs = false } } else { list(rows) }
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
        if has.has("wifi") { r.append(("wifi", "Wi-Fi", home.clients.map { "\($0) devices" } ?? "No reading")) }
        return r.isEmpty ? [("house", "No devices yet", "Set them up in HomeBot")] : r
    }
    private func list(_ rows: [(String, String, String)]) -> some View {
        ScrollView {
            VStack(spacing: 14) {
                PageTitle(text: "Devices")
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 330), spacing: 28)], spacing: 6) { ForEach(Array(rows.enumerated()), id: \.offset) { StatusRow(symbol: $1.0, name: $1.1, value: $1.2) } }.card(Palette(scheme).card).frozen(home.frozen)
                Button { costs = true } label: {
                    HStack(spacing: 10) { StatusRow(symbol: "chart.bar", name: "AI costs", value: spent.map { "\(dollars($0)) in 30 days" } ?? ""); Image(systemName: "chevron.right").font(.system(size: 14, weight: .bold)).foregroundStyle(Palette(scheme).muted) }.card(Palette(scheme).card)
                }.buttonStyle(Press()).task { spent = try? await home.costReport("month").total }
                Button(home.demo ? "Leave the sample home" : "Disconnect this iPad") { if home.demo { home.leaveDemo() } else { asking = true } }.font(.system(size: 16, weight: .semibold)).frame(minHeight: 44)
            }.padding(.bottom, 20)
        }.scrollIndicators(.hidden).scrollClipDisabled().scrollBounceBehavior(.basedOnSize)
            .confirmationDialog("Disconnect this iPad?", isPresented: $asking) { Button("Disconnect", role: .destructive) { home.forget() } } message: { Text("The address and key are removed from this iPad. You can enter them again.") }
    }
}
