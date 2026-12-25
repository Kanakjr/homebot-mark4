import SwiftUI

struct MonitorPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            PageTitle(text: "Monitor")
            if let m = home.monitor {
                if wide { HStack(spacing: 14) { MonitorPicture(m: m).frame(maxHeight: .infinity).card(p.card, padding: 28); MonitorControls(m: m).frame(width: 430) }.fixedSize(horizontal: false, vertical: true) }
                else { MonitorPicture(m: m).frame(maxWidth: 560).frame(maxWidth: .infinity).card(p.card, padding: 28); MonitorControls(m: m).fixedSize(horizontal: false, vertical: true) }
            } else {
                Text("The monitor isn’t answering. Check that it has power and is connected to the Mac.").font(.system(size: 17)).foregroundStyle(p.muted).padding(12).card(p.card)
            }
        }.frozen(home.frozen)
    }
}

/// The monitor as it is now: what it shows, and how bright.
struct MonitorPicture: View {
    let m: Monitor
    var body: some View {
        let colours: [UInt32] = !m.on ? [0x20263A, 0x141828] : m.showsXbox ? [0x2FBF71, 0x0E6B4B] : [0x4E8BFF, 0x7A5CFF]
        VStack(spacing: 0) {
            ZStack {
                LinearGradient(colors: colours.map { Color(hex: $0) }, startPoint: .topLeading, endPoint: .bottomTrailing)
                Color.black.opacity(m.on ? 0.5 * (1 - Double(m.brightness) / 100) : 0)
                VStack(spacing: 10) {
                    Image(systemName: !m.on ? "power" : m.showsXbox ? "gamecontroller.fill" : m.showsMac ? "desktopcomputer" : "display").font(.system(size: 46, weight: .medium))
                    Text(m.on ? m.source : "Off").font(.system(size: 24, weight: .bold))
                }.foregroundStyle(.white.opacity(m.on ? 1 : 0.55))
            }
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous)).padding(9)
            .background(Color(hex: 0x10141F), in: RoundedRectangle(cornerRadius: 22, style: .continuous)).aspectRatio(16 / 9, contentMode: .fit)
            Rectangle().fill(Color(hex: 0x8A93A8)).frame(width: 74, height: 34)
            Capsule().fill(Color(hex: 0x9AA3B8)).frame(width: 190, height: 11)
        }.animation(.easeOut(duration: 0.3), value: m).accessibilityHidden(true)
    }
}

struct MonitorControls: View {
    let m: Monitor
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 22) {
            HStack {
                VStack(alignment: .leading, spacing: 1) { Text("Monitor").font(.system(size: 19, weight: .bold)); Text(m.on ? "On" : "Off").font(.system(size: 15)).foregroundStyle(p.muted) }
                Spacer()
                BigSwitch(on: m.on, tint: p.accent, off: p.track) { home.setMonitor(on: !m.on) }.accessibilityLabel("Monitor")
            }
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Show").font(.system(size: 16, weight: .semibold))
                    HStack(spacing: 10) {
                        source("Mac", "desktopcomputer", m.macInput, m.showsMac)
                        source("Xbox", "gamecontroller.fill", Monitor.xboxInput, m.showsXbox)
                    }
                    if let a = m.advice { Label(a, systemImage: "exclamationmark.circle").font(.system(size: 15)).foregroundStyle(p.warn).fixedSize(horizontal: false, vertical: true) }
                }
                level("Brightness", m.brightness, LinearGradient(colors: [Color(hex: 0xFFC46B), Color(hex: 0xFF8F4D)], startPoint: .leading, endPoint: .trailing)) { home.setMonitor(brightness: $0) }
                VStack(alignment: .leading, spacing: 10) {
                    HStack { Text("Volume").fontWeight(.semibold); Spacer(); Text(m.muted ? "Muted" : "\(m.volume)%").fontWeight(.bold).monospacedDigit() }.font(.system(size: 16))
                    HStack(spacing: 10) {
                        Button { home.setMonitor(muted: !m.muted) } label: {
                            Image(systemName: m.muted ? "speaker.slash.fill" : "speaker.wave.2.fill").font(.system(size: 17)).foregroundStyle(m.muted ? .white : p.ink).frame(width: 52, height: 44)
                                .background(m.muted ? AnyShapeStyle(p.selection) : AnyShapeStyle(p.track), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }.buttonStyle(Press()).accessibilityLabel("Mute").accessibilityValue(m.muted ? "On" : "Off")
                        slider("Volume", m.volume, LinearGradient(colors: [Color(hex: 0xB065C8), Color(hex: 0x7A5CFF)], startPoint: .leading, endPoint: .trailing)) { home.setMonitor(volume: $0) }.opacity(m.muted ? 0.45 : 1)
                    }
                }
            }.disabled(!m.on).opacity(m.on ? 1 : 0.4)
        }.frame(maxHeight: .infinity).card(p.card, padding: 22).animation(.easeOut(duration: 0.2), value: m)
    }
    private func source(_ name: String, _ symbol: String, _ input: String, _ on: Bool) -> some View {
        let p = Palette(scheme)
        return Button { home.setMonitor(input: input) } label: {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 21)).frame(width: 28)
                VStack(alignment: .leading, spacing: 1) { Text(name).font(.system(size: 17, weight: .semibold)); Text(input).font(.system(size: 14)).opacity(0.8) }
                Spacer(minLength: 0)
            }.foregroundStyle(on ? .white : p.ink).padding(.horizontal, 16).frame(height: 68).background(on ? AnyShapeStyle(p.selection) : AnyShapeStyle(p.track), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }.buttonStyle(Press()).accessibilityLabel("Show the \(name)").accessibilityAddTraits(on ? .isSelected : [])
    }
    private func level(_ name: String, _ v: Int, _ fill: LinearGradient, _ change: @escaping (Int) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Text(name).fontWeight(.semibold); Spacer(); Text("\(v)%").fontWeight(.bold).monospacedDigit() }.font(.system(size: 16))
            slider(name, v, fill, change)
        }
    }
    private func slider(_ name: String, _ v: Int, _ fill: LinearGradient, _ change: @escaping (Int) -> Void) -> some View {
        DimSlider(value: v, name: name, fill: AnyShapeStyle(fill), track: Palette(scheme).track, thumb: .white, label: "Monitor \(name.lowercased())", change: change)
    }
}
