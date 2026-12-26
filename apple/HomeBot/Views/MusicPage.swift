import SwiftUI

// MARK: Pictures

/// A cover or poster that fills its space. Keeps its place while the picture is on its way.
struct WebPicture: View {
    let url: URL?
    var symbol = "music.note"
    @State private var got: (url: URL, image: UIImage)?
    var body: some View {
        let image = got.flatMap { $0.url == url ? $0.image : nil } ?? Pictures.known(url)
        Color.clear.overlay {
            ZStack {
                LinearGradient(colors: [Color(hex: 0x8C9BC4), Color(hex: 0x566391)], startPoint: .topLeading, endPoint: .bottomTrailing)
                GeometryReader { g in Image(systemName: symbol).font(.system(size: min(g.size.width, g.size.height) * 0.3, weight: .medium)).foregroundStyle(.white.opacity(0.85)).frame(width: g.size.width, height: g.size.height) }
                if let image { Image(uiImage: image).resizable().scaledToFill() }
            }
        }.clipped().contentShape(Rectangle())
        .task(id: url) { if let url, Pictures.known(url) == nil, let i = await Pictures.load(url), !Task.isCancelled { withAnimation(.easeOut(duration: 0.25)) { got = (url, i) } } }
        .accessibilityHidden(true)
    }
}

struct Turntable: View {
    let art: URL?, playing: Bool, share: Double, size: CGFloat
    @State private var turned = 0.0
    @State private var since = Date()
    @Environment(\.accessibilityReduceMotion) private var still
    private let speed = 40.0 // degrees a second, calm enough for a wall

    var body: some View {
        ZStack {
            Circle().fill(Color(hex: 0x15151B)).shadow(color: .black.opacity(0.35), radius: 22, y: 14)
            ForEach(0..<13) { i in Circle().stroke(.white.opacity(i % 4 == 0 ? 0.11 : 0.05), lineWidth: 1).padding(9 + CGFloat(i) * size * 0.0175) }
            AngularGradient(colors: [.clear, .white.opacity(0.16), .clear, .clear, .white.opacity(0.12), .clear, .clear], center: .center).clipShape(Circle())
            TimelineView(.animation(minimumInterval: 1 / 30, paused: !playing || still)) { t in
                WebPicture(url: art).frame(width: size * 0.5, height: size * 0.5).clipShape(Circle())
                    .rotationEffect(.degrees(turned + (playing && !still ? max(0, t.date.timeIntervalSince(since)) * speed : 0)))
            }
            Circle().fill(Color(hex: 0xF4F1EA)).frame(width: 12, height: 12).shadow(radius: 1)
        }
        .frame(width: size, height: size)
        .overlay(alignment: .topTrailing) { // the arm rests beside the record, and moves inwards with the song
            ZStack(alignment: .top) {
                Capsule().fill(LinearGradient(colors: [Color(hex: 0xF7F8FC), Color(hex: 0xB9BFCC)], startPoint: .leading, endPoint: .trailing)).frame(width: 7, height: size * 0.62)
                RoundedRectangle(cornerRadius: 4).fill(Color(hex: 0x22242E)).frame(width: 18, height: 34).offset(y: size * 0.6)
                Circle().fill(Color(hex: 0xEEF0F6)).frame(width: 44, height: 44).overlay(Circle().fill(Color(hex: 0x3A3E4C)).frame(width: 16)).offset(y: -22)
            }
            .rotationEffect(.degrees(playing ? 21 + 8 * share : 4), anchor: .top).animation(still ? nil : .spring(duration: 0.8), value: playing)
            .shadow(color: .black.opacity(0.35), radius: 7, x: 4, y: 7).offset(x: size * 0.12, y: 18)
        }
        .onChange(of: playing) { was, now in
            if was, !still { turned = (turned + max(0, Date().timeIntervalSince(since)) * speed).truncatingRemainder(dividingBy: 360) }
            if now { since = Date() }
        }
        .accessibilityHidden(true)
    }
}

// MARK: The player

