import SwiftUI

private let night = Color(hex: 0x0A1024)
private let gold = Color(hex: 0xFFC14D)
private let moods = [("all", "All"), ("scary", "Scary"), ("funny", "Funny"), ("hindi", "Hindi"), ("short", "Under 2 hours")]
private let allMoods = moods + [("anime", "Anime"), ("saved", "Saved")]

/// The title as its own lettering, or in plain words when there is none.
struct FilmLogo: View {
    let id, title: String
    var width: CGFloat = 250, height: CGFloat = 104
    @State private var image: UIImage?
    var body: some View {
        Group {
            if let i = image ?? Pictures.known(FilmArt.logo.url(id)) { Image(uiImage: i).resizable().scaledToFit().shadow(color: .black.opacity(0.5), radius: 8) }
            else { Text(title).font(.system(size: 32, weight: .bold)).lineLimit(2).minimumScaleFactor(0.7) }
        }.frame(maxWidth: width, maxHeight: height, alignment: .bottomLeading)
            .task(id: id) { image = nil; if let u = FilmArt.logo.url(id), let i = await Pictures.load(u), !Task.isCancelled { image = i } }
            .accessibilityElement().accessibilityLabel(title)
    }
}

struct MovieLights: View {
    var icon = false
    @Environment(HomeStore.self) private var home
    var body: some View {
        if let m = home.modes.first(where: { $0.id == "movie" }) {
            let on = home.mode == "movie"
            Button { home.run(m) } label: {
                Group {
                    if icon { Image(systemName: on ? "lightbulb.led.fill" : "lightbulb.led").font(.system(size: 19, weight: .semibold)).foregroundStyle(on ? Color(hex: 0x6A3200) : .white).frame(width: 46, height: 46).background(on ? Color(hex: 0xFFDFA0) : .white.opacity(0.2), in: Circle()) }
                    else { Label(on ? "Movie lights on" : "Movie lights", systemImage: on ? "lightbulb.led.fill" : "lightbulb.led").font(.system(size: 15, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8).foregroundStyle(Color(hex: 0x6A3200)).padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 50).background(Color(hex: 0xFFDFA0), in: Capsule()) }
                }
            }.buttonStyle(Press()).accessibilityLabel("Movie lights").accessibilityValue(on ? "On" : "")
        }
    }
}

// MARK: The page

