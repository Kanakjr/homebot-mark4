import SwiftUI

struct LightsCard: View {
    var open: (() -> Void)?
    var large = false
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = Palette(scheme), painted = home.paintable
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                CardTitle(text: "Lights", open: open)
                Spacer()
                Button { home.allOffOrOn() } label: {
                    Text(home.lampsOn > 0 ? "All off" : "All on").font(.system(size: 15, weight: .semibold)).padding(.horizontal, 16).frame(minHeight: 44)
                        .background(p.dark ? p.track : .white.opacity(0.45), in: Capsule())
                }.buttonStyle(Press())
            }
            Spacer(minLength: 8)
            ForEach(home.lamps) { LampRow(lamp: $0, wide: large); Spacer(minLength: 10) }
            if !painted.isEmpty {
                Text(painted.count == 1 ? "\(painted[0].name) colour" : "Colour for \(painted.count == 2 ? "both" : "the") dimmable lamps").font(.system(size: 14)).foregroundStyle(p.lightsMuted).padding(.bottom, 5)
                ColourRow(lamps: painted)
            }
        }
        .foregroundStyle(p.lightsInk)
        .card(p.lights)
    }
}

struct LampRow: View {
    let lamp: Lamp
    var wide = false
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let p = Palette(scheme), s = home.state(lamp), on = s?.on == true
        HStack(spacing: 13) {
            Button { home.toggle(lamp) } label: {
                HStack(spacing: 13) {
                    Image(systemName: lamp.symbol).font(.system(size: 20))
                        .foregroundStyle(on ? Color(hex: p.dark ? 0x3A1B00 : 0xA84A0C) : p.dark ? p.muted : Color(hex: 0x8A5A3A))
                        .frame(width: 48, height: 48)
                        .background(iconFill(s, p), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
                        .shadow(color: on && p.dark ? home.swatch(lamp).opacity(0.4) : .clear, radius: 10)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(lamp.name).font(.system(size: 17, weight: .semibold)).minimumScaleFactor(0.65)
                        Text(text(s)).font(.system(size: 15)).foregroundStyle(p.lightsMuted).monospacedDigit()
                    }.lineLimit(1).frame(width: wide ? 130 : 84, alignment: .leading)
                }
            }
            .buttonStyle(Press()).accessibilityLabel("\(lamp.name) lamp, \(text(s))").accessibilityHint("Turns it on or off")
            if lamp.dims {
                DimSlider(value: on ? s!.percent : 0, name: lamp.name, fill: p.dark ? AnyShapeStyle(LinearGradient(colors: [home.swatch(lamp).softened(0.22), home.swatch(lamp).softened(0.22).opacity(0.8)], startPoint: .leading, endPoint: .trailing)) : AnyShapeStyle(.white),
                          track: p.dark ? p.track : .white.opacity(0.4), thumb: p.dark ? .white : Color(hex: 0xD96C2C)) { home.dim(lamp, to: $0) }
            } else {
                Spacer(minLength: 0)
                BigSwitch(on: on, tint: p.dark ? Color(hex: 0xFFB760) : Color(hex: 0xD96C2C), off: p.dark ? p.track : .white.opacity(0.45)) { home.toggle(lamp) }
                    .accessibilityLabel("\(lamp.name) lamp")
            }
        }
        .disabled(s == nil).opacity(s == nil ? 0.55 : 1)
        .animation(.easeOut(duration: 0.2), value: s)
    }
    private func text(_ s: LampState?) -> String {
        guard let s else { return "No answer" }
        return !s.on ? "Off" : lamp.dims ? "\(s.percent)%" : "On"
    }
    private func iconFill(_ s: LampState?, _ p: Palette) -> AnyShapeStyle {
        guard s?.on == true else { return AnyShapeStyle(p.dark ? p.track : .white.opacity(0.45)) }
        return p.dark ? AnyShapeStyle(home.swatch(lamp).softened(0.22).gradient) : AnyShapeStyle(.white)
    }
}

/// A drag that started sideways. One that started up or down belongs to scrolling, so it has no share.
struct SideDrag: Equatable {
    let share: Double?
    init(_ old: SideDrag?, _ v: DragGesture.Value, _ width: CGFloat) {
        let sideways = old.map { $0.share != nil } ?? (abs(v.translation.width) >= abs(v.translation.height))
        share = sideways ? max(0, min(1, v.location.x / width)) : nil
    }
}

/// Follows the finger exactly; only the newest value is ever sent.
struct DimSlider: View {
    let value: Int
    let name: String
    let fill: AnyShapeStyle
    let track: Color
    let thumb: Color
    var label: String?
    let change: (Int) -> Void
    @GestureState private var held: SideDrag? // clears itself even when a drag is cut short