/// The record player. `tall` is the card beside the crates, otherwise it lies across the page.
struct RecordPlayer: View {
    let tall: Bool
    var queue = false
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var colours: CoverColours?
    @State private var choosing = false
    @State private var loud = false
    @State private var listing = false

    var body: some View {
        let m = home.player, dark = scheme == .dark, c = colours ?? .plain(dark: dark)
        Group {
            if tall {
                VStack(spacing: 0) {
                    HStack { speaker(m); Spacer(minLength: 8); volume(m) }
                    Spacer(minLength: 10)
                    GeometryReader { g in record(m, min(296, g.size.width - 52, g.size.height)).frame(width: g.size.width, height: g.size.height).offset(x: -12) }.frame(maxHeight: 320)
                    Spacer(minLength: 10)
                    words(m); controls(m, c)
                    next.padding(.top, 14)
                }.frame(width: 340).frame(maxHeight: .infinity)
            } else {
                HStack(spacing: 46) {
                    record(m, 246)
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(spacing: 8) { speaker(m); volume(m); if !queue { Spacer(minLength: 0); listButton } }
                        Spacer(minLength: 0)
                        words(m); controls(m, c)
                    }
                    if queue, !home.comingUp.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Up next").font(.system(size: 15, weight: .bold))
                            ForEach(home.comingUp.prefix(4)) { SongRow(song: $0) }
                            Spacer(minLength: 0)
                        }.frame(width: 200)
                    }
                }.frame(height: 262)
            }
        }
        .foregroundStyle(.white).card(c.wash, padding: 24)
        .animation(.easeInOut(duration: 0.6), value: colours)
        .task(id: "\(m?.art?.absoluteString ?? "")\(dark)") {
            guard let art = m?.art else { colours = nil; return }
            if let i = await Pictures.load(art), !Task.isCancelled { colours = .from(i, dark: dark) }
        }
    }

    private func record(_ m: Player?, _ size: CGFloat) -> some View {
        Turntable(art: m?.art, playing: m?.playing == true, share: m.map { $0.duration > 0 ? min(1, $0.position(at: Date()) / $0.duration) : 0 } ?? 0, size: size)
            .onTapGesture { if m != nil { home.playPause() } }
    }
    private func words(_ m: Player?) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(home.musicStarting.map { "Starting \($0)" } ?? m.map { Song.short($0.title) } ?? "Nothing playing").font(.system(size: 27, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
            Text(m?.artist ?? "Pick a record, or say what you’re in the mood for").font(.system(size: 16, weight: .semibold)).lineLimit(1)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    @ViewBuilder private func controls(_ m: Player?, _ c: CoverColours) -> some View {
        if let m, m.duration > 0 { SeekBar(player: m).padding(.top, 2) } else { Color.clear.frame(height: 24) }
        HStack(spacing: 14) {
            if m?.isSpotify != false { knob("shuffle", "Shuffle", 19, on: m?.shuffle == true) { home.shuffle() }.accessibilityValue(m?.shuffle == true ? "On" : "Off") }
            knob("backward.end.fill", "Previous song", 24) { home.skip(false) }
            Button { home.playPause() } label: {
                ZStack {
                    if home.musicStarting != nil { ProgressView().tint(c.stops[1]) }
                    else { Image(systemName: m?.playing == true ? "pause.fill" : "play.fill").font(.system(size: 28)).contentTransition(.symbolEffect(.replace)) }
                }.foregroundStyle(c.stops[1]).frame(width: 72, height: 72).background(.white, in: Circle())
            }.buttonStyle(Press()).accessibilityLabel(m?.playing == true ? "Pause" : "Play")
            knob("forward.end.fill", "Next song", 24) { home.skip(true) }
            if m?.isSpotify != false { knob(m?.repeating == "track" ? "repeat.1" : "repeat", "Repeat", 19, on: ["context", "track"].contains(m?.repeating)) { home.cycleRepeat() }.accessibilityValue(["context": "All", "track": "This song"][m?.repeating] ?? "Off") }
        }.frame(maxWidth: .infinity)
    }
    private func knob(_ symbol: String, _ name: String, _ size: CGFloat, on: Bool = false, _ act: @escaping () -> Void) -> some View {
        Button(action: act) {
            Image(systemName: symbol).font(.system(size: size, weight: .bold)).frame(width: 46, height: 46).background(.white.opacity(on ? 0.28 : 0), in: Circle())
        }.buttonStyle(Press()).accessibilityLabel(name).disabled(home.player == nil).opacity(home.player == nil ? 0.4 : 1)
    }
    private func chip(_ text: String, _ symbol: String) -> some View {
        Label(text, systemImage: symbol).font(.system(size: 15, weight: .bold)).lineLimit(1).padding(.horizontal, 14).frame(minHeight: 44).background(.white.opacity(0.2), in: Capsule())
    }
    private func speaker(_ m: Player?) -> some View {
        let on = home.speakers.first { $0.name == m?.speaker }
        return Button { choosing = true } label: { chip(m.map { $0.speaker.isEmpty ? "Speaker" : $0.speaker } ?? home.speakers.first { $0.is_active == true }?.name ?? "Speaker", (on?.symbol ?? "hifispeaker") + ".fill") }
            .buttonStyle(Press()).accessibilityHint("Choose a speaker")
            .popover(isPresented: $choosing) { SpeakerList { choosing = false }.presentationCompactAdaptation(.popover) }
    }
    @ViewBuilder private func volume(_ m: Player?) -> some View {
        if let m {
            Button { loud = true } label: { chip("\(m.volume)%", m.volume == 0 ? "speaker.slash.fill" : "speaker.wave.2.fill").monospacedDigit() }.buttonStyle(Press()).accessibilityLabel("Volume, \(m.volume)%")
                .popover(isPresented: $loud) { VolumePop().presentationCompactAdaptation(.popover) }
        }
    }
    private var listButton: some View {
        Button { listing = true } label: { Image(systemName: "list.bullet").font(.system(size: 17, weight: .bold)).frame(width: 44, height: 44).background(.white.opacity(0.2), in: Circle()) }
            .buttonStyle(Press()).accessibilityLabel("Up next").popover(isPresented: $listing) { queueList }
    }
    private var queueList: some View { NextSongs().presentationCompactAdaptation(.popover) }
    private var next: some View {
        Button { listing = true } label: {
            HStack(spacing: 11) {
                if let s = home.comingUp.first { SongRow(song: s, lead: "Next: ") } else { Text("Nothing lined up").font(.system(size: 15, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.leading, 6) }
                Image(systemName: "list.bullet").font(.system(size: 17, weight: .bold))
            }.padding(9).padding(.trailing, 8).background(.white.opacity(0.16), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }.buttonStyle(Press()).disabled(home.comingUp.isEmpty).accessibilityHint("Shows the next songs").popover(isPresented: $listing) { queueList }
    }
}

struct SongRow: View {
    let song: Song
    var lead = ""
    var body: some View {
        HStack(spacing: 11) {
            WebPicture(url: song.art).frame(width: 44, height: 44).clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 1) { Text(lead + Song.short(song.title)).font(.system(size: 15, weight: .semibold)); Text(song.artist).font(.system(size: 13, weight: .medium)) }.lineLimit(1)
            Spacer(minLength: 0)
        }.accessibilityElement(children: .combine)
    }
}

/// White on the album's colours. Drag it, or tap where the song should be.
struct SeekBar: View {
    let player: Player
    @Environment(HomeStore.self) private var home
    @GestureState private var held: SideDrag?
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in
            let now = held?.share.map { $0 * player.duration } ?? player.position(at: max(t.date, player.seen))
            VStack(spacing: 0) {
                GeometryReader { g in
                    let x = g.size.width * now / player.duration
                    ZStack(alignment: .leading) {
                        Capsule().fill(.white.opacity(0.28)).frame(height: 8)
                        Capsule().fill(.white).frame(width: max(8, x), height: 8)
                        Circle().fill(.white).frame(width: 20, height: 20).shadow(radius: 3).offset(x: min(max(0, x - 10), g.size.width - 20))
                    }.frame(maxHeight: .infinity).contentShape(Rectangle())
                        .gesture(DragGesture(minimumDistance: 6).updating($held) { v, s, _ in s = SideDrag(s, v, g.size.width) }
                            .onEnded { v in if abs(v.translation.width) >= abs(v.translation.height) { home.seek(max(0, min(1, v.location.x / g.size.width)) * player.duration) } })
                        .simultaneousGesture(SpatialTapGesture().onEnded { home.seek(max(0, min(1, $0.location.x / g.size.width)) * player.duration) })
                }.frame(height: 34)
                HStack { Text(songTime(now)); Spacer(); Text(songTime(player.duration)) }.font(.system(size: 14, weight: .semibold)).monospacedDigit()
            }
        }
        .disabled(!player.isSpotify)
        .accessibilityElement().accessibilityLabel("Position in the song").accessibilityValue(songTime(player.position(at: Date())))
        .accessibilityAdjustableAction { home.seek(max(0, min(player.duration, player.position(at: Date()) + ($0 == .increment ? 15 : -15)))) }
    }
}

