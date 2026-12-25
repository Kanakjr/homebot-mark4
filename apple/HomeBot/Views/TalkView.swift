import SwiftUI

struct TalkView: View {
    let talk: Talk
    @Environment(HomeStore.self) private var home
    @AppStorage("talkLook") private var lookName = TalkLook.aurora.rawValue
    @State private var typing = false
    @State private var draft = ""
    @FocusState private var focused: Bool

    private var look: TalkLook { TalkLook(rawValue: lookName) ?? .aurora }

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width > g.size.height, busy = !talk.cards.isEmpty || talk.ask != nil || talk.seeing
            let stage = wide && busy ? CGRect(x: 0, y: 0, width: g.size.width * 0.5, height: g.size.height) : CGRect(x: 0, y: 0, width: g.size.width, height: wide || !busy ? g.size.height : g.size.height * 0.46)
            let r = min(stage.width, stage.height) * (busy ? wide ? 0.205 : 0.215 : wide ? 0.215 : 0.24)
            let c = CGPoint(x: stage.midX, y: stage.height * (wide ? 0.36 : busy ? 0.36 : 0.38))
            ZStack(alignment: .topLeading) {
                TalkBackdrop(look: look, phase: talk.phase, tint: talk.tint, centre: c, radius: r, level: talk.level)
                Words(talk: talk, small: busy).frame(width: min(stage.width - 72, 700))
                    .frame(width: stage.width, height: max(120, stage.height - c.y - r - (wide || !busy ? 140 : 24)), alignment: .top).offset(x: stage.minX, y: c.y + r + (busy && !wide ? 24 : 38))
                if busy {
                    Cards(talk: talk).environment(\.colorScheme, look == .night ? .dark : .light).foregroundStyle(Palette(look == .night ? .dark : .light).ink)
                        .frame(width: wide ? g.size.width * 0.5 - 34 : g.size.width - 48, height: wide ? g.size.height - 40 : g.size.height * 0.54 - 116)
                        .offset(x: wide ? g.size.width * 0.5 : 24, y: wide ? 20 : g.size.height * 0.46)
                }
            }
            .animation(.spring(duration: 0.55, bounce: 0.18), value: busy)
        }
        .ignoresSafeArea()      // the keyboard too: only the buttons below make room for it
        .overlay(alignment: .topTrailing) { lookPicker }
        .overlay(alignment: .bottom) { controls }
        .foregroundStyle(.white)
        .accessibilityAction(.escape) { talk.close() }
        .sensoryFeedback(.impact(weight: .light), trigger: talk.cards.first?.id)
    }

    private var lookPicker: some View {
        Button { withAnimation { lookName = (look == .aurora ? TalkLook.night : .aurora).rawValue } } label: {
            Label(look.name, systemImage: "paintpalette").font(.system(size: 15, weight: .semibold)).padding(.horizontal, 16).frame(minHeight: 44).background(.white.opacity(0.16), in: Capsule())
        }.buttonStyle(Press()).padding(20).opacity(talk.cards.isEmpty && talk.ask == nil && !talk.seeing ? 1 : 0).accessibilityHint("Shows the other draft")
    }

    private var controls: some View {
        VStack(spacing: 14) {
            if talk.isOver {
                Button { talk.start(home.client) } label: { Text("Talk again").font(.system(size: 17, weight: .bold)).foregroundStyle(Palette.segmentInk).padding(.horizontal, 28).frame(minHeight: 56).background(.white, in: Capsule()) }.buttonStyle(Press())
            }
            HStack(spacing: 14) {
                if typing {
                    TextField("", text: $draft, prompt: Text("Type to \(talk.name)").foregroundStyle(.white.opacity(0.75))).font(.system(size: 17)).focused($focused).submitLabel(.send)
                        .onSubmit { talk.type(draft); draft = ""; focused = false; typing = false }
                        .padding(.horizontal, 22).frame(maxWidth: 460).frame(height: 60).background(.white.opacity(0.2), in: Capsule())
                } else if !talk.isOver {
                    round(talk.muted ? "mic.slash.fill" : "mic.fill", talk.muted ? "Turn the microphone on" : "Turn the microphone off", on: talk.muted) { talk.toggleMute() }
                }
                if !talk.isOver, !typing { round(talk.seeing ? "video.fill" : "video", talk.seeing ? "Turn the camera off" : "Show \(talk.name) something", on: talk.seeing) { talk.toggleEyes() } }
                if !talk.isOver { round(typing ? "mic.fill" : "keyboard", typing ? "Back to talking" : "Type instead", on: false) { typing.toggle(); focused = typing } }
                Button { talk.close() } label: { Image(systemName: "xmark").font(.system(size: 21, weight: .bold)).frame(width: 60, height: 60).background(Color(hex: 0xE5484D), in: Circle()) }.buttonStyle(Press()).accessibilityLabel("End the talk")
            }
        }.padding(.bottom, 26).animation(.spring(duration: 0.3), value: typing)
    }

    private func round(_ symbol: String, _ name: String, on: Bool, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { Image(systemName: symbol).font(.system(size: 21, weight: .semibold)).foregroundStyle(on ? Palette.segmentInk : .white).frame(width: 60, height: 60).background(.white.opacity(on ? 1 : 0.2), in: Circle()) }
            .buttonStyle(Press()).accessibilityLabel(name)
    }
}