struct CinemaPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var mood = "all"
    @State private var kind = "both"
    @State var all = false
    @State var remote = false
    @State private var text = ""
    @State private var query = ""

    private var c: CinemaStore { home.cinema }
    private var playing: CinemaScreen.Playing? { c.screen?.playing }

    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            HStack(spacing: 10) {
                PageTitle(text: "Cinema")
                search.frame(width: wide ? 330 : 280)
                screens
            }
            if let problem = c.problem {
                VStack(spacing: 14) {
                    Image(systemName: "film").font(.system(size: 34)).foregroundStyle(p.muted)
                    Text(problem).font(.system(size: 17, weight: .medium)).multilineTextAlignment(.center)
                    Button { c.problem = nil; Task { await c.loadShelf(home) } } label: { Text("Try again").font(.system(size: 16, weight: .bold)).foregroundStyle(.white).padding(.horizontal, 24).frame(height: 50).background(p.selection, in: Capsule()) }.buttonStyle(Press())
                }.frame(maxWidth: .infinity, maxHeight: .infinity).card(p.card)
            } else if remote, playing != nil, c.starting == nil {
                FullRemote { withAnimation(.easeOut(duration: 0.25)) { remote = false } }
            } else {
                if all || !query.isEmpty { grid } else { front }
                if playing != nil || c.starting != nil { PlayerBar(wide: wide) { withAnimation(.easeOut(duration: 0.25)) { remote = true } } }
            }
        }
        .animation(.easeOut(duration: 0.25), value: playing == nil && c.starting == nil)
        .frozen(home.frozen)
        .task(id: home.canLoad) { while home.canLoad && !Task.isCancelled { let ok = await c.loadShelf(home); try? await Task.sleep(for: ok ? .seconds(300) : .seconds(15)) } }
        .task(id: home.canLoad) { while home.canLoad && !Task.isCancelled { await c.loadScreens(home); try? await Task.sleep(for: .seconds(c.starting != nil ? 1.5 : playing != nil ? 3 : 5)) } }
        .task(id: "\(home.canLoad)\(rowKey)") { if home.canLoad { await c.loadRow(home, mood: mood, type: type, query: query) } }
        .task(id: text) {
            let t = text.trimmingCharacters(in: .whitespaces)
            if t.count >= 2 { try? await Task.sleep(for: .milliseconds(450)) }
            if !Task.isCancelled { query = t.count >= 2 ? t : ""; if t.count >= 2 { remote = false } }
        }
        .onChange(of: playing == nil && c.starting == nil) { _, gone in if gone { remote = false } }
        .onDisappear { c.open = nil }
    }
    private var type: String? { all ? ["films": "movie", "series": "series"][kind] : nil }
    private var rowKey: String { CinemaStore.key(mood, type, query) }

    private var search: some View {
        let p = Palette(scheme)
        return HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 17, weight: .semibold)).foregroundStyle(p.muted)
            TextField("", text: $text, prompt: Text("Search films and series").foregroundStyle(p.muted)).font(.system(size: 16, weight: .medium)).submitLabel(.search).autocorrectionDisabled().accessibilityLabel("Search films and series")
            if !text.isEmpty { Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(p.muted).frame(width: 40, height: 44) }.buttonStyle(Press()).accessibilityLabel("Clear the search") }
        }.padding(.leading, 17).padding(.trailing, 6).frame(height: 46).background(p.nav, in: Capsule())
    }
    private var screens: some View {
        Menu {
            ForEach(c.screens ?? []) { s in Button { c.choose(s) } label: { if s.id == c.screen?.id { Label(s.name, systemImage: "checkmark") } else { Text(s.name) } } }
            if c.screens?.isEmpty != false { Text("Open Cinema on the Mac or a phone to play there") }
        } label: {
            Label(c.screen?.name ?? "No screen", systemImage: c.screen?.desktop != false ? "display" : "iphone").font(.system(size: 15, weight: .bold)).lineLimit(1).foregroundStyle(Palette(scheme).ink)
                .padding(.horizontal, 17).frame(maxWidth: 190).frame(height: 46).background(Palette(scheme).nav, in: Capsule()).fixedSize()
        }.accessibilityLabel("Play on \(c.screen?.name ?? "no screen")")
    }

    // MARK: Front

    @ViewBuilder private var front: some View {
        let p = Palette(scheme)
        HStack(spacing: 14) {
            CarryOn()
            VStack(alignment: .leading, spacing: 12) {
                Text("New episodes").font(.system(size: 17, weight: .bold))
                if let e = c.shelf?.episodes, !e.isEmpty { ForEach(Array(e.prefix(3).enumerated()), id: \.offset) { ComingRow(e: $0.element) } }
                else if c.shelf != nil { Text("Nothing in the next two weeks for the series you watch.").font(.system(size: 15)).foregroundStyle(p.muted) }
                Spacer(minLength: 0)
            }.frame(width: wide ? 256 : 226, alignment: .leading).frame(maxHeight: .infinity).card(p.card)
        }.frame(height: 318)
        VStack(alignment: .leading, spacing: 13) {
            let title = HStack(spacing: 12) {
                Text("For you tonight").font(.system(size: 20, weight: .bold)).fixedSize()
                Button { withAnimation(.easeOut(duration: 0.25)) { all = true } } label: { Label("See all", systemImage: "square.grid.2x2").font(.system(size: 14, weight: .bold)).foregroundStyle(p.accent).fixedSize().frame(minHeight: 44).contentShape(Rectangle()) }.buttonStyle(Press())
            }
            let picks = HStack(spacing: 8) { ForEach(moods, id: \.0) { m in Pick(text: m.1, on: mood == m.0, height: 40) { mood = m.0 } } }
            ViewThatFits(in: .horizontal) { HStack { title; Spacer(minLength: 12); picks }; VStack(alignment: .leading, spacing: 6) { title; picks } }
            GeometryReader { g in
                let two = g.size.height > 520, h = two ? (g.size.height - 16) / 2 : g.size.height, notes = h > 270, w = (h - (notes ? 50 : 28)) / 1.42
                films { list in
                    ScrollView(.horizontal) {
                        LazyHGrid(rows: Array(repeating: GridItem(.fixed(h), spacing: 16, alignment: .top), count: two ? 2 : 1), spacing: 13) { ForEach(list) { PosterCard(film: $0, width: w, note: notes) } }
                    }.scrollIndicators(.hidden).scrollClipDisabled()
                }
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(18)
            .background(p.card).clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
    }

    // MARK: Everything

    private var grid: some View {
        let p = Palette(scheme)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 8) {
                Button { withAnimation(.easeOut(duration: 0.25)) { all = false; text = ""; query = ""; if !moods.contains(where: { $0.0 == mood }) { mood = "all" } } } label: { Label("Back", systemImage: "chevron.left").font(.system(size: 15, weight: .bold)).foregroundStyle(p.accent).frame(minHeight: 44) }.buttonStyle(Press()).padding(.trailing, 6)
                if query.isEmpty {
                    ScrollView(.horizontal) { HStack(spacing: 8) { ForEach(allMoods, id: \.0) { m in Pick(text: m.1, on: mood == m.0) { mood = m.0 } } } }.scrollIndicators(.hidden)
                    Segments(options: [("both", "Both"), ("films", "Films"), ("series", "Series")], selected: kind, track: p.track, ink: p.ink) { kind = $0 }.frame(width: 220)
                } else { Text("Results for “\(query)”").font(.system(size: 20, weight: .bold)).lineLimit(1); Spacer() }
            }
            films { list in
                ScrollView {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14, alignment: .top), count: wide ? 6 : 4), spacing: 20) { ForEach(list) { PosterCard(film: $0, note: true) } }.padding(.bottom, 14)
                }.scrollIndicators(.hidden).scrollDismissesKeyboard(.immediately).id(rowKey)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).card(p.card, padding: 20)
    }

    @ViewBuilder private func films<V: View>(@ViewBuilder _ show: @escaping ([Film]) -> V) -> some View {
        let p = Palette(scheme)
        if let list = c.rows[rowKey], !list.isEmpty { show(list).id(rowKey) } else {
            VStack(spacing: 12) {
                if c.rows[rowKey] != nil { Text(!query.isEmpty ? "No film or series with that name." : mood == "saved" ? "Nothing saved yet. Tap a film, then Save." : "Nothing here tonight. Try another one.") }
                else if c.failed.contains(rowKey) {
                    Text("These didn’t load.")
                    Button { Task { await c.loadRow(home, mood: mood, type: type, query: query) } } label: { Text("Try again").foregroundStyle(p.accent).frame(minHeight: 44) }.buttonStyle(Press())
                } else { ProgressView() }
            }.font(.system(size: 16, weight: .medium)).foregroundStyle(p.muted).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

struct PosterCard: View {
    let film: Film
    var width: CGFloat?
    let note: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        Button { home.cinema.open = film } label: {
            VStack(alignment: .leading, spacing: 5) {
                WebPicture(url: FilmArt.poster.url(film.id), symbol: "film").aspectRatio(1 / 1.42, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 17, style: .continuous)).shadow(color: .black.opacity(0.18), radius: 8, y: 5)
                Text(film.title).font(.system(size: note ? 15 : 13, weight: .semibold)).lineLimit(1).padding(.top, 2)
                if note { Text(film.note).font(.system(size: 14, weight: .medium)).foregroundStyle(Palette(scheme).muted).lineLimit(1) }
            }.frame(width: width)
        }.buttonStyle(Press()).accessibilityElement(children: .ignore).accessibilityLabel("\(film.title), \(film.note)").accessibilityAddTraits(.isButton)
    }
}