func songTime(_ s: Double) -> String { String(format: "%d:%02d", Int(s) / 60, Int(s) % 60) }

// MARK: Small windows

extension Speaker { var symbol: String { ["Speaker": "hifispeaker", "Smartphone": "iphone", "Computer": "laptopcomputer", "TV": "tv"][type ?? ""] ?? "hifispeaker" } }

struct SpeakerList: View {
    var done: () -> Void = {}
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), m = home.player
        VStack(alignment: .leading, spacing: 10) {
            Text("Play on").font(.system(size: 17, weight: .bold))
            if home.speakers.isEmpty { Text("No speakers found. Open Spotify on one, or say something to an Echo to wake it.").font(.system(size: 15)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true) }
            ForEach(home.speakers.prefix(6)) { s in
                let on = m.map { $0.speaker == s.name } ?? (s.is_active == true)
                Button { home.play(on: s); done() } label: {
                    HStack(spacing: 12) { Image(systemName: s.symbol).font(.system(size: 18)).frame(width: 24); Text(s.name).font(.system(size: 16, weight: .semibold)).lineLimit(1); Spacer(minLength: 0) }
                        .foregroundStyle(on ? .white : p.ink).padding(.horizontal, 16).frame(minHeight: 54)
                        .background(on ? AnyShapeStyle(p.selection) : AnyShapeStyle(p.track), in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                }.buttonStyle(Press()).accessibilityAddTraits(on ? .isSelected : [])
            }
        }.padding(18).frame(width: 300).foregroundStyle(p.ink)
    }
}