/// What was said, and what she is doing about it.
private struct Words: View {
    @Environment(HomeStore.self) private var home
    let talk: Talk
    let small: Bool
    var body: some View {
        VStack(spacing: 14) {
            if !talk.heard.isEmpty { Text(talk.heard).font(.system(size: 18, weight: .medium)).opacity(0.86).lineLimit(2).truncationMode(.head) }
            if let state { Text(state).font(.system(size: small ? 22 : 26, weight: .semibold)).contentTransition(.opacity) }
            if !talk.said.isEmpty { Text(Self.tail(talk.said)).font(.system(size: small ? 25 : 31, weight: .bold)).lineSpacing(3).minimumScaleFactor(0.7) }
            if let work = talk.work {
                HStack(spacing: 10) { ProgressView().tint(.white); Text(work).font(.system(size: 16, weight: .semibold)) }
                    .padding(.horizontal, 18).frame(minHeight: 42).background(.white.opacity(0.18), in: Capsule()).transition(.scale(scale: 0.8).combined(with: .opacity))
            }
            if let m = talk.eyes.problem, !talk.isOver { Label(m, systemImage: "video.slash").font(.system(size: 16, weight: .medium)) }
            if let m = talk.micProblem, !talk.isOver { Label(m, systemImage: "mic.slash").font(.system(size: 16, weight: .medium)) }
            if untouched {
                HStack(spacing: 10) {
                    ForEach(home.layout.talkExamples, id: \.self) { s in
                        Button { talk.type(s) } label: { Text(s).font(.system(size: 15, weight: .semibold)).padding(.horizontal, 16).frame(minHeight: 44).background(.white.opacity(0.16), in: Capsule()) }.buttonStyle(Press())
                    }
                }.lineLimit(1).minimumScaleFactor(0.7).padding(.top, 10).transition(.opacity)
            }
        }
        .multilineTextAlignment(.center)
        .animation(.spring(duration: 0.35), value: talk.work).animation(.easeOut(duration: 0.2), value: talk.said).animation(.easeOut(duration: 0.25), value: untouched)
    }
    private var untouched: Bool { talk.phase == .listening && talk.heard.isEmpty && talk.said.isEmpty && talk.cards.isEmpty }
    private var state: String? {
        switch talk.phase {
        case .connecting: return "One moment…"
        case .listening: return talk.muted ? "Your microphone is off" : talk.said.isEmpty && talk.heard.isEmpty ? "I’m listening" : nil
        case .thinking, .speaking: return nil
        case .over(let why): return why
        }
    }
    /// The last two sentences, so a long answer scrolls by like subtitles.
    static func tail(_ s: String) -> String {
        var parts: [String] = []
        s.enumerateSubstrings(in: s.startIndex..., options: .bySentences) { t, _, _, _ in if let t { parts.append(t) } }
        return parts.suffix(2).joined().trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: Cards

private struct Cards: View {
    let talk: Talk
    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                if talk.seeing { EyesCard(talk: talk, small: !talk.cards.isEmpty || talk.ask != nil).transition(.pop) }
                if let a = talk.ask { AskCard(text: a.text) { talk.answer($0) }.transition(.pop) }
                ForEach(talk.cards) { c in TalkCardView(card: c).transition(.pop) }
            }
            .frame(maxWidth: .infinity).padding(.vertical, 4)
            .animation(.spring(duration: 0.55, bounce: 0.28), value: talk.cards.map(\.id)).animation(.spring(duration: 0.5, bounce: 0.2), value: talk.seeing).animation(.spring(duration: 0.45, bounce: 0.25), value: talk.ask)
        }
        .scrollIndicators(.hidden).scrollClipDisabled().scrollBounceBehavior(.basedOnSize).defaultScrollAnchor(.center)
    }
}

