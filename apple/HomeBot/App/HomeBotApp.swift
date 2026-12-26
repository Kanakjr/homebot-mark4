import SwiftUI

@main
struct HomeBotApp: App {
    private static let store = HomeStore.launch() // once, however often the app struct is made
    @State private var home = HomeBotApp.store
    @Environment(\.scenePhase) private var phase
    // Every setting can also be given at launch, e.g. `-demo YES -theme dark -page lights`.
    @AppStorage("theme") private var theme = "light"

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(home)
                .preferredColorScheme(theme == "dark" ? .dark : theme == "light" ? .light : nil)
                .statusBarHidden()
                .persistentSystemOverlays(.hidden)
                .onAppear {
                    UIApplication.shared.isIdleTimerDisabled = true // it is a wall display
                }
                .onChange(of: phase) { _, now in
                    if now == .background { home.background() } else if now == .active { home.resume() }
                }
        }
    }
}

enum Page: String, CaseIterable, Identifiable {
    case home, today, kitchen, lights, routines, air, power, monitor, camera, music, cinema, printer, devices
    var id: String { rawValue }
    var name: String { self == .devices ? "System" : rawValue.capitalized }
    var symbol: String {
        switch self {
        case .home: return "house"
        case .today: return "calendar.day.timeline.left"
        case .lights: return "lamp.table"
        case .kitchen: return "frying.pan"
        case .routines: return "timer"
        case .air: return "wind"
        case .power: return "bolt"
        case .monitor: return "display"
        case .camera: return "video"
        case .music: return "music.note"
        case .cinema: return "film"
        case .printer: return "cube.transparent"
        case .devices: return "server.rack"
        }
    }
}

struct RootView: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var page = Page(rawValue: UserDefaults.standard.string(forKey: "page") ?? "") ?? .home
    @State private var resting = UserDefaults.standard.bool(forKey: "rest")
    @State private var talk = Talk()
    @State private var welcoming = UserDefaults.standard.bool(forKey: "welcome")
    @Environment(\.scenePhase) private var phase

    private var cooking: Bool { home.kitchen.following && home.kitchen.state?.cook != nil && !resting && !talk.open }

    var body: some View {
        let p = Palette(scheme), page = shown
        ZStack {
            Backdrop()
            if home.link == .setup || home.link == .badKey && home.entities.isEmpty {
                SetupView()
            } else {
                GeometryReader { g in
                    HStack(spacing: 0) {
                        Sidebar(page: timed, resting: $resting, portrait: g.size.width < g.size.height)
                        VStack(spacing: 14) {
                            if home.frozen { OfflineBanner() }
                            // Nothing runs behind the rest screen, least of all a camera.
                            Group { if home.known == nil { Waiting() } else if !resting && !talk.open { content(page, wide: g.size.width > g.size.height && g.size.width > 950) } else { Color.clear } }
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        }
                        .padding(.vertical, 18).padding(.trailing, 20)
                        .overlay(alignment: .top) { ToastView().padding(.top, 19) }
                    }
                }
                .accessibilityHidden(cooking) // or VoiceOver would press what lies under the cook-along
                .ignoresSafeArea(.keyboard) // the question box is at the top, so nothing has to move for the keyboard
                .onAppear { home.showing() }
            }
            if let f = home.cinema.open, !resting, !talk.open { FilmPopup(film: f).id(f.id).transition(.opacity) }
            if cooking { CookView().accessibilityAddTraits(.isModal).transition(.opacity) }
            if talk.open { TalkView(talk: talk).transition(.opacity).zIndex(1) }
            if resting { RestView { withAnimation(.easeOut(duration: 0.35)) { resting = false } }.transition(.opacity) }
            if welcoming { WelcomeView { withAnimation(.easeInOut(duration: 0.7)) { welcoming = false } }.transition(.opacity).zIndex(2) }
        }
        .environment(talk)
        .animation(.easeInOut(duration: 0.35), value: talk.open)
        .animation(.easeOut(duration: 0.2), value: home.cinema.open?.id)
        .animation(.easeInOut(duration: 0.3), value: home.kitchen.following)
        // A recipe that was started by voice opens when the talk ends.
        .onChange(of: talk.open) { _, on in if !on { Task { let k = home.kitchen, was = k.state?.cook?.recipe; await k.load(home); if let now = k.state?.cook?.recipe, now != was { k.following = true } } } }
        .onChange(of: phase) { _, now in if now == .background { talk.close() } }
        .onChange(of: self.page) { _, now in
            // How long until the new page has something real on it.
            Task { for _ in 0..<600 where Speed.waiting(.page) && self.page == now { if home.has(now) { Speed.done(.page); return }; try? await Task.sleep(for: .milliseconds(16)) } }
        }
        .onChange(of: home.arrived) { _, at in if at != nil { self.page = .home; withAnimation(.easeIn(duration: 0.5)) { welcoming = true }; resting = false } }
        .onAppear { if UserDefaults.standard.bool(forKey: "talk") { talk.begin(home) } }
        .foregroundStyle(p.ink)
        .tint(p.accent)
        .ignoresSafeArea(.container)
    }

    /// A page this home has nothing for gives way to Home.
    private var shown: Page { home.known == nil || home.layout.pages.contains(page) ? page : .home }

    /// Every way of switching page goes through here, to start the clock.
    private var timed: Binding<Page> { Binding(get: { shown }, set: { if $0 != shown { Speed.start(.page, $0.rawValue) }; self.page = $0 }) }

    @ViewBuilder private func content(_ page: Page, wide: Bool) -> some View {
        switch page {
        case .home: HomeView(page: timed, wide: wide)
        case .today: TodayPage(wide: wide)
        case .lights: LightsPage(wide: wide)
        case .kitchen: KitchenPage(wide: wide)
        case .routines: RoutinesPage(wide: wide)
        case .air: AirPage(wide: wide)
        case .power: PowerPage(wide: wide)
        case .monitor: MonitorPage(wide: wide)
        case .camera: CameraPage()
        case .music: MusicPage(wide: wide)
        case .cinema: CinemaPage(wide: wide)
        case .printer: PrinterPage(wide: wide)
        case .devices: SystemPage()
        }
    }
}

/// Before HomeBot has ever said what this home has.
struct Waiting: View {
    @Environment(HomeStore.self) private var home
    var body: some View {
        VStack(spacing: 14) { if !home.frozen { ProgressView(); Text("Connecting…").font(.system(size: 17, weight: .semibold)) } }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