struct VolumePop: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), v = home.player?.volume ?? 0
        VStack(spacing: 12) {
            HStack { Text("Volume"); Spacer(); Text("\(v)%").monospacedDigit() }.font(.system(size: 17, weight: .bold))
            DimSlider(value: v, name: "Volume", fill: AnyShapeStyle(p.selection), track: p.track, thumb: .white, label: "Volume") { home.setVolume($0) }
        }.padding(18).frame(width: 300).foregroundStyle(p.ink)
    }
}

struct NextSongs: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 10) {
            Text("Up next").font(.system(size: 17, weight: .bold))
            ForEach(home.comingUp.prefix(8)) { SongRow(song: $0) }
        }.padding(18).frame(width: 320).foregroundStyle(p.ink)
    }
}

// MARK: The shelves

struct MoodBox: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var text = ""
    @State private var ear = Dictation()
    @FocusState private var typing: Bool
    private let ideas = [("Late night drive", "Late night drive"), ("Old Emraan films", "Songs from old Emraan Hashmi films"), ("Surprise me", "Surprise me with something I would love but have not played much")]
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 10) {
                if home.moodBusy || ear.writing { ProgressView().frame(width: 22) } else { Image(systemName: "sparkles").foregroundStyle(LinearGradient(colors: [Color(hex: 0xF2704B), Color(hex: 0xD63A83), Color(hex: 0x6A40E8)], startPoint: .topLeading, endPoint: .bottomTrailing)).frame(width: 22) }
                TextField("", text: $text, prompt: Text(ear.listening ? "Listening. Tap again when you’re done." : home.moodBusy ? "Finding songs" : "What are you in the mood for?").foregroundStyle(p.muted))
                    .focused($typing).submitLabel(.go).onSubmit { ask(text) }.disabled(ear.listening || home.moodBusy).accessibilityLabel("What are you in the mood for?")
                Button { typing = false; ear.tap(home) { text = $0; ask($0) } } label: {
                    Image(systemName: ear.listening ? "stop.fill" : "mic.fill").foregroundStyle(ear.listening ? .white : p.accent).frame(width: 44, height: 40).background(ear.listening ? AnyShapeStyle(Color(hex: 0xE0433F)) : AnyShapeStyle(.clear), in: Capsule())
                }.buttonStyle(Press()).disabled(ear.writing || home.moodBusy || home.demo).accessibilityLabel(ear.listening ? "Done speaking" : "Say it")
            }
            .font(.system(size: 17, weight: .medium)).padding(.leading, 14).padding(.trailing, 4).frame(height: 48).background(p.track, in: Capsule())
            HStack(spacing: 8) {
                ForEach(ideas, id: \.0) { idea in
                    Button { ask(idea.1) } label: { Text(idea.0).font(.system(size: 14, weight: .semibold)).lineLimit(1).fixedSize().padding(.horizontal, 13).frame(minHeight: 40).background(p.track, in: Capsule()) }.buttonStyle(Press())
                }
            }.disabled(home.moodBusy).opacity(home.moodBusy ? 0.5 : 1)
        }.card(p.card, padding: 14)
        .onDisappear { ear.cancel() }
    }
    private func ask(_ t: String) { typing = false; home.askMood(t); text = "" }
}