struct ComingRow: View {
    let e: Coming
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        HStack(spacing: 12) {
            Button { home.cinema.open = Film(id: e.id, type: "series", title: e.title) } label: {
                HStack(spacing: 12) {
                    WebPicture(url: FilmArt.poster.url(e.id), symbol: "film").frame(width: 48, height: 71).clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e.title).font(.system(size: 15, weight: .semibold)); ViewThatFits(in: .horizontal) { Text("Season \(e.season), episode \(e.episode)"); Text("S\(e.season), episode \(e.episode)") }.font(.system(size: 13)).foregroundStyle(p.muted)
                        Text(e.when()).font(.system(size: 13, weight: .bold)).foregroundStyle(e.out ? p.ok : p.muted)
                    }.lineLimit(1)
                    Spacer(minLength: 0)
                }
            }.buttonStyle(Press()).accessibilityElement(children: .combine)
            if e.out {
                Button { home.cinema.play(home, e.id, "series", e.title, season: e.season, episode: e.episode) } label: { Image(systemName: "play.fill").font(.system(size: 15)).foregroundStyle(.white).frame(width: 44, height: 44).background(p.selection, in: Circle()) }
                    .buttonStyle(Press()).accessibilityLabel("Play \(e.title)")
            }
        }
    }
}

