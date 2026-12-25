import SwiftUI

@main
struct HomeBotApp: App {
    @State private var home = HomeStore()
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
                    let d = UserDefaults.standard
                    if d.bool(forKey: "offline") { home.startDemo(offline: true) } else { d.bool(forKey: "busy") ? home.startDemo(busy: true) : home.start(demo: d.bool(forKey: "demo")) }
                }
                .onChange(of: phase) { _, now in
                    if now == .background { home.stop() } else if now == .active { home.resume() }
                }
        }
    }
}

enum Page: String, CaseIterable, Identifiable {
    case home, today, lights, routines, air, power, monitor, camera, music, cinema, printer, devices
    var id: String { rawValue }
    var name: String { self == .devices ? "System" : rawValue.capitalized }
    var symbol: String {
        switch self {
        case .home: return "house"
        case .today: return "calendar.day.timeline.left"
        case .lights: return "lamp.table"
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

    var body: some View {
        let p = Palette(scheme), page = shown
        ZStack {
            Backdrop()
            if home.link == .setup || home.link == .badKey && home.entities.isEmpty {
                SetupView()
            } else {
                GeometryReader { g in
                    HStack(spacing: 0) {
                        Sidebar(page: Binding(get: { shown }, set: { self.page = $0 }), resting: $resting, portrait: g.size.width < g.size.height)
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
                .ignoresSafeArea(.keyboard) // the question box is at the top, so nothing has to move for the keyboard
            }
            if let f = home.cinema.open, !resting, !talk.open { FilmPopup(film: f).id(f.id).transition(.opacity) }
            if talk.open { TalkView(talk: talk).transition(.opacity).zIndex(1) }
            if resting { RestView { withAnimation(.easeOut(duration: 0.35)) { resting = false } }.transition(.opacity) }
            if welcoming { WelcomeView { withAnimation(.easeInOut(duration: 0.7)) { welcoming = false } }.transition(.opacity).zIndex(2) }
        }
        .environment(talk)
        .animation(.easeInOut(duration: 0.35), value: talk.open)
        .animation(.easeOut(duration: 0.2), value: home.cinema.open?.id)
        .onChange(of: phase) { _, now in if now == .background { talk.close() } }
        .onChange(of: home.arrived) { _, at in if at != nil { self.page = .home; withAnimation(.easeIn(duration: 0.5)) { welcoming = true }; resting = false } }
        .onAppear { if UserDefaults.standard.bool(forKey: "talk") { talk.begin(home) } }
        .foregroundStyle(p.ink)
        .tint(p.accent)
        .ignoresSafeArea(.container)
    }

    /// A page this home has nothing for gives way to Home.
    private var shown: Page { home.known == nil || home.layout.pages.contains(page) ? page : .home }

    @ViewBuilder private func content(_ page: Page, wide: Bool) -> some View {
        switch page {
        case .home: HomeView(page: $page, wide: wide)
        case .today: TodayPage(wide: wide)
        case .lights: LightsPage(wide: wide)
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