struct CrateBox: View {
    let crate: Crate
    let width: CGFloat
    let open: () -> Void
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), front = Self.covers(crate.songs)
        Button(action: open) {
            ZStack(alignment: .bottom) {
                ForEach(Array(front.enumerated().reversed()), id: \.offset) { i, art in
                    let w = width - CGFloat(i) * 9
                    WebPicture(url: art).frame(width: w, height: w).clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(.black.opacity(Double(i) * 0.13)))
                        .shadow(color: .black.opacity(0.25), radius: 5, y: 3).rotationEffect(.degrees([0, 1.6, -1.8, 1][i])).offset(y: -52 - CGFloat(i) * width * 0.17)
                }
                VStack(alignment: .leading, spacing: 2) { Text(crate.name).font(.system(size: 16, weight: .bold)); Text(crate.note).font(.system(size: 13, weight: .medium)).foregroundStyle(p.muted) }.lineLimit(1)
                    .padding(.horizontal, 14).frame(maxWidth: .infinity, alignment: .leading).frame(height: 64)
                    .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(p.card).shadow(color: Color(hex: 0x325096, p.dark ? 0.4 : 0.16), radius: 10, y: -2))
            }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }.buttonStyle(Press()).accessibilityElement(children: .ignore).accessibilityLabel("\(crate.name), \(crate.note)").accessibilityAddTraits(.isButton)
    }
    /// The first four different covers.
    static func covers(_ songs: [Song]) -> [URL?] {
        var out: [URL?] = []
        for s in songs where s.art == nil || !out.contains(s.art) { out.append(s.art); if out.count == 4 { break } }
        return out
    }
}