private extension AnyTransition {
    static var pop: AnyTransition { .asymmetric(insertion: .scale(scale: 0.7, anchor: .leading).combined(with: .opacity).combined(with: .offset(x: -60)), removal: .scale(scale: 0.92).combined(with: .opacity)) }
}

/// Brings the rows of a card in one after another.
private struct Appear: ViewModifier {
    let order: Int
    @State private var here = false
    @Environment(\.accessibilityReduceMotion) private var still
    func body(content: Content) -> some View {
        content.opacity(here ? 1 : 0).offset(y: here || still ? 0 : 16)
            .onAppear { withAnimation(.spring(duration: 0.5, bounce: 0.3).delay(0.12 + Double(order) * 0.08)) { here = true } }
    }
}

private struct AskCard: View {
    let text: String
    let answer: (Bool) -> Void
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 16) {
            Text("Shall I go ahead?").font(.system(size: 21, weight: .bold))
            Text("This will \(text).").font(.system(size: 17)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Button { answer(true) } label: { Text("Yes, do it").foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 54).background(p.selection, in: RoundedRectangle(cornerRadius: 18, style: .continuous)) }
                Button { answer(false) } label: { Text("No").frame(maxWidth: .infinity, minHeight: 54).background(p.track, in: RoundedRectangle(cornerRadius: 18, style: .continuous)) }
            }.font(.system(size: 17, weight: .bold)).buttonStyle(Press())
        }.card(p.card, padding: 24)
    }
}

struct TalkCardView: View {
    let card: TalkCard
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = Palette(scheme)
        switch card.kind {
        case .devices(let ids): devices(ids)
        case .music: MusicCard {}
        case .camera: RoomCamera()
        case .printer:
            if home.printer.isPrinting { PrintCard {} } else { StatusRow(symbol: "cube.transparent", name: "3D printer", value: home.printerText).card(p.card) }
        case .titles(let title, let t): titles(title, t)
        case .shown(let title, let layout, let items, let colour, let note): ShownCard(title: title, layout: layout, items: items, tint: Color(hex: card.tint), plain: colour == nil, note: note)
        case .chart(let what, let range, let points, let unit, let headline, let before): TalkChart(what: what, range: range, points: points, unit: unit, headline: headline, before: before)
        }
    }

    /// The real controls, so a wrong guess is one touch away from right.
    @ViewBuilder private func devices(_ ids: [String]) -> some View {
        let p = Palette(scheme), lamps = home.lamps.filter { ids.contains($0.entity) }
        let rest = ids.filter { id in home.lamp(id) == nil && id != HomeStore.monitorID && id != home.layout.purifier }
        VStack(spacing: 14) {
            if !lamps.isEmpty {
                VStack(spacing: 14) { ForEach(Array(lamps.enumerated()), id: \.element) { i, l in LampRow(lamp: l).frame(height: 54).modifier(Appear(order: i)) } }
                    .foregroundStyle(p.lightsInk).card(p.lights, padding: 22)
            }
            if ids.contains(HomeStore.monitorID), let m = home.monitor { MonitorControls(m: m) }
            if let air = home.layout.purifier, ids.contains(air) {
                VStack(alignment: .leading, spacing: 14) { Text("Air purifier").font(.system(size: 19, weight: .bold)); AirModes() }.foregroundStyle(p.airInk).card(p.air, padding: 22)
            }
            if !rest.isEmpty {
                VStack(spacing: 6) { ForEach(rest, id: \.self) { id in StatusRow(symbol: "powerplug", name: home.entities[id]?.name ?? "Device", value: (home.entities[id]?.state ?? "").capitalized) } }.card(p.card)
            }
        }
    }

    private func titles(_ title: String, _ t: [TalkCard.Title]) -> some View {
        let p = Palette(scheme)
        return VStack(alignment: .leading, spacing: 14) {
            Text(title).font(.system(size: 19, weight: .bold))
            ForEach(t) { x in
                HStack(spacing: 14) {
                    Poster(imdb: x.imdb, series: x.isSeries)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(x.name).font(.system(size: 17, weight: .semibold)).lineLimit(2)
                        Text([x.episode ?? x.year.map(String.init), x.minutesLeft.map { "\($0) min left" }, x.saved ? "ready to watch" : nil].compactMap { $0 }.joined(separator: ", ")).font(.system(size: 15)).foregroundStyle(p.muted)
                    }
                    Spacer(minLength: 8)
                    if let r = x.rating { Label(String(format: "%.1f", r), systemImage: "star.fill").font(.system(size: 15, weight: .bold)).foregroundStyle(p.warn).labelStyle(.titleAndIcon) }
                }.accessibilityElement(children: .combine).modifier(Appear(order: x.id))
            }
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card, padding: 22)
    }
}