/// What was left half seen, one picture at a time.
struct CarryOn: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var at: String?
    var body: some View {
        let c = home.cinema, on = c.screen?.playing?.id
        let list = (c.shelf?.continue ?? []).filter { $0.id != on }.prefix(6)
        Group {
            if !list.isEmpty {
                ScrollView(.horizontal) { LazyHStack(spacing: 0) { ForEach(list) { g in hero(g).containerRelativeFrame(.horizontal) } }.scrollTargetLayout() }
                    .scrollTargetBehavior(.paging).scrollIndicators(.hidden).scrollPosition(id: $at)
                    .overlay(alignment: .bottomTrailing) {
                        if list.count > 1 { HStack(spacing: 7) { ForEach(list) { g in Capsule().fill(.white.opacity((at ?? list.first?.id) == g.id ? 1 : 0.45)).frame(width: (at ?? list.first?.id) == g.id ? 20 : 7, height: 7) } }.padding(26).accessibilityHidden(true).animation(.easeOut(duration: 0.2), value: at) }
                    }
            } else if let f = c.rows[CinemaStore.key("all", nil)]?.first(where: { $0.id != on }) {
                picture(f.id, f.title) {
                    Text(f.reason ?? "Picked for you").font(.system(size: 19, weight: .bold)).lineLimit(2)
                    HStack(spacing: 10) { pill("Have a look", "play.fill", true) { c.open = f } }.padding(.top, 14)
                }
            } else { LinearGradient(colors: [Color(hex: 0x1C3F8F), Color(hex: 0x141D45)], startPoint: .topLeading, endPoint: .bottomTrailing).overlay { ProgressView().tint(.white) } }
        }.clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
    }
    private func hero(_ g: Going) -> some View {
        picture(g.id, g.title) {
            if let s = g.season, let e = g.episode { Text("Season \(s), episode \(e)").font(.system(size: 16, weight: .semibold)).padding(.bottom, 2) }
            if g.resume, let m = g.minutesLeft {
                TimelineView(.everyMinute) { t in Text("\(m) minute\(m == 1 ? "" : "s") left, done by \(clockText(t.date.addingTimeInterval(Double(m) * 60)))").font(.system(size: 19, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8) }
                Capsule().fill(.white.opacity(0.3)).overlay(alignment: .leading) { GeometryReader { b in Capsule().fill(.white).frame(width: max(8, b.size.width * min(1, g.progress ?? 0))) } }.frame(maxWidth: 300).frame(height: 8).padding(.top, 10).accessibilityHidden(true)
            } else { Text("Up next for you").font(.system(size: 19, weight: .bold)) }
            HStack(spacing: 10) {
                pill(g.resume ? "Carry on" : "Play", "play.fill", true) { home.cinema.play(home, g.id, g.type, g.title, season: g.season, episode: g.episode) }
                if g.resume { pill("From the start", "arrow.counterclockwise", false) { home.cinema.play(home, g.id, g.type, g.title, season: g.season, episode: g.episode, fromStart: true) } }
            }.padding(.top, 16)
        }.contentShape(Rectangle()).onTapGesture { home.cinema.open = Film(id: g.id, type: g.type, title: g.title) }
    }
    private func picture<V: View>(_ id: String, _ title: String, @ViewBuilder _ words: () -> V) -> some View {
        WebPicture(url: FilmArt.background.url(id), symbol: "film")
            .overlay { LinearGradient(colors: [night.opacity(0.88), night.opacity(0.3), night.opacity(0.15)], startPoint: .leading, endPoint: .trailing) }
            .overlay { LinearGradient(colors: [.clear, night.opacity(0.55)], startPoint: .center, endPoint: .bottom) }
            .overlay(alignment: .leading) { VStack(alignment: .leading, spacing: 0) { FilmLogo(id: id, title: title); Spacer(minLength: 8); words() }.foregroundStyle(.white).padding(26) }
    }
    private func pill(_ t: String, _ i: String, _ solid: Bool, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            Label(t, systemImage: i).font(.system(size: 17, weight: .bold)).fixedSize().foregroundStyle(solid ? Color(hex: 0x14213F) : .white).padding(.horizontal, 20).frame(height: 54)
                .background { if solid { Capsule().fill(.white) } else { Capsule().fill(.ultraThinMaterial).environment(\.colorScheme, .dark) } }
        }.buttonStyle(Press())
    }
}

// MARK: The remote

struct FilmLine: View {
    let playing: CinemaScreen.Playing
    var times = false
    @Environment(HomeStore.self) private var home
    @GestureState private var held: SideDrag?
    var body: some View {
        let c = home.cinema, d = max(1, playing.duration)
        TimelineView(.periodic(from: .now, by: 1)) { t in
            let now = held?.share.map { $0 * d } ?? playing.position(max(t.date, c.seen), seen: c.seen)
            VStack(spacing: 2) {
                GeometryReader { g in
                    let w = g.size.width, x = w * min(1, now / d)
                    ZStack(alignment: .leading) {
                        Capsule().fill(.white.opacity(0.32)).frame(height: 8)
                        ForEach(Array(playing.segments.enumerated()), id: \.offset) { _, m in if m.type != "postcredits", let e = m.end { Capsule().fill(gold).frame(width: max(5, w * min(1, (e - m.start) / d)), height: 8).offset(x: w * min(1, m.start / d)) } }
                        Capsule().fill(.white).frame(width: max(8, x), height: 8)
                        Circle().fill(.white).frame(width: 20, height: 20).shadow(radius: 3).offset(x: min(max(0, x - 10), w - 20))
                    }.frame(maxHeight: .infinity).contentShape(Rectangle())
                        .gesture(DragGesture(minimumDistance: 6).updating($held) { v, s, _ in s = SideDrag(s, v, w) }
                            .onEnded { v in if abs(v.translation.width) >= abs(v.translation.height) { c.seek(home, to: max(0, min(1, v.location.x / w)) * d) } })
                        .simultaneousGesture(SpatialTapGesture().onEnded { c.seek(home, to: max(0, min(1, $0.location.x / w)) * d) })
                }.frame(height: 44)
                if times { HStack { Text(Self.time(now)); Spacer(); Text(Self.time(playing.duration)) }.font(.system(size: 15, weight: .semibold)).monospacedDigit() }
            }
        }.disabled(playing.duration <= 0)
        .accessibilityElement().accessibilityLabel("Position").accessibilityValue(Self.time(playing.position(Date(), seen: c.seen)))
        .accessibilityAdjustableAction { c.jump(home, $0 == .increment ? 30 : -10) }
    }
    static func time(_ s: Double) -> String { let n = Int(s); return n >= 3600 ? String(format: "%d:%02d:%02d", n / 3600, n / 60 % 60, n % 60) : String(format: "%d:%02d", n / 60, n % 60) }
}