struct Cassette: View {
    let tape: Tape
    let tap: () -> Void
    private var tint: Color { let c: [UInt32] = [0x3557C9, 0xD98324, 0x1F9A78, 0xC2407E, 0x7A5CFF, 0xC4483A]; return Color(hex: c[tape.uri.unicodeScalars.reduce(0) { ($0 + Int($1.value)) % c.count }]) }
    var body: some View {
        Button(action: tap) {
            RoundedRectangle(cornerRadius: 13, style: .continuous).fill(LinearGradient(colors: [Color(hex: 0x3A3D4B), Color(hex: 0x20222C)], startPoint: .top, endPoint: .bottom))
                .overlay(alignment: .top) {
                    VStack(spacing: 0) {
                        Text(tape.name).font(.system(size: 13, weight: .bold)).foregroundStyle(Color(hex: 0x1A1D2B)).lineLimit(1).padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 26).background(Color(hex: 0xF6F2E8))
                        ZStack {
                            WebPicture(url: tape.art, symbol: "circle.dotted").overlay(tint.opacity(0.45))
                            HStack(spacing: 34) { ForEach(0..<2) { _ in Circle().fill(Color(hex: 0xF6F2E8)).frame(width: 27, height: 27).overlay { ForEach(0..<3) { i in Capsule().fill(Color(hex: 0x20222C)).frame(width: 3, height: 19).rotationEffect(.degrees(Double(i) * 60)) } } } }
                                .padding(.horizontal, 12).frame(height: 38).background(Color(hex: 0x15161D), in: Capsule())
                        }
                    }.clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous)).padding(.horizontal, 10).padding(.top, 9).padding(.bottom, 17)
                }
                .overlay(alignment: .bottom) { HStack(spacing: 26) { ForEach(0..<3) { _ in Circle().fill(.black.opacity(0.55)).frame(width: 6, height: 6) } }.padding(.bottom, 6) }
                .frame(height: 112).shadow(color: .black.opacity(0.28), radius: 8, y: 5)
        }.buttonStyle(Press()).accessibilityElement(children: .ignore).accessibilityLabel("Play \(tape.name)").accessibilityAddTraits(.isButton)
    }
}

struct ListeningCard: View {
    let hours: Shelves.Hours
    let listening: Listening
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), most = hours.minutes.max() ?? 1
        HStack(alignment: .bottom, spacing: 18) {
            VStack(alignment: .leading, spacing: 2) {
                Text(listening.title).font(.system(size: 19, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8)
                Text(listening.detail).font(.system(size: 13, weight: .medium)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true)
            }.frame(width: 172, alignment: .leading)
            VStack(spacing: 5) {
                GeometryReader { g in
                    HStack(alignment: .bottom, spacing: 4) {
                        ForEach(hours.minutes.indices, id: \.self) { i in
                            Capsule().fill(listening.loud.contains(i) ? AnyShapeStyle(LinearGradient(colors: [Color(hex: 0xFFB04A), Color(hex: 0xE2553F)], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(Color(hex: 0x9A7BEA).opacity(0.65)))
                                .frame(height: max(6, g.size.height * hours.minutes[i] / most))
                        }
                    }.frame(maxHeight: .infinity, alignment: .bottom)
                }.frame(height: 56)
                HStack { Text("12 am"); Spacer(); Text("12 pm"); Spacer(); Text("11 pm") }.font(.system(size: 12, weight: .medium)).foregroundStyle(p.muted)
            }
        }.card(p.card, padding: 16).accessibilityElement(children: .ignore).accessibilityLabel("\(listening.title). \(listening.detail)")
    }
}

// MARK: An open crate

/// Records standing in a row. Swipe, or tap one to bring it to the front.
struct CoverFlow: View {
    struct Item: Identifiable, Equatable { let id: String; let art: URL? }
    let items: [Item]
    @Binding var at: Int
    let play: () -> Void
    @GestureState private var pull: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        GeometryReader { g in
            let size = min(340, g.size.height * 0.92, g.size.width * 0.5), step = size * 0.38, spot = CGFloat(at) - pull / step
            let near = items.indices.filter { abs(CGFloat($0) - spot) < 5.5 }
            ZStack {
                ForEach(near, id: \.self) { i in
                    let d = CGFloat(i) - spot, turn = max(-1, min(1, d)), away = abs(d)
                    WebPicture(url: items[i].art).frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(.black.opacity(min(0.4, Double(away) * 0.12))))
                        .shadow(color: .black.opacity(0.35), radius: 14, y: 9)
                        .rotation3DEffect(.degrees(still ? 0 : -48 * turn), axis: (0, 1, 0), perspective: 0.5)
                        .scaleEffect(1.06 - 0.14 * min(1, away)).offset(x: size * 0.43 * turn + step * d).opacity(away > 4.5 ? Double(5.5 - away) : 1)
                        .zIndex(-Double(away))
                        .onTapGesture { if i == at { play() } else { withAnimation(.spring(duration: 0.4)) { at = i } } }
                }
            }.frame(width: g.size.width, height: g.size.height).contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 8).updating($pull) { v, s, _ in s = v.translation.width }
                    .onEnded { v in
                        let to = CGFloat(at) - v.predictedEndTranslation.width / step
                        withAnimation(.spring(duration: 0.45)) { at = max(0, min(items.count - 1, Int(to.rounded()))) }
                    })
                .animation(.interactiveSpring, value: pull)
        }
        .mask { LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.06), .init(color: .black, location: 0.94), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing).padding(.vertical, -30) }
        .accessibilityElement().accessibilityLabel("Records").accessibilityValue("\(at + 1) of \(items.count)").accessibilityAdjustableAction { at = max(0, min(items.count - 1, at + ($0 == .increment ? 1 : -1))) }
    }
}

