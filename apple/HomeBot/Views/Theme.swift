import SwiftUI

extension Color {
    init(hex: UInt32, _ alpha: Double = 1) {
        self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, opacity: alpha)
    }
    /// Mixed with a little cream (or another colour), so a bright colour suits the theme.
    func softened(_ share: Double, with hex: UInt32 = 0xFFF1DC) -> Color {
        let own = resolve(in: EnvironmentValues()), s = Float(share)
        func part(_ c: Float, _ shift: UInt32) -> Double { Double(c * (1 - s) + Float(hex >> shift & 255) / 255 * s) }
        return Color(.sRGB, red: part(own.red, 16), green: part(own.green, 8), blue: part(own.blue, 0))
    }
}

/// Bright by day; Room's navy by night.
struct Palette {
    let dark: Bool
    init(_ s: ColorScheme) { dark = s == .dark }

    var ink: Color { dark ? Color(hex: 0xF3F6FF) : Color(hex: 0x14213F) }
    var muted: Color { dark ? Color(hex: 0xA9B8DC) : Color(hex: 0x566483) }
    var track: Color { dark ? Color(hex: 0xA0B9FF, 0.13) : Color(hex: 0xE9EEF8) }
    var accent: Color { dark ? Color(hex: 0x8FB4FF) : Color(hex: 0x2F6BFF) }
    var ok: Color { dark ? Color(hex: 0x6FE3B2) : Color(hex: 0x0B7A53) }
    var warn: Color { dark ? Color(hex: 0xFFBE6B) : Color(hex: 0xB04A00) }
    var nav: Color { dark ? Color(hex: 0xA0B9FF, 0.16) : .white }
    var chip: Color { dark ? Color(hex: 0x141D3A, 0.88) : Color(hex: 0xFFFFFF, 0.94) }
    var segment: Color { dark ? Color(hex: 0xEEF3FF) : .white }
    static let segmentInk = Color(hex: 0x16224A)

    private func diagonal(_ stops: [Gradient.Stop]) -> LinearGradient { LinearGradient(stops: stops, startPoint: .topLeading, endPoint: .bottomTrailing) }
    private func diagonal(_ c: UInt32...) -> LinearGradient { LinearGradient(colors: c.map { Color(hex: $0) }, startPoint: .topLeading, endPoint: .bottomTrailing) }
    var card: LinearGradient { dark ? diagonal(0x22335F, 0x17244A) : diagonal(0xFFFFFF, 0xFFFFFF) }
    var selection: LinearGradient { dark ? diagonal(0x456FE8, 0x7A5CFF) : diagonal(0x2F6BFF, 0x7A4DFF) }
    var lights: LinearGradient {
        dark ? card : diagonal([.init(color: Color(hex: 0xFFE9C4), location: 0), .init(color: Color(hex: 0xFFC98F), location: 0.55), .init(color: Color(hex: 0xFF9F7D), location: 1)])
    }
    var air: LinearGradient {
        dark ? card : diagonal([.init(color: Color(hex: 0x2C70E0), location: 0), .init(color: Color(hex: 0x1C7FC0), location: 0.6), .init(color: Color(hex: 0x14829A), location: 1)])
    }
    var lightsInk: Color { dark ? ink : Color(hex: 0x371700) }
    var lightsMuted: Color { dark ? muted : Color(hex: 0x6A3A1C) }
    var airInk: Color { dark ? ink : .white }
    var airMuted: Color { dark ? muted : Color(hex: 0xFFFFFF, 0.92) }
    var dial: LinearGradient { dark ? diagonal(0x3F8CFF, 0x66E6E0) : diagonal(0xFFFFFF, 0xFFFFFF) }
    var bars: LinearGradient {
        LinearGradient(colors: dark ? [Color(hex: 0x6FA3FF), Color(hex: 0x3D63D8)] : [Color(hex: 0x7FE0B4), Color(hex: 0x36B58F)], startPoint: .top, endPoint: .bottom)
    }
    var barNow: LinearGradient {
        LinearGradient(colors: dark ? [Color(hex: 0xFFD08A), Color(hex: 0xFF8F4D)] : [Color(hex: 0xFFC14D), Color(hex: 0xFF7A3D)], startPoint: .top, endPoint: .bottom)
    }
}

struct Backdrop: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        GeometryReader { g in
            if scheme == .dark {
                LinearGradient(stops: [.init(color: Color(hex: 0x101B3C), location: 0), .init(color: Color(hex: 0x0C1430), location: 0.55), .init(color: Color(hex: 0x1B1838), location: 1)],
                               startPoint: .topLeading, endPoint: .bottomTrailing)
            } else {
                ZStack {
                    Color(hex: 0xEEF2FB)
                    RadialGradient(colors: [Color(hex: 0xFFE1D2), Color(hex: 0xFFE1D2, 0)], center: .topTrailing, startRadius: 0, endRadius: g.size.width * 0.5)
                    RadialGradient(colors: [Color(hex: 0xCFE6FF), Color(hex: 0xCFE6FF, 0)], center: .bottomLeading, startRadius: 0, endRadius: g.size.width * 0.5)
                }
            }
        }
        .ignoresSafeArea()
    }
}

struct CardStyle<Fill: ShapeStyle>: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    let fill: Fill
    var padding: CGFloat = 18
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)
        content.padding(padding)
            .background(shape.fill(fill).shadow(color: Color(hex: 0x325096, scheme == .dark ? 0 : 0.10), radius: 15, y: 10))
            .overlay { if scheme == .dark { shape.strokeBorder(Color.white.opacity(0.06)) } }
            .contentShape(shape)
    }
}

extension View {
    func card(_ fill: some ShapeStyle, padding: CGFloat = 18) -> some View { modifier(CardStyle(fill: fill, padding: padding)) }
    /// Out-of-date readings: visible, but plainly not live and not touchable.
    func frozen(_ on: Bool) -> some View { saturation(on ? 0.15 : 1).opacity(on ? 0.6 : 1).allowsHitTesting(!on).disabled(on) }
}

struct Press: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var still
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(Rectangle())
            .scaleEffect(configuration.isPressed && !still ? 0.97 : 1).opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.spring(duration: 0.2), value: configuration.isPressed)
    }
}

struct CardTitle: View {
    let text: String
    var open: (() -> Void)?
    var body: some View {
        if let open {
            Button(action: open) {
                HStack(spacing: 7) { Text(text); Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)).opacity(0.7) }.frame(minHeight: 44)
            }.buttonStyle(Press()).font(.system(size: 17, weight: .bold))
        } else {
            Text(text).font(.system(size: 17, weight: .bold)).frame(minHeight: 44)
        }
    }
}

struct Segments: View {
    let options: [(id: String, name: String)]
    let selected: String?
    let track: Color
    let ink: Color
    var pick: (String) -> Void
    @Environment(\.colorScheme) private var scheme
    @Namespace private var space
    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.id) { o in
                Button { pick(o.id) } label: {
                    Text(o.name).font(.system(size: 14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
                        .foregroundStyle(o.id == selected ? Palette.segmentInk : ink)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background { if o.id == selected { RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Palette(scheme).segment).matchedGeometryEffect(id: "on", in: space) } }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityAddTraits(o.id == selected ? .isSelected : [])
            }
        }
        .padding(3).background(track, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .animation(.spring(duration: 0.3), value: selected)
    }
}

func clockText(_ d: Date) -> String { d.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute()) }