/// Shows itself only while there is something to skip.
struct SkipButton: View {
    let playing: CinemaScreen.Playing
    let big: Bool
    @Environment(HomeStore.self) private var home
    var body: some View {
        let c = home.cinema
        TimelineView(.periodic(from: .now, by: 1)) { t in
            if let s = playing.skippable(at: playing.position(max(t.date, c.seen), seen: c.seen)) {
                Button { c.seek(home, to: s.to) } label: {
                    Label(s.name, systemImage: "forward.fill").font(.system(size: big ? 19 : 15, weight: .bold)).fixedSize().foregroundStyle(Color(hex: 0x3D2400)).padding(.horizontal, big ? 26 : 16).frame(height: big ? 60 : 46).background(gold, in: Capsule())
                }.buttonStyle(Press())
            }
        }
    }
}

/// Runs around the button while the film fills up; the button itself still works.
private struct LoadingRing: View {
    let size: CGFloat
    @State private var turn = false
    var body: some View {
        Circle().trim(from: 0, to: 0.28).stroke(gold, style: StrokeStyle(lineWidth: max(3.5, size * 0.055), lineCap: .round)).padding(-max(4, size * 0.07))
            .rotationEffect(.degrees(turn ? 360 : 0)).animation(.linear(duration: 1).repeatForever(autoreverses: false), value: turn).onAppear { turn = true }
    }
}

private struct PauseButton: View {
    let playing: CinemaScreen.Playing
    let size: CGFloat
    @Environment(HomeStore.self) private var home
    var body: some View {
        Button { home.cinema.pause(home) } label: { Image(systemName: playing.paused ? "play.fill" : "pause.fill").font(.system(size: size * 0.41)).contentTransition(.symbolEffect(.replace)).foregroundStyle(Color(hex: 0x14213F)).frame(width: size, height: size).background(.white, in: Circle()).overlay { if playing.doing == "Loading" { LoadingRing(size: size).transition(.opacity) } } }
            .buttonStyle(Press()).accessibilityValue(playing.doing == "Loading" ? "Loading" : "").accessibilityLabel(playing.paused ? "Play" : "Pause")
    }
}
private struct Jump: View {
    let by: Int, size: CGFloat
    @Environment(HomeStore.self) private var home
    var body: some View {
        Button { home.cinema.jump(home, Double(by)) } label: { Image(systemName: by < 0 ? "gobackward.\(-by)" : "goforward.\(by)").font(.system(size: size, weight: .semibold)).frame(width: size + 26, height: size + 26).contentShape(Circle()) }
            .buttonStyle(Press()).accessibilityLabel(by < 0 ? "Back \(-by) seconds" : "Forward \(by) seconds")
    }
}

struct PlayerBar: View {
    let wide: Bool
    let open: () -> Void
    @Environment(HomeStore.self) private var home
    var body: some View {
        let c = home.cinema
        HStack(spacing: 14) {
            if let s = c.starting {
                WebPicture(url: FilmArt.background.url(s.id), symbol: "film").frame(width: 104, height: 62).clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                VStack(alignment: .leading, spacing: 1) { Text(s.name).font(.system(size: 16, weight: .bold)); Text("Finding the best version for \(c.screens?.first { $0.id == s.screen }?.name ?? "the screen")").font(.system(size: 14, weight: .medium)).opacity(0.9) }.lineLimit(1)
                Spacer(); ProgressView().tint(.white).padding(.trailing, 14); MovieLights(icon: true)
            } else if let p = c.screen?.playing {
                Button(action: open) {
                    HStack(spacing: 14) {
                        if wide { WebPicture(url: p.id.flatMap { FilmArt.background.url($0) }, symbol: "film").frame(width: 104, height: 62).clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous)) }
                        VStack(alignment: .leading, spacing: 1) { Text(p.title).font(.system(size: 16, weight: .bold)); Text((p.doing == "Loading" ? "Loading on " : p.episode.map { "Episode \($0) on " } ?? "On ") + (c.screen?.name ?? "")).font(.system(size: 14, weight: .medium)).opacity(0.9) }.lineLimit(1).frame(maxWidth: 190, alignment: .leading).fixedSize(horizontal: true, vertical: false)
                    }.contentShape(Rectangle())
                }.buttonStyle(Press()).accessibilityElement(children: .combine).accessibilityHint("Opens the full remote")
                FilmLine(playing: p)
                Jump(by: -10, size: 22); PauseButton(playing: p, size: 52); SkipButton(playing: p, big: false); MovieLights(icon: true)
                if wide { Button(action: open) { Image(systemName: "chevron.up").font(.system(size: 17, weight: .bold)).frame(width: 40, height: 46).contentShape(Rectangle()) }.buttonStyle(Press()).accessibilityLabel("Full remote") }
            }
        }
        .foregroundStyle(.white).padding(.leading, wide || c.starting != nil ? 11 : 20).padding(.trailing, 12).frame(height: 84)
        .background(LinearGradient(colors: [Color(hex: 0x1C3F8F), Color(hex: 0x141D45)], startPoint: .leading, endPoint: .trailing), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}