struct OpenCrate: View {
    let shelves: Shelves
    @Binding var open: String?
    let wide: Bool
    @State private var at = 0 // opens a few records in, so there is something on both sides
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme

    private var tabs: [(String, String)] { shelves.crates.map { ($0.id, $0.name) } + (shelves.albums.isEmpty ? [] : [("albums", "Saved albums")]) + (shelves.tapes.isEmpty ? [] : [("tapes", "Tapes")]) }
    var body: some View {
        let p = Palette(scheme), songs = shelves.crates.first { $0.id == open }?.songs ?? []
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button { withAnimation(.easeOut(duration: 0.25)) { open = nil } } label: { Label("Back", systemImage: "chevron.left").font(.system(size: 15, weight: .bold)).foregroundStyle(p.accent).frame(minHeight: 44) }.buttonStyle(Press()).padding(.trailing, 6)
                ScrollView(.horizontal) { HStack(spacing: 8) { ForEach(tabs, id: \.0) { t in Pick(text: t.1, on: open == t.0) { withAnimation(.easeOut(duration: 0.2)) { open = t.0 } } } } }.scrollIndicators(.hidden)
            }
            if open == "tapes" {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: 16)], spacing: 18) { ForEach(shelves.tapes) { t in Cassette(tape: t) { home.play(t) } } }.padding(.vertical, 18).padding(.horizontal, 4)
                }.scrollIndicators(.hidden)
            } else if open == "albums" {
                flow(shelves.albums.map { .init(id: $0.id, art: $0.art) }, shelves.albums.indices.contains(at) ? (shelves.albums[at].name, shelves.albums[at].by) : ("", "")) { home.play(shelves.albums[at]) }
            } else {
                flow(songs.map { .init(id: $0.id, art: $0.art) }, songs.indices.contains(at) ? (Song.short(songs[at].title), songs[at].artist) : ("", ""), mix: { home.shuffle(songs) }) { home.play(songs, from: songs[at]) }
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity).card(p.card, padding: 20)
        .onChange(of: open, initial: true) { at = max(0, min(3, ((open == "albums" ? shelves.albums.count : songs.count) - 1) / 2)) }
    }
    @ViewBuilder private func flow(_ items: [CoverFlow.Item], _ words: (String, String), mix: (() -> Void)? = nil, play: @escaping () -> Void) -> some View {
        let p = Palette(scheme), here = items.indices.contains(at)
        CoverFlow(items: items, at: $at) { if here { play() } }.padding(.vertical, 12).frame(maxHeight: 400).frame(maxHeight: .infinity).id(open).sensoryFeedback(.selection, trigger: at)
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) { Text(words.0).font(.system(size: 21, weight: .bold)); Text(words.1).font(.system(size: 15, weight: .medium)).foregroundStyle(p.muted) }.lineLimit(1)
            Spacer(minLength: 8)
            if let mix { Button(action: mix) { Label(wide ? "Shuffle the crate" : "Shuffle", systemImage: "shuffle").font(.system(size: 16, weight: .bold)).fixedSize().padding(.horizontal, 20).frame(height: 50).background(p.track, in: Capsule()) }.buttonStyle(Press()) }
            Button { if here { play() } } label: { Label("Play this record", systemImage: "play.fill").font(.system(size: 16, weight: .bold)).fixedSize().foregroundStyle(.white).padding(.horizontal, 24).frame(height: 50).background(p.selection, in: Capsule()) }.buttonStyle(Press())
        }.disabled(home.musicStarting != nil)
    }
}

