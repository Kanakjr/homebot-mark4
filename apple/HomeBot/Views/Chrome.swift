import SwiftUI

struct Sidebar: View {
    @Binding var page: Page
    @Binding var resting: Bool
    let portrait: Bool
    @Environment(HomeStore.self) private var home
    @Environment(Talk.self) private var talk
    @Environment(\.colorScheme) private var scheme
    @AppStorage("sidebarWide") private var wideLandscape = true
    @AppStorage("sidebarWidePortrait") private var widePortrait = false
    @AppStorage("theme") private var theme = "light"

    private var wide: Bool { portrait ? widePortrait : wideLandscape }

    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: wide ? .leading : .center, spacing: 0) {
            TimelineView(.everyMinute) { t in
                if wide {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(clockText(t.date)).font(.system(size: 44, weight: .bold)).tracking(-1).lineLimit(1).minimumScaleFactor(0.7)
                            Spacer()
                            collapse
                        }
                        Text(t.date.formatted(.dateTime.weekday(.wide).day().month(.wide))).font(.system(size: 14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
                        Text(home.summary).font(.system(size: 14)).foregroundStyle(p.muted)
                    }.padding(.leading, 8)
                } else {
                    VStack(spacing: 4) { collapse; Text(clockText(t.date)).font(.system(size: 20, weight: .bold)) }
                }
            }
            .padding(.bottom, 14)

            VStack(spacing: 1) { // thirteen pages fit the height of a landscape iPad
                ForEach(home.layout.pages) { item in
                    Button { withAnimation(.easeOut(duration: 0.2)) { page = item } } label: {
                        row(item.symbol, item.name, value(item), selected: page == item)
                    }
                    .buttonStyle(Press()).accessibilityAddTraits(page == item ? .isSelected : [])
                }
            }
            Spacer(minLength: 12)
            Button { talk.begin(home) } label: { row("waveform", "Talk", nil, selected: false) }.buttonStyle(Press()).disabled(home.frozen).opacity(home.frozen ? 0.4 : 1)
            Button { withAnimation(.easeIn(duration: 0.35)) { resting = true } } label: { row("clock", "Rest screen", nil, selected: false) }.buttonStyle(Press())
            if wide {
                Segments(options: [("light", "Light"), ("dark", "Dark"), ("auto", "Auto")], selected: theme, track: p.track, ink: p.ink) { theme = $0 }.padding(.top, 6)
            } else {
                Button { theme = ["light": "dark", "dark": "auto"][theme] ?? "light" } label: {
                    row(["light": "sun.max", "dark": "moon"][theme] ?? "circle.lefthalf.filled", "Appearance: \(theme)", nil, selected: false)
                }.buttonStyle(Press())
            }
        }
        .padding(.vertical, 20).padding(.horizontal, 16)
        .frame(width: wide ? 222 : 90)
    }

    private var collapse: some View {
        Button {
            withAnimation(.spring(duration: 0.36)) { if portrait { widePortrait.toggle() } else { wideLandscape.toggle() } }
        } label: { Image(systemName: "sidebar.left").font(.system(size: 18)).frame(width: 44, height: 44) }
            .buttonStyle(Press()).accessibilityLabel(wide ? "Make the sidebar smaller" : "Make the sidebar larger")
    }

    private func value(_ item: Page) -> String? {
        guard !home.frozen else { return nil }
        switch item {
        case .home, .camera, .cinema: return nil // Cinema is only asked while its page is open
        case .kitchen: return home.kitchen.word()
        case .routines: return home.routines?.paused == true ? "Paused" : nil
        case .today: return home.needs.isEmpty ? nil : "\(home.needs.count) to do"
        case .music: return home.player?.playing == true ? "Playing" : nil
        case .printer: return home.printer.isPrinting ? "\(home.printer.percent)%" : home.printerText
        case .lights: return "\(home.lampsOn) on"
        case .air: return home.purifier?.number("temperature").map { "\(Int($0.rounded()))°" }
        case .power: return home.totalWatts.map { "\(Int($0.rounded())) W" }
        case .monitor: return home.monitorText
        case .devices: return home.checkWord
        }
    }

    @ViewBuilder private func row(_ symbol: String, _ name: String, _ value: String?, selected: Bool) -> some View {
        let p = Palette(scheme)
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 18)).foregroundStyle(selected ? p.accent : p.ink).frame(width: 24)
            if wide {
                Text(name).font(.system(size: 15, weight: .medium)).lineLimit(1).layoutPriority(1)
                Spacer(minLength: 0)
                if let value { Text(value).font(.system(size: 15)).foregroundStyle(p.muted).lineLimit(1).monospacedDigit() }
            }
        }
        .padding(.horizontal, wide ? 13 : 0).frame(maxWidth: .infinity, minHeight: 40)
        .background { if selected { RoundedRectangle(cornerRadius: 15, style: .continuous).fill(p.nav).shadow(color: Color(hex: 0x325096, p.dark ? 0 : 0.10), radius: 10, y: 5) } }
        .accessibilityElement(children: .ignore).accessibilityLabel(value.map { "\(name), \($0)" } ?? name)
    }
}