/// The film's poster, or a plain tile until it arrives.
private struct Poster: View {
    let imdb: String?, series: Bool
    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(hex: 0xC04BE8), Color(hex: 0x6A40F0)], startPoint: .topLeading, endPoint: .bottomTrailing)
            Image(systemName: series ? "tv" : "film").font(.system(size: 21)).foregroundStyle(.white)
            if let imdb, let url = URL(string: "https://images.metahub.space/poster/small/\(imdb)/img") {
                AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.3))) { if let i = $0.image { i.resizable().scaledToFill() } }
            }
        }.frame(width: 66, height: 98).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous)).accessibilityHidden(true)
    }
}

/// A card Gemini composed itself: it chooses the layout, the app draws it.
private struct ShownCard: View {
    let title: String, layout: String, items: [TalkCard.Item], tint: Color, plain: Bool, note: String
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 16) {
            Text(title).font(.system(size: 21, weight: .bold)).fixedSize(horizontal: false, vertical: true)
            switch layout {
            case "tiles":
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: items.count == 1 ? 1 : 2), spacing: 12) {
                    ForEach(items) { i in
                        VStack(alignment: .leading, spacing: 5) {
                            HStack(spacing: 8) { if let s = i.symbol { Image(systemName: s).foregroundStyle(tint) }; Text(i.label).foregroundStyle(p.muted) }.font(.system(size: 15, weight: .medium)).lineLimit(1)
                            Text(i.value ?? i.detail ?? "").font(.system(size: 26, weight: .bold)).lineLimit(2).minimumScaleFactor(0.6)
                            if i.value != nil, let d = i.detail { Text(d).font(.system(size: 14)).foregroundStyle(p.muted).lineLimit(2) }
                        }.frame(maxWidth: .infinity, minHeight: 84, alignment: .topLeading).padding(16).background(tint.opacity(scheme == .dark ? 0.20 : 0.11), in: RoundedRectangle(cornerRadius: 18, style: .continuous)).modifier(Appear(order: i.id))
                    }
                }
            case "bars":
                let top = max(items.compactMap(\.number).max() ?? 1, 0.0001)
                ForEach(items) { i in
                    VStack(spacing: 6) {
                        HStack { Text(i.label).fontWeight(.medium); Spacer(); Text(i.value ?? i.number.map { $0.formatted(.number.precision(.fractionLength(0...1))) } ?? "").fontWeight(.bold) }.font(.system(size: 16))
                        GeometryReader { g in
                            ZStack(alignment: .leading) { Capsule().fill(p.track); Capsule().fill(LinearGradient(colors: [tint.opacity(0.65), tint], startPoint: .leading, endPoint: .trailing)).frame(width: max(12, g.size.width * max(0, i.number ?? 0) / top)) }
                        }.frame(height: 12)
                    }.accessibilityElement(children: .combine).modifier(Appear(order: i.id))
                }
            default:
                ForEach(items) { i in
                    HStack(alignment: .top, spacing: 14) {
                        Group {
                            if layout == "steps" { Text("\(i.id + 1)").font(.system(size: 17, weight: .bold)) } else { Image(systemName: i.symbol ?? "circle.fill").font(.system(size: i.symbol == nil ? 8 : 17, weight: .medium)) }
                        }.foregroundStyle(scheme == .dark ? .white : Palette.segmentInk).frame(width: 40, height: 40).background(tint.opacity(scheme == .dark ? 0.45 : 0.28), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(i.label).font(.system(size: 17, weight: .semibold))
                            if let d = i.detail { Text(d).font(.system(size: 15)).foregroundStyle(p.muted) }
                        }.frame(minHeight: 40).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 8)
                        if let v = i.value { Text(v).font(.system(size: 16, weight: .semibold)).foregroundStyle(p.muted).frame(minHeight: 40).multilineTextAlignment(.trailing) }
                    }.accessibilityElement(children: .combine).modifier(Appear(order: i.id))
                }
            }
            if !note.isEmpty { Text(note).font(.system(size: 14)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true) }
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card, padding: 24)
    }
}