/// A pill to choose between a few things.
struct Pick: View {
    let text: String, on: Bool
    var height: CGFloat = 44
    let tap: () -> Void
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        Button(action: tap) {
            Text(text).font(.system(size: 15, weight: .semibold)).lineLimit(1).fixedSize().foregroundStyle(on ? .white : p.ink).padding(.horizontal, 15).frame(height: height)
                .background(on ? AnyShapeStyle(p.selection) : AnyShapeStyle(p.track), in: Capsule())
        }.buttonStyle(Press()).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: The page

struct MusicPage: View {
    let wide: Bool
    @State var open: String?
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 14) {
            PageTitle(text: "Music")
            if let s = home.shelves, open != nil {
                RecordPlayer(tall: false, queue: wide)
                OpenCrate(shelves: s, open: $open, wide: wide)
            } else if wide {
                HStack(spacing: 14) { RecordPlayer(tall: true); VStack(spacing: 14) { shelves } }
            } else {
                RecordPlayer(tall: false); shelves
            }
        }
        .frozen(home.frozen)
        .ignoresSafeArea(.keyboard)
        .task(id: home.canLoad) { while home.canLoad && !Task.isCancelled { await home.loadSpeakers(); try? await Task.sleep(for: .seconds(20)) } }
        .task(id: home.canLoad) {
            // By whether this try worked: records from last time are on screen either way.
            while home.canLoad && !Task.isCancelled { let ok = await home.loadShelves(); try? await Task.sleep(for: ok ? .seconds(1800) : .seconds(15)) }
        }
        // Spotify needs a moment before its queue follows a new song.
        .task(id: "\(home.canLoad)\(home.player?.title ?? "")\(home.player?.shuffle == true)") { try? await Task.sleep(for: .seconds(1)); if home.canLoad && !Task.isCancelled { await home.loadNext() } }

    }

    @ViewBuilder private var shelves: some View {
        let p = Palette(scheme)
        MoodBox()
        if let s = home.shelves {
            GeometryReader { g in
                let w = min((g.size.width - 28) / 3 - 14, (g.size.height - 52) / 1.52)
                HStack(spacing: 14) { ForEach(s.crates.prefix(3)) { c in CrateBox(crate: c, width: w) { go(c.id) } } }
            }.frame(minHeight: 150)
            if !s.tapes.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    HStack {
                        Text("Tapes").font(.system(size: 17, weight: .bold)); Spacer()
                        Button { go("tapes") } label: { Text("All \(s.tapes.count) playlists").font(.system(size: 14, weight: .semibold)).foregroundStyle(p.accent).frame(minHeight: 36) }.buttonStyle(Press())
                    }
                    HStack(spacing: 12) { ForEach(s.tapes.prefix(3)) { t in Cassette(tape: t) { home.play(t) } } }
                }.card(p.card, padding: 16)
            }
            if let l = Listening(s.hours) { ListeningCard(hours: s.hours, listening: l) }
        } else {
            VStack(spacing: 12) {
                if let t = home.shelvesProblem { Text(t).font(.system(size: 16, weight: .medium)).multilineTextAlignment(.center) } else { ProgressView(); Text("Getting your records").font(.system(size: 16, weight: .medium)) }
            }.foregroundStyle(p.muted).frame(maxWidth: .infinity, maxHeight: .infinity).card(p.card)
        }
    }
    private func go(_ id: String) { withAnimation(.easeOut(duration: 0.25)) { open = id } }
}