struct FullRemote: View {
    let close: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let c = home.cinema, pal = Palette(scheme)
        if let p = c.screen?.playing {
            VStack(spacing: 14) {
                WebPicture(url: p.id.flatMap { FilmArt.background.url($0) }, symbol: "film")
                    .overlay { LinearGradient(colors: [night.opacity(0.4), night.opacity(0.25), night.opacity(0.93)], startPoint: .top, endPoint: .bottom) }
                    .overlay {
                        VStack(alignment: .leading, spacing: 0) {
                            HStack(spacing: 10) {
                                glass("Back", "chevron.left", close)
                                Label("\(p.doing) on \(c.screen?.name ?? "")", systemImage: "display").font(.system(size: 15, weight: .bold)).lineLimit(1).padding(.leading, 8)
                                Spacer()
                                glass("Stop", "stop.fill") { c.stop(home) }
                            }
                            Spacer(minLength: 10)
                            HStack(alignment: .bottom) {
                                VStack(alignment: .leading, spacing: 8) { FilmLogo(id: p.id ?? "", title: p.title, width: 270, height: 96); if let t = p.part { Text(t).font(.system(size: 19, weight: .semibold)) } }
                                Spacer(minLength: 10)
                                SkipButton(playing: p, big: true)
                            }
                            FilmLine(playing: p, times: true).padding(.top, 10)
                            HStack(spacing: 28) { Jump(by: -10, size: 32); PauseButton(playing: p, size: 88); Jump(by: 30, size: 32) }.frame(maxWidth: .infinity)
                        }.foregroundStyle(.white).padding(28)
                    }.clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 14) {
                        let v = Int((p.volume ?? 0).rounded())
                        HStack { Text("Volume"); Spacer(); Text("\(v)%").monospacedDigit() }.font(.system(size: 17, weight: .bold))
                        DimSlider(value: v, name: "Volume", fill: AnyShapeStyle(pal.selection), track: pal.track, thumb: .white, label: "Volume") { c.setVolume(home, $0) }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).card(pal.card)
                    following(p).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).card(pal.card)
                    VStack(alignment: .leading, spacing: 12) { Text("Room").font(.system(size: 17, weight: .bold)); MovieLights() }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top).card(pal.card)
                }.frame(height: 130)
            }.transition(.opacity)
        }
    }
    private func glass(_ t: String, _ i: String, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { Label(t, systemImage: i).font(.system(size: 15, weight: .bold)).padding(.horizontal, 18).frame(height: 44).background { Capsule().fill(.ultraThinMaterial).environment(\.colorScheme, .dark) } }.buttonStyle(Press())
    }
    @ViewBuilder private func following(_ p: CinemaScreen.Playing) -> some View {
        let c = home.cinema, pal = Palette(scheme)
        if let id = p.id, let s = p.season, let e = p.episode {
            let n = c.following?.after(s, e)
            Button { if let n { c.play(home, id, "series", p.title, season: n.season, episode: n.episode) } } label: {
                HStack(spacing: 14) {
                    WebPicture(url: FilmArt.poster.url(id), symbol: "film").frame(width: 62, height: 92).clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Next episode").font(.system(size: 17, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8)
                        Text(n.map { $0.out ? "Episode \($0.episode)\($0.name.map { ", \($0)" } ?? "")" : "Episode \($0.episode), out \(FilmDates.day($0.airs).map { ["Today", "Tomorrow"].contains($0) ? $0.lowercased() : $0 } ?? "soon")" } ?? (c.following == nil ? " " : "This is the last one")).font(.system(size: 14, weight: .medium)).foregroundStyle(pal.muted).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                    if n?.out == true { Image(systemName: "play.fill").foregroundStyle(pal.accent) }
                }
            }.buttonStyle(Press()).disabled(n?.out != true)
        } else {
            TimelineView(.periodic(from: .now, by: 30)) { t in
                let left = max(0, p.duration - p.position(t.date, seen: c.seen))
                VStack(alignment: .leading, spacing: 4) {
                    Text(p.duration > 0 ? "Done by \(clockText(t.date.addingTimeInterval(left)))" : "Playing").font(.system(size: 19, weight: .bold))
                    if p.duration > 0 { Text("\(Int(left / 60)) minutes left").font(.system(size: 15, weight: .medium)).foregroundStyle(pal.muted) }
                }
            }
        }
    }
}