/// Recorded readings: bars for electricity, a line for the air. Missing time stays empty.
private struct TalkChart: View {
    @Environment(HomeStore.self) private var home
    let what: String, range: String, points: [TalkCard.Point], unit: String
    let headline, before: Double?
    @Environment(\.colorScheme) private var scheme
    @State private var grown = false

    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(.system(size: 17, weight: .bold))
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(headline.map { $0.formatted(.number.precision(.fractionLength(0...1))) } ?? "–").font(.system(size: 44, weight: .bold)).contentTransition(.numericText())
                Text(unit + (what == "power" ? "" : " on average")).font(.system(size: 18, weight: .semibold)).foregroundStyle(p.muted)
                Spacer()
                if let c = change { Text(c).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.muted) }
            }
            plot(p).frame(height: 150)
            HStack { Text(label(points.first?.at)); Spacer(); Text(range == "day" ? "Now" : "Today") }.font(.system(size: 14)).foregroundStyle(p.muted)
        }
        .card(p.card, padding: 24).accessibilityElement(children: .combine)
        .onAppear { withAnimation(.spring(duration: 0.8, bounce: 0.2).delay(0.2)) { grown = true } }
    }

    @ViewBuilder private func plot(_ p: Palette) -> some View {
        let known = points.compactMap(\.value)
        if what == "power" {
            let top = max(known.max() ?? 1, 0.001)
            GeometryReader { g in
                HStack(alignment: .bottom, spacing: points.count > 10 ? 4 : 10) {
                    ForEach(Array(points.enumerated()), id: \.offset) { i, x in
                        RoundedRectangle(cornerRadius: points.count > 10 ? 4 : 9, style: .continuous).fill(i == points.count - 1 ? p.barNow : p.bars)
                            .frame(height: x.value == nil ? 0 : max(4, g.size.height * (grown ? (x.value ?? 0) / top : 0.02))).animation(.spring(duration: 0.6, bounce: 0.25).delay(0.15 + Double(i) * 0.03), value: grown)
                    }
                }.frame(maxHeight: .infinity, alignment: .bottom)
            }
        } else {
            let lo = known.min() ?? 0, hi = known.max() ?? 1, span = max(hi - lo, 1)
            GeometryReader { g in
                Path { path in
                    var on = false
                    for (i, x) in points.enumerated() {
                        guard let v = x.value else { on = false; continue }
                        let q = CGPoint(x: g.size.width * CGFloat(i) / CGFloat(points.count - 1), y: g.size.height * (0.95 - 0.9 * (v - lo) / span))
                        if on { path.addLine(to: q) } else { path.move(to: q); on = true }
                    }
                }.trim(from: 0, to: grown ? 1 : 0).stroke(p.dark ? p.dial : LinearGradient(colors: [Color(hex: 0x2C70E0), Color(hex: 0x14A0B8)], startPoint: .leading, endPoint: .trailing), style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
            }
        }
    }
    private var title: String {
        let t = ["day": "the last 24 hours", "week": "the last 7 days", "month": "the last 30 days"][range] ?? range
        return (["power": home.layout.plugs.isEmpty ? "Electricity" : home.layout.plugNames, "dust": "Fine dust", "temperature": "Air temperature", "humidity": "Humidity"][what] ?? what) + ", " + t
    }
    private var change: String? {
        guard let h = headline, let b = before, b > 0 else { return nil }
        let d = Int(((h - b) / b * 100).rounded())
        return d == 0 ? "Same as before" : "\(abs(d))% \(d < 0 ? "less" : "more") than before"
    }
    private func label(_ d: Date?) -> String { d.map { range == "day" ? $0.formatted(.dateTime.hour()) : $0.formatted(.dateTime.weekday(.abbreviated).day()) } ?? "" }
}
