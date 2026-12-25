import SwiftUI
import WebKit

// MARK: Camera

/// Still pictures, refreshed for as long as the view is on screen.
struct CameraStills: View {
    let camera: String
    let every: Duration
    var sample: String?
    @Environment(HomeStore.self) private var home
    @State private var picture: UIImage?
    @State private var misses = 0

    var body: some View {
        GeometryReader { g in
            ZStack {
                Color(hex: 0x1A2340)
                if let shown = home.demo ? sample.flatMap({ UIImage(named: $0) }) : picture {
                    Image(uiImage: shown).resizable().scaledToFill().frame(width: g.size.width, height: g.size.height).clipped().opacity(misses > 2 ? 0.35 : 1)
                } else if misses == 0 { ProgressView().tint(.white) }
                if misses > 2 { Label("The camera isn’t answering", systemImage: "video.slash").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white) }
            }
        }
        .task(id: "\(camera)\(home.frozen)\(home.demo)\(every)") {
            guard !home.demo, !home.frozen else { return }
            while !Task.isCancelled {
                if let d = try? await home.client?.frame(camera), let i = await UIImage(data: d)?.byPreparingForDisplay() { picture = i; misses = 0 }
                else if !Task.isCancelled { misses += 1 }
                try? await Task.sleep(for: misses > 2 ? max(every, .seconds(5)) : every)
            }
        }
    }
}

struct CameraCard: View {
    let camera: HomeLayout.Camera
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            CameraStills(camera: camera.entity, every: .seconds(5), sample: "sample-camera")
                .overlay(alignment: .bottomLeading) { CameraTag(text: camera.name).padding(12) }
                .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        }.buttonStyle(Press()).accessibilityLabel(camera.name).accessibilityHint("Opens live video")
    }
}

struct CameraTag: View {
    let text: String
    var live = false
    var body: some View {
        HStack(spacing: 7) { if live { Circle().fill(Color(hex: 0xFF5B5B)).frame(width: 8, height: 8) }; Text(text) }
            .font(.system(size: 14, weight: .semibold)).foregroundStyle(.white).padding(.horizontal, 13).frame(height: 34).background(Color(hex: 0x0F1730, 0.78), in: Capsule())
    }
}

struct CameraPage: View {
    @Environment(HomeStore.self) private var home
    var body: some View {
        VStack(spacing: 14) {
            PageTitle(text: "Camera")
            RoomCamera()
        }
        .frozen(home.frozen)
    }
}

/// The room camera, live when it can be and a picture twice a second until then. Nothing in a home without one.
struct RoomCamera: View {
    var fills = false // takes the space it is given instead of keeping the picture's shape
    @Environment(HomeStore.self) private var home
    @State private var live = false
    @State private var attempt = 0
    var body: some View { if let c = home.layout.roomCamera { if fills { feed(c) } else { feed(c).aspectRatio(16 / 9, contentMode: .fit) } } }
    private func feed(_ camera: HomeLayout.Camera) -> some View {
        ZStack {
            CameraStills(camera: camera.entity, every: live ? .seconds(30) : .milliseconds(500), sample: "sample-camera")
            if !home.demo, !home.frozen, let c = home.client {
                LiveVideo(client: c, stream: camera.stream) { on in
                    live = on
                    if !on { Task { try? await Task.sleep(for: .seconds(6)); attempt += 1 } }
                }.id(attempt).opacity(live ? 1 : 0).allowsHitTesting(false)
            }
        }
        .overlay(alignment: .bottomLeading) { CameraTag(text: home.demo ? "Sample picture" : live ? "\(camera.name), live" : camera.name, live: live).padding(fills ? 12 : 16) }
        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
        .accessibilityElement(children: .ignore).accessibilityLabel(live ? "\(camera.name), live video" : camera.name)
        .onChange(of: home.frozen) { _, _ in live = false }
    }
}