struct OfflineBanner: View {
    @Environment(HomeStore.self) private var home
    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: home.link == .badKey ? "key.slash" : "wifi.exclamationmark").font(.system(size: 22, weight: .semibold))
            VStack(alignment: .leading, spacing: 2) {
                Text(home.link == .badKey ? "HomeBot didn’t accept the key" : "HomeBot isn’t answering").font(.system(size: 17, weight: .bold))
                Text(detail).font(.system(size: 14))
            }
            Spacer()
            Button { if home.link == .badKey { home.forget() } else { home.tryAgain() } } label: {
                Text(home.link == .badKey ? "Enter a new key" : "Try again").font(.system(size: 15, weight: .bold)).foregroundStyle(Color(hex: 0x7A2E00))
                    .padding(.horizontal, 18).frame(minHeight: 44).background(.white, in: Capsule())
            }.buttonStyle(Press())
        }
        .foregroundStyle(Color(hex: 0x371700))
        .padding(.horizontal, 18).padding(.vertical, 12)
        .background(LinearGradient(colors: [Color(hex: 0xFFC46B), Color(hex: 0xFF9A5C)], startPoint: .leading, endPoint: .trailing), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
    private var detail: String {
        let at = home.lastSeen.map { "These are the readings from \($0.formatted(date: Calendar.current.isDateInToday($0) ? .omitted : .abbreviated, time: .shortened)). " } ?? ""
        return at + (home.lamps.isEmpty ? "" : "Your lamps stay as they are.")
    }
}

struct ToastView: View {
    @Environment(HomeStore.self) private var home
    var body: some View {
        ZStack {
            if let t = home.toast {
                HStack(spacing: 16) {
                    Text(t.text)
                    if t.undo { Button("Undo") { home.undo() }.foregroundStyle(Color(hex: 0x4A3FE0)).frame(minHeight: 44) }
                }
                .font(.system(size: 15, weight: .bold)).foregroundStyle(Color(hex: 0x14213F))
                .padding(.horizontal, 20).frame(minHeight: 50).background(.white, in: Capsule()).shadow(color: .black.opacity(0.22), radius: 18, y: 8)
                .transition(.move(edge: .top).combined(with: .opacity)).id(t.id)
            }
        }
        .animation(.spring(duration: 0.35), value: home.toast)
    }
}

struct RestView: View {
    let wake: () -> Void
    @Environment(HomeStore.self) private var home
    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(hex: 0x0C1430), Color(hex: 0x070B1C), Color(hex: 0x17132E)], startPoint: .topLeading, endPoint: .bottomTrailing).ignoresSafeArea()
            TimelineView(.everyMinute) { t in
                // Drifts a little each minute so a still clock never marks the screen.
                let m = Double(Calendar.current.component(.minute, from: t.date))
                VStack(spacing: 10) {
                    Text(clockText(t.date)).font(.system(size: 210, weight: .bold)).tracking(-6).lineLimit(1).minimumScaleFactor(0.5)
                    Text(t.date.formatted(.dateTime.weekday(.wide).day().month(.wide))).font(.system(size: 26, weight: .medium))
                    Text(line).font(.system(size: 20)).foregroundStyle(Color(hex: 0xA9B8DC)).padding(.top, 8)
                }
                .offset(x: sin(m / 60 * 2 * .pi) * 24, y: cos(m / 60 * 2 * .pi) * 18)
            }
            .foregroundStyle(Color(hex: 0xF3F6FF))
        }
        .contentShape(Rectangle()).onTapGesture { home.expecting = false; wake() }
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isButton).accessibilityHint("Opens the dashboard")
        .overlay(alignment: .bottom) {
            if home.doorText != "No reading" {
                Button { home.expecting.toggle() } label: {
                    Label(home.expecting ? "I’ll welcome you back" : "Welcome me back", systemImage: home.expecting ? "checkmark" : "door.left.hand.open").font(.system(size: 16, weight: .semibold)).padding(.horizontal, 20).frame(minHeight: 48)
                        .foregroundStyle(Color(hex: 0xF3F6FF)).background(.white.opacity(home.expecting ? 0.2 : 0.09), in: Capsule())
                }.buttonStyle(Press()).padding(.bottom, 34).accessibilityHint("Lights the room the next time the door opens")
            }
        }
    }
    private var line: String {
        guard !home.frozen else { return home.summary }
        return [home.summary, home.inside.map { "\($0)° inside" }].compactMap { $0 }.joined(separator: ",  ")
    }
}