    var body: some View {
        GeometryReader { g in
            let w = g.size.width, v = held?.share ?? Double(value) / 100
            ZStack(alignment: .leading) {
                track
                Rectangle().fill(fill).frame(width: v > 0.005 ? max(22, w * v) : 0)
                Capsule().fill(thumb).frame(width: 4, height: 20).offset(x: v > 0.005 ? max(22, w * v) - 11 : 7)
            }
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 8).updating($held) { v, s, _ in s = SideDrag(s, v, w) })
            .simultaneousGesture(SpatialTapGesture().onEnded { change(percent($0.location.x / w)) })
            .onChange(of: held) { old, now in
                guard let now = now?.share, percent(now) != old?.share.map(percent) else { return }
                change(percent(now))
            }
        }
        .frame(height: 44).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement().accessibilityLabel(label ?? "\(name) brightness").accessibilityValue("\(value)%")
        .accessibilityAdjustableAction { change(max(0, min(100, value + ($0 == .increment ? 10 : -10)))) }
    }
    private func percent(_ share: Double) -> Int { Int((max(0, min(1, share)) * 100).rounded()) }
}

struct BigSwitch: View {
    let on: Bool
    let tint: Color
    let off: Color
    let flip: () -> Void
    var body: some View {
        Button(action: flip) {
            Capsule().fill(on ? tint : off).frame(width: 76, height: 44)
                .overlay(alignment: on ? .trailing : .leading) { Circle().fill(.white).padding(4).shadow(color: .black.opacity(0.15), radius: 3, y: 1) }
                .animation(.spring(duration: 0.28), value: on)
        }.buttonStyle(.plain).accessibilityAddTraits(.isToggle).accessibilityValue(on ? "On" : "Off")
    }
}

/// The colour choices. Over both lamps: one row, which scrolls sideways where ten do not fit, so the card
/// keeps its height. In one lamp's card: rows of five, or of four where five would cut a name short.
struct ColourRow: View {
    let lamps: [Lamp]
    var onWhite = false
    var twoRows = false
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme

    private var inUse: Set<String> {
        Set(lamps.compactMap { l in home.state(l).flatMap { s in if s.on, case .choice(let id) = s.colour { id } else { nil } } })
    }

    var body: some View {
        let all = home.colours
        if twoRows {
            ViewThatFits(in: .horizontal) { grid(all, columns: 5); grid(all, columns: 4) }
        } else {
            GeometryReader { g in
                let gap = 6.0, n = Double(all.count)
                if g.size.width >= n * 60 + (n - 1) * gap {
                    HStack(spacing: gap) { ForEach(all) { item($0).frame(maxWidth: .infinity) } }
                } else {
                    scrolling(all, width: g.size.width, gap: gap)
                }
            }.frame(height: 58)
        }
    }

    private func grid(_ all: [ColourChoice], columns: Int) -> some View {
        VStack(spacing: 4) {
            ForEach(Array(stride(from: 0, to: all.count, by: columns)), id: \.self) { start in
                HStack(spacing: 4) {
                    ForEach(start..<start + columns, id: \.self) { i in
                        Group { if i < all.count { item(all[i]) } else { Color.clear.frame(height: 1) } }
                            .frame(minWidth: 58, idealWidth: 58, maxWidth: .infinity)
                    }
                }
            }
        }
    }

    /// Sized so that the last one on screen is cut in half, which says there is more.
    private func scrolling(_ all: [ColourChoice], width: Double, gap: Double) -> some View {
        let whole = max(1, ((width + gap) / (68 + gap) - 0.5).rounded(.down))
        let cell = max(44, (width - whole * gap) / (whole + 0.5))
        let chosen = all.first { inUse.contains($0.id) }?.id
        return ScrollViewReader { scroll in
            ScrollView(.horizontal) {
                HStack(spacing: gap) { ForEach(all) { item($0).frame(width: cell).id($0.id) } }
            }
            .scrollIndicators(.hidden)
            // Second from the left, so the one before shows and the last on screen stays cut in half.
            // At either end the row just stops there, which cuts the far side in half.
            .onChange(of: chosen, initial: true) { old, new in
                guard let new else { return }
                withAnimation(old == new ? nil : .easeOut(duration: 0.25)) { scroll.scrollTo(new, anchor: UnitPoint(x: min(1, (cell + gap) / max(1, width - cell)), y: 0.5)) }
            }
        }
    }