// MARK: One title

/// The card that opens over the page: one Play button, never a list of versions.
struct FilmPopup: View {
    let film: Film
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var season: Int?
    @State private var picked: FilmCard.Part?
    @State private var hidden = false

    private var c: CinemaStore { home.cinema }
    var body: some View {
        let p = Palette(scheme)
        GeometryReader { g in
            ZStack {
                Color.black.opacity(0.5).ignoresSafeArea().onTapGesture { c.open = nil }.accessibilityHidden(true)
                Group { if film.isSeries { series(min(860, g.size.width - 60)) } else { movie(min(740, g.size.width - 60)) } }
                    .foregroundStyle(p.ink).background(p.dark ? Color(hex: 0x1B2A52) : .white).clipShape(RoundedRectangle(cornerRadius: 32, style: .continuous)).shadow(color: .black.opacity(0.4), radius: 40, y: 20)
                VStack { ToastView().padding(.top, 19); Spacer() }
            }.frame(width: g.size.width, height: g.size.height)
        }
        .accessibilityAddTraits(.isModal).accessibilityAction(.escape) { c.open = nil }
        .task(id: film.id) { await c.loadCard(home) }
        .onChange(of: c.card, initial: true) { _, card in if picked == nil, let n = card?.next { picked = n; season = n.season } }
    }

    private var close: some View { Button { c.open = nil } label: { Image(systemName: "xmark").font(.system(size: 16, weight: .bold)).foregroundStyle(.white).frame(width: 44, height: 44).background(.black.opacity(0.5), in: Circle()) }.buttonStyle(Press()).accessibilityLabel("Close").padding(16) }

    private func movie(_ width: CGFloat) -> some View {
        VStack(spacing: 0) {
            WebPicture(url: FilmArt.background.url(film.id), symbol: "film").frame(height: 300).overlay { LinearGradient(colors: [.clear, .black.opacity(0.7)], startPoint: .center, endPoint: .bottom) }
                .overlay(alignment: .bottomLeading) { FilmLogo(id: film.id, title: film.title, width: 270, height: 92).foregroundStyle(.white).padding(24) }.overlay(alignment: .topTrailing) { close }
            VStack(alignment: .leading, spacing: 16) {
                about(5)
                play
                more
                Label("Picks the best version that plays smoothly", systemImage: "checkmark.seal.fill").font(.system(size: 14, weight: .medium)).foregroundStyle(Palette(scheme).muted)
            }.padding(26)
        }.frame(width: width)
    }