/// Live video with a fraction of a second of delay. The page inside only ever sees connection details, never the key.
struct LiveVideo: UIViewRepresentable {
    let client: HomeClient
    let stream: String
    let changed: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true; c.mediaTypesRequiringUserActionForPlayback = []; c.websiteDataStore = .nonPersistent()
        c.userContentController.add(context.coordinator, name: "bot")
        let w = WKWebView(frame: .zero, configuration: c)
        w.isOpaque = false; w.backgroundColor = .clear; w.scrollView.isScrollEnabled = false; w.scrollView.contentInsetAdjustmentBehavior = .never
        context.coordinator.web = w
        w.loadHTMLString(Self.page, baseURL: nil)
        return w
    }
    func updateUIView(_ w: WKWebView, context: Context) {}
    static func dismantleUIView(_ w: WKWebView, coordinator: Coordinator) {
        coordinator.over = true
        w.configuration.userContentController.removeScriptMessageHandler(forName: "bot")
        w.evaluateJavaScript("pc.close()"); w.stopLoading()
    }

    @MainActor final class Coordinator: NSObject, WKScriptMessageHandler {
        let parent: LiveVideo
        weak var web: WKWebView?
        var over = false
        init(_ p: LiveVideo) { parent = p }
        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
            guard !over, let b = m.body as? [String: String] else { return }
            if let offer = b["offer"] {
                Task {
                    do {
                        let answer = try await parent.client.video(parent.stream, offer: offer)
                        _ = try await web?.callAsyncJavaScript("await pc.setRemoteDescription({type:'answer',sdp:sdp})", arguments: ["sdp": answer], contentWorld: .page)
                    } catch { end() }
                }
            } else if b["state"] == "playing" { parent.changed(true) } else { end() }
        }
        private func end() { if !over { over = true; parent.changed(false) } }
    }

    private static let page = """
    <!doctype html><meta name=viewport content="width=device-width"><style>html,body{margin:0;height:100%;background:transparent}video{width:100%;height:100%;object-fit:cover}</style>
    <video id=v autoplay muted playsinline></video><script>
    const say=m=>webkit.messageHandlers.bot.postMessage(m), v=document.getElementById('v'), pc=new RTCPeerConnection();
    let ok=false,last=-1,still=0; pc.addTransceiver('video',{direction:'recvonly'});
    pc.ontrack=e=>{v.srcObject=e.streams[0]||new MediaStream([e.track]);v.play().catch(()=>{})};
    v.onplaying=()=>{ok=true;say({state:'playing'})};
    pc.onconnectionstatechange=()=>{if(['failed','closed'].includes(pc.connectionState))say({state:'failed'})};
    setTimeout(()=>{if(!ok)say({state:'failed'})},8000);
    setInterval(()=>{if(!ok)return;still=v.currentTime===last?still+1:0;last=v.currentTime;if(still>4)say({state:'failed'})},1000);
    (async()=>{await pc.setLocalDescription(await pc.createOffer());
     if(pc.iceGatheringState!=='complete')await new Promise(r=>{pc.onicegatheringstatechange=()=>pc.iceGatheringState==='complete'&&r();setTimeout(r,800)});
     say({offer:pc.localDescription.sdp})})().catch(()=>say({state:'failed'}));
    </script>
    """
}

// MARK: Music

struct Artwork: View {
    let url: URL?
    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(hex: 0xFF8A5C), Color(hex: 0xE0428F), Color(hex: 0x6A40F0)], startPoint: .topLeading, endPoint: .bottomTrailing)
            GeometryReader { g in Image(systemName: "music.note").font(.system(size: g.size.width * 0.36, weight: .medium)).foregroundStyle(.white.opacity(0.92)).frame(width: g.size.width, height: g.size.height) }
            if let url { AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.3))) { if let i = $0.image { i.resizable().scaledToFill() } } }
        }.accessibilityHidden(true)
    }
}

struct MusicCard: View {
    let open: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), m = home.player
        HStack(spacing: 12) {
            Button(action: open) {
                HStack(spacing: 12) {
                    Artwork(url: m?.art).frame(width: 48, height: 48).clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(m?.title ?? "Nothing playing").font(.system(size: 16, weight: .semibold))
                        Text(m.map { $0.artist.isEmpty ? $0.speaker : $0.artist } ?? "Choose a speaker").font(.system(size: 14)).foregroundStyle(p.muted)
                    }.lineLimit(1)
                    Spacer(minLength: 0)
                }
            }.buttonStyle(Press()).accessibilityHint("Opens Music")
            if m != nil { PlayButton(size: 44) }
        }.frame(height: 48).card(p.card, padding: 14)
    }
}

struct PlayButton: View {
    let size: CGFloat
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let on = home.player?.playing == true
        Button { home.playPause() } label: {
            Image(systemName: on ? "pause.fill" : "play.fill").font(.system(size: size * 0.36, weight: .bold)).contentTransition(.symbolEffect(.replace))
                .foregroundStyle(.white).frame(width: size, height: size).background(Palette(scheme).selection, in: Circle())
        }.buttonStyle(Press()).accessibilityLabel(on ? "Pause" : "Play")
    }
}

// MARK: Printer

let printGreen = LinearGradient(colors: [Color(hex: 0x1F9E96), Color(hex: 0x4FD6BE)], startPoint: .leading, endPoint: .trailing)

struct PrintBar: View {
    let percent: Int
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        GeometryReader { g in ZStack(alignment: .leading) { Capsule().fill(Palette(scheme).track); Capsule().fill(printGreen).frame(width: max(g.size.height, g.size.width * Double(percent) / 100)) } }
            .animation(.easeOut(duration: 0.5), value: percent).accessibilityHidden(true)
    }
}

struct PrintCard: View {
    let open: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), r = home.printer
        Button(action: open) {
            VStack(spacing: 9) {
                HStack { Text(r.isPaused ? "Print paused" : "Printing").font(.system(size: 16, weight: .semibold)); Spacer(); Text("\(r.percent)%").bold().monospacedDigit(); Text(r.timeLeft).foregroundStyle(p.muted) }.font(.system(size: 15)).lineLimit(1)
                PrintBar(percent: r.percent).frame(height: 9)
            }.card(p.card, padding: 14)
        }.buttonStyle(Press()).accessibilityHint("Opens Printer")
    }
}