/// The first thing on the screen after the door opens: hello, the room as it is, then the dashboard.
struct WelcomeView: View {
    let done: () -> Void
    @Environment(HomeStore.self) private var home
    @State private var step = 0
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        ZStack {
            Color(hex: 0x0C1430)
            LinearGradient(colors: [Color(hex: 0xFFC98A), Color(hex: 0xF58A78), Color(hex: 0x7A5CFF)], startPoint: .topLeading, endPoint: .bottomTrailing).opacity(step > 0 ? 1 : 0)
            VStack(alignment: .leading, spacing: 14) {
                Text(hello).font(.system(size: 84, weight: .bold)).tracking(-2.5).lineLimit(2).minimumScaleFactor(0.5).modifier(Rise(on: step > 0, still: still))
                Text(news).font(.system(size: 28, weight: .medium)).lineSpacing(5).fixedSize(horizontal: false, vertical: true).modifier(Rise(on: step > 1, still: still))
            }.foregroundStyle(.white).frame(maxWidth: 820, alignment: .leading).padding(60).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
        .ignoresSafeArea().contentShape(Rectangle()).onTapGesture(perform: done).accessibilityElement(children: .combine).accessibilityAddTraits(.isButton)
        .task {
            withAnimation(.easeOut(duration: 1.1)) { step = 1 }
            try? await Task.sleep(for: .seconds(0.8)); withAnimation(.easeOut(duration: 0.8)) { step = 2 }
            try? await Task.sleep(for: .seconds(4)); if !Task.isCancelled { done() }
        }
    }
    private struct Rise: ViewModifier {
        let on: Bool, still: Bool
        func body(content: Content) -> some View { content.opacity(on ? 1 : 0).offset(y: on || still ? 0 : 26) }
    }
    private var hello: String {
        let h = Calendar.current.component(.hour, from: Date())
        let part = h < 5 ? "Welcome back" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
        return part + (home.person.map { ", \($0)" } ?? "")
    }
    private var news: String {
        let air = home.inside.map { "It’s \($0)° inside" }
        let lamps = home.lampsOn == 0 ? nil : home.lampsOn == 1 ? (home.lamps.count == 1 ? "the lamp is on" : "one lamp is on") : "the lamps are on"
        let first = [air, lamps].compactMap { $0 }.joined(separator: " and ")
        return first.isEmpty ? "" : first.prefix(1).uppercased() + first.dropFirst() + "."
    }
}

struct SetupView: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var address = UserDefaults.standard.string(forKey: "origin") ?? Server.suggested
    @State private var key = ""
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        let p = Palette(scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Connect to HomeBot").font(.system(size: 34, weight: .bold))
                Text("Enter your server’s address and key once. The key is kept in this iPad’s Keychain.").font(.system(size: 17)).foregroundStyle(p.muted)
                field("Address") { TextField("my-mac.local:8321", text: $address).keyboardType(.URL).textContentType(.URL) }
                field("Key") { SecureField("Paste the HomeBot key", text: $key) }
                if let problem { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.system(size: 15, weight: .semibold)).foregroundStyle(p.warn) }
                Button(action: connect) {
                    HStack { if busy { ProgressView().tint(.white) }; Text(busy ? "Connecting…" : "Connect") }
                        .font(.system(size: 17, weight: .bold)).foregroundStyle(.white).frame(maxWidth: .infinity, minHeight: 54)
                        .background(p.selection, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                }.buttonStyle(Press()).disabled(busy)
                Button("Look around with a sample home") { home.startDemo() }.font(.system(size: 16, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 44)
            }
            .card(p.card, padding: 32).frame(maxWidth: 520).padding(.vertical, 80).frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func field(_ label: String, @ViewBuilder _ input: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 14, weight: .semibold))
            input().font(.system(size: 17)).autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.go).onSubmit(connect)
                .padding(.horizontal, 16).frame(height: 52).background(Palette(scheme).track, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
    }

    private func connect() {
        guard !busy else { return }
        guard let url = Server.parse(address) else { problem = "That isn’t an address HomeBot can use. Outside your home it must start with https://."; return }
        let k = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !k.isEmpty else { problem = "Enter the key too."; return }
        busy = true; problem = nil
        Task {
            let s = Server(origin: url, key: k)
            switch await home.check(s) {
            case nil: s.save(); key = ""; home.connect(s)
            case .badKey: problem = "HomeBot didn’t accept that key."
            case .unreachable: problem = "HomeBot didn’t answer. If iPadOS asked about devices on your local network, allow it and connect again."
            case .said(let words): problem = words
            case .server(let code): problem = "HomeBot answered with an error (\(code)). Try again in a moment."
            }
            busy = false
        }
    }
}