    private func series(_ width: CGFloat) -> some View {
        let p = Palette(scheme), parts = c.card?.episodes ?? [], seasons = Set(parts.map(\.season)).sorted()
        return HStack(spacing: 0) {
            WebPicture(url: FilmArt.poster.url(film.id), symbol: "film").frame(width: width * 0.38).overlay(alignment: .topLeading) { close }
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(film.title).font(.system(size: 26, weight: .bold)).lineLimit(2).minimumScaleFactor(0.7); Spacer(minLength: 10)
                    if seasons.count > 1 {
                        if seasons.count < 4 && !seasons.contains(0) { Segments(options: seasons.map { (String($0), "Season \($0)") }, selected: season.map(String.init), track: p.track, ink: p.ink) { season = Int($0) }.frame(width: CGFloat(seasons.count) * 88) }
                        else {
                            Menu { ForEach(seasons, id: \.self) { s in Button(s == 0 ? "Specials" : "Season \(s)") { season = s } } } label: {
                                HStack(spacing: 6) { Text(season == 0 ? "Specials" : "Season \(season ?? 1)"); Image(systemName: "chevron.down").font(.system(size: 13, weight: .bold)) }.font(.system(size: 15, weight: .semibold)).foregroundStyle(p.ink).padding(.horizontal, 16).frame(height: 44).background(p.track, in: Capsule())
                            }
                        }
                    }
                }.frame(minHeight: 50)
                if parts.isEmpty { ScrollView { about(9) }.scrollIndicators(.hidden).frame(maxHeight: .infinity, alignment: .top) } else {
                    ScrollViewReader { r in
                        ScrollView { LazyVStack(spacing: 8) { ForEach(parts.filter { $0.season == season }) { part($0).id($0.id) } } }.scrollIndicators(.hidden)
                            .onChange(of: season, initial: true) { DispatchQueue.main.async { if let x = picked, x.season == season { r.scrollTo(x.id, anchor: .center) } } }
                    }.frame(maxHeight: .infinity)
                }
                play; more
            }.padding(24)
        }.frame(width: width, height: 560)
    }
    private func part(_ e: FilmCard.Part) -> some View {
        let p = Palette(scheme), on = e == picked
        return Button { picked = e } label: {
            HStack(spacing: 13) {
                Text("\(e.episode)").font(.system(size: 18, weight: .bold)).foregroundStyle(on ? .white : p.ink).frame(width: 40, height: 40).background(on ? AnyShapeStyle(p.selection) : AnyShapeStyle(p.track), in: Circle())
                VStack(alignment: .leading, spacing: 1) {
                    Text(e.name.flatMap { $0.isEmpty ? nil : $0 } ?? "Episode \(e.episode)").font(.system(size: 16, weight: .semibold))
                    Text(!e.out ? FilmDates.day(e.airs).map { "Out \(["Today", "Tomorrow"].contains($0) ? $0.lowercased() : "on " + $0)" } ?? "Not out yet" : e.watched ? "Watched" : c.card?.resume == true && e.season == c.card?.season && e.episode == c.card?.episode ? "\(c.card?.minutesLeft ?? 0) minutes left" : "Not seen yet").font(.system(size: 14, weight: .medium)).foregroundStyle(p.muted)
                }.lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: !e.out ? "clock" : on ? "play.fill" : "checkmark").font(.system(size: 16, weight: .semibold)).foregroundStyle(on ? p.accent : p.muted).opacity(!e.out || on || e.watched ? 1 : 0)
            }.padding(.horizontal, 13).frame(minHeight: 64).background(on ? p.track : .clear, in: RoundedRectangle(cornerRadius: 18, style: .continuous)).contentShape(Rectangle())
        }.buttonStyle(Press()).disabled(!e.out).accessibilityAddTraits(on ? .isSelected : [])
    }

    private func about(_ lines: Int) -> some View {
        let p = Palette(scheme), k = c.card, year = film.year ?? k?.year, rating = film.rating ?? k?.rating, minutes = film.minutes ?? k?.minutes, genres = film.genres ?? k?.genres ?? []
        let facts = [year.map(String.init), genres.first?.lowercased(), minutes.map { $0 < 60 ? "\($0) minutes" : "\($0 / 60) h \($0 % 60) min" }, rating.map { "rated " + String(format: "%.1f", $0) }].compactMap { $0 }.joined(separator: ", ")
        return VStack(alignment: .leading, spacing: 12) {
            if !facts.isEmpty { Text(facts).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.muted) }
            if let t = k?.overview, !t.isEmpty { Text(t).font(.system(size: 18)).lineSpacing(3).lineLimit(lines).fixedSize(horizontal: false, vertical: true) }
            else if let t = c.cardProblem { Text(t).font(.system(size: 16)) }
            else if k == nil { ProgressView().frame(height: 60) }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var play: some View {
        let on = c.screen?.name, k = c.card
        let carry = k?.resume == true && (picked == nil || picked?.season == k?.season && picked?.episode == k?.episode)
        let what = film.isSeries ? picked.map { "\(carry ? "Carry on" : "Play") episode \($0.episode)" } ?? "Play" : carry ? "Carry on" : "Play"
        return Button { c.play(home, film.id, film.type, film.title, season: picked?.season, episode: picked?.episode) } label: {
            Label(on.map { "\(what) on \($0)" } ?? "Open Cinema on the Mac first", systemImage: on == nil ? "display" : "play.fill").font(.system(size: 18, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8).foregroundStyle(.white).padding(.horizontal, 12)
                .frame(maxWidth: .infinity, minHeight: 60).background(Palette(scheme).selection, in: RoundedRectangle(cornerRadius: 20, style: .continuous)).opacity(on == nil ? 0.55 : 1)
        }.buttonStyle(Press()).disabled(on == nil)
    }
    private var more: some View {
        HStack(spacing: 10) {
            small(c.card?.saved == true ? "Saved" : "Save", c.card?.saved == true ? "bookmark.fill" : "bookmark") { c.save(home, film) }.disabled(c.card?.saved != false)
            small(hidden ? "Undo" : "Not for me", hidden ? "arrow.uturn.backward" : "hand.thumbsdown") {
                let undo = hidden; hidden.toggle()
                Task { if await c.dismiss(home, film, undo: undo) { if !undo { home.say("\(film.title) won’t be suggested again") } } else { hidden = undo } }
            }
            MovieLights()
        }
    }
    private func small(_ t: String, _ i: String, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { Label(t, systemImage: i).font(.system(size: 15, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8).padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 50).background(Palette(scheme).track, in: Capsule()) }.buttonStyle(Press())
    }
}