    private func item(_ c: ColourChoice) -> some View {
        let p = Palette(scheme), on = inUse.contains(c.id)
        return Button { home.paint(lamps, c) } label: {
            VStack(spacing: 4) {
                pearl(c)
                Text(c.name).font(.system(size: 14, weight: on ? .bold : .regular)).lineLimit(1).minimumScaleFactor(0.93)
            }
            .frame(maxWidth: .infinity, minHeight: 58)
            .background(on ? (p.dark || onWhite ? p.track : .white.opacity(0.42)) : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(Press()).accessibilityLabel("\(c.name) light").accessibilityAddTraits(on ? .isSelected : [])
    }

    /// One lamp's own colour; over more, the first one's melts into the last one's.
    private func pearl(_ c: ColourChoice) -> Pearl {
        let shown = c.lamps.filter { look in lamps.contains { $0.entity == look.entity } }
        return Pearl(from: shown.first?.colour ?? .gray, to: shown.last?.colour ?? .gray)
    }
}

/// A shaded ball in one or two colours, softened with cream so that bright colours sit well on the cards.
struct Pearl: View {
    let from: Color, to: Color
    var size = 30.0
    var body: some View {
        Circle().fill(LinearGradient(colors: [from.softened(0.22), to.softened(0.3)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .overlay(Circle().fill(RadialGradient(colors: [.white.opacity(0.75), .white.opacity(0)], center: UnitPoint(x: 0.32, y: 0.26), startRadius: 0, endRadius: size * 0.42)))
            .overlay(Circle().fill(RadialGradient(colors: [.clear, Color(hex: 0x5A1E00, 0.16)], center: UnitPoint(x: 0.4, y: 0.36), startRadius: size * 0.32, endRadius: size * 0.72)))
            .frame(width: size, height: size)
            .shadow(color: to.softened(0.35, with: 0x7A3200).opacity(0.38), radius: size * 0.12, y: size * 0.09)
    }
}

struct RoomPicture: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        GeometryReader { g in
            ZStack {
                layer(p.dark ? "room-night" : "room-day", g.size)
                ForEach(home.lamps) { l in
                    let s = home.state(l)
                    layer(l.layer, g.size).colorMultiply(home.swatch(l)).blendMode(.screen)
                        .opacity(s?.on == true ? pow(Double(s!.percent) / 100, 0.7) * (p.dark ? 1 : 0.45) : 0)
                        .animation(.easeOut(duration: 0.35), value: s)
                }
            }
            .compositingGroup()
            .overlay { LinearGradient(colors: [.clear, p.dark ? Color(hex: 0x141F42, 0.75) : Color(hex: 0xDDE4E6, 0.8)], startPoint: .center, endPoint: .bottom) }
            .accessibilityHidden(true)
            ForEach(home.lamps) { l in
                let s = home.state(l)
                Button { home.toggle(l) } label: {
                    HStack(spacing: 8) {
                        Circle().fill(s?.on == true ? home.swatch(l).softened(0.22) : p.muted.opacity(0.6)).frame(width: 10, height: 10)
                        Text(l.name)
                        Text(s == nil ? "No answer" : !s!.on ? "Off" : l.dims ? "\(s!.percent)%" : "On").bold().monospacedDigit()
                    }.modifier(Tag())
                }.buttonStyle(Press()).disabled(s == nil).accessibilityLabel("\(l.name) lamp").position(x: g.size.width * l.spot.x, y: g.size.height * l.spot.y)
            }
            if home.layout.has("printer") { HStack(spacing: 7) { Text("Printer").fontWeight(.medium); Text(home.printerText).foregroundStyle(p.muted) }.font(.system(size: 13)).modifier(Tag())
                .position(x: g.size.width * 0.72, y: g.size.height * 0.52) }
            HStack(spacing: 8) { ForEach(home.modes) { SceneButton(mode: $0) } }
                .padding(12).frame(maxHeight: .infinity, alignment: .bottom)
        }
        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
    private func layer(_ name: String, _ size: CGSize) -> some View {
        Image(name).resizable().scaledToFill().frame(width: size.width, height: size.height).clipped()
    }
    private struct Tag: ViewModifier {
        @Environment(\.colorScheme) private var scheme
        func body(content: Content) -> some View {
            content.font(.system(size: 15)).lineLimit(1).fixedSize().foregroundStyle(Palette(scheme).ink).padding(.horizontal, 13).frame(height: 44)
                .background(Palette(scheme).chip, in: Capsule()).shadow(color: .black.opacity(0.12), radius: 8, y: 4)
        }
    }
}

struct SceneButton: View {
    let mode: RoomMode
    var detailed = false
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), on = home.mode == mode.id
        Button { home.run(mode) } label: {
            VStack(alignment: .leading, spacing: 6) {
                Image(systemName: mode.symbol).font(.system(size: 18)).frame(height: 22)
                Text(mode.name).font(.system(size: 15, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.75)
                if detailed { Text(mode.detail).font(.system(size: 14)).opacity(0.85).lineLimit(2, reservesSpace: true).minimumScaleFactor(0.85) }
            }
            .foregroundStyle(on ? .white : p.ink)
            .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: detailed ? 104 : 70, alignment: .leading)
            .background(on ? AnyShapeStyle(p.selection) : detailed ? AnyShapeStyle(p.card) : AnyShapeStyle(p.chip), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }.buttonStyle(Press()).accessibilityAddTraits(on ? .isSelected : [])
    }
}
