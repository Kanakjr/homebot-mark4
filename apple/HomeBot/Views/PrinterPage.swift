import SwiftUI

/// What is on the plate, both cameras, and the controls.
struct PrinterPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @State private var showing = false
    var body: some View {
        let r = home.printer, open = { showing = true }
        VStack(spacing: 14) {
            PageTitle(text: "Printer")
            if wide {
                HStack(spacing: 14) {
                    PrintHero(recent: open)
                    if !home.layout.cameras.isEmpty { VStack(spacing: 14) { RoomCamera(fills: true); PrinterCamera() }.frame(width: 356) }
                }
                HStack(spacing: 14) {
                    Spools()
                    if r.isPrinting { PrinterHeat().frame(width: 238); PrintControls().frame(width: 344) }
                    else if !home.prints.isEmpty { RecentStrip(count: 3, open: open).frame(width: 596) }
                }.frame(height: 192)
            } else {
                ScrollView {
                    VStack(spacing: 14) {
                        PrintHero(recent: open).frame(height: 480)
                        if !home.layout.cameras.isEmpty { HStack(spacing: 14) { RoomCamera(fills: true); PrinterCamera() }.frame(height: 250) }
                        if r.isPrinting {
                            HStack(spacing: 14) { PrinterHeat(); PrintControls().frame(width: 344) }.frame(height: 192)
                            Spools().frame(height: 192)
                        } else {
                            Spools().frame(height: 192)
                            if !home.prints.isEmpty { RecentStrip(count: 3, open: open).frame(height: 192) }
                        }
                    }.padding(.bottom, 20)
                }.scrollIndicators(.hidden).scrollClipDisabled()
            }
        }
        .frozen(home.frozen)
        .sheet(isPresented: $showing) { RecentPrints() }
        .task(id: "\(r.job)\(r.isPrinting)\(home.canLoad)") {
            // The picture of a new job arrives a little after the job does.
            while home.canLoad && !Task.isCancelled {
                await home.loadPrints()
                let waiting = home.printer.isPrinting && home.shownPrint.flatMap { home.printArt[$0.id] } == nil
                let shaping = home.printer.isPrinting && home.printShape?.id != home.printNow // its 3D shape takes a minute more
                try? await Task.sleep(for: .seconds(waiting ? 8 : shaping ? 15 : 60))
            }
        }
    }
}

// MARK: The model

private struct PrintHero: View {
    let recent: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let r = home.printer, print = home.shownPrint
        ZStack {
            Group {
                if let print, let m = home.printShape, m.id == print.id {
                    PrintModel(shape: m.shape, built: r.isPrinting ? m.shape.height(layer: r.layer, fallback: r.built) : m.shape.size.z, working: r.isPrinting && !r.isPaused)
                        .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous)).transition(.opacity)
                        .padding(.top, -88).padding(.bottom, r.isPrinting ? -134 : -110).padding(.horizontal, -66) // to the card's edges, so it can be held anywhere
                } else if let art = print.flatMap({ home.printArt[$0.id] }) { BuildUp(art: art, done: r.isPrinting ? r.built : 1, moving: r.isPrinting && !r.isPaused) }
                else { Image(systemName: "cube.transparent").font(.system(size: 120, weight: .thin)).opacity(0.8).accessibilityHidden(true) }
            }.padding(.top, 62).padding(.bottom, r.isPrinting ? 108 : 84).padding(.horizontal, 40)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title(r, print)).font(.system(size: 23, weight: .bold)).lineLimit(1).minimumScaleFactor(0.7)
                        Text(home.printerBusy ?? line(r, print)).font(.system(size: 16, weight: .semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
                    }.accessibilityElement(children: .combine)
                    Spacer(minLength: 0)
                    if !home.prints.isEmpty {
                        Button(action: recent) {
                            Label("Recent prints", systemImage: "square.grid.2x2.fill").font(.system(size: 15, weight: .bold)).lineLimit(1).fixedSize()
                                .padding(.horizontal, 16).frame(height: 44).background(.white.opacity(0.2), in: Capsule())
                        }.buttonStyle(Press())
                    }
                }
                Spacer(minLength: 0)
                HStack(alignment: .bottom) {
                    if r.isPrinting {
                        HStack(alignment: .firstTextBaseline, spacing: 2) { Text("\(r.percent)").font(.system(size: 92, weight: .bold)).tracking(-3).contentTransition(.numericText()); Text("%").font(.system(size: 40, weight: .bold)) }
                            .monospacedDigit().padding(.bottom, -14).accessibilityElement(children: .ignore).accessibilityLabel("\(r.percent) percent")
                        Spacer(minLength: 8)
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(r.isPaused ? "Paused" : r.minutesLeft > 0 ? "\(r.timeLeft) left" : "Working out the time").font(.system(size: 22, weight: .bold))
                            if r.minutesLeft > 0 { Text(r.isPaused ? "\(r.timeLeft) left" : "Done at \(clockText(Date().addingTimeInterval(Double(r.minutesLeft) * 60)))").font(.system(size: 16, weight: .semibold)) }
                        }.monospacedDigit().accessibilityElement(children: .combine)
                    } else {
                        if let print, print.length != nil || print.weight != nil {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(print.length ?? print.weight ?? "").font(.system(size: 34, weight: .bold))
                                if print.length != nil, let w = print.weight { Text("\(w) of filament").font(.system(size: 16, weight: .semibold)) }
                            }.accessibilityElement(children: .combine)
                        }
                        Spacer(minLength: 8)
                        if !r.isOffline { LightButton().frame(width: 124) }
                    }
                }
            }
        }
        .foregroundStyle(.white).frame(maxWidth: .infinity, maxHeight: .infinity)
        .card(LinearGradient(colors: (scheme == .dark ? [0x14514F, 0x173A5E, 0x1E2A5C] : [0x12A88F, 0x118A9C, 0x2B66D0]).map { Color(hex: $0) }, startPoint: .topLeading, endPoint: .bottomTrailing), padding: 26)
        .animation(.easeOut(duration: 0.4), value: r.percent)
    }
    private func title(_ r: Printer, _ print: PastPrint?) -> String {
        if r.isPrinting { return print?.title ?? (r.job.isEmpty ? "Unnamed print" : r.job.replacingOccurrences(of: "_", with: " ")) }
        return r.isOffline ? "The printer is off" : r.state == "failed" ? "The last print stopped" : r.state == "finish" ? "The print is done" : "Ready to print"
    }
    private func line(_ r: Printer, _ print: PastPrint?) -> String {
        if r.isPrinting { return r.layer > 0 && r.layers > 0 ? "Layer \(r.layer) of \(r.layers)" : "Getting ready" }
        if ["failed", "finish"].contains(r.state) { return "Clear the plate before you start another" }
        return print.map { "Last print: \($0.title), \(["Today", "Yesterday"].contains($0.day) ? $0.day.lowercased() : $0.day)" } ?? (r.isOffline ? "Turn it on and it shows up here by itself" : "Send it a print and you can follow it here")
    }
}

/// The model fills from the plate up; what is still to come is a pale ghost.
private struct BuildUp: View {
    let art: UIImage
    let done: Double
    let moving: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var right = false
    var body: some View {
        Image(uiImage: art).renderingMode(.template).resizable().scaledToFit().foregroundStyle(.white.opacity(0.28))
            .overlay {
                GeometryReader { g in
                    let y = g.size.height * (1 - done)
                    Image(uiImage: art).resizable().frame(width: g.size.width, height: g.size.height)
                        .mask(alignment: .bottom) { Rectangle().frame(height: g.size.height * done) }
                    if done < 1 {
                        Capsule().fill(.white).frame(width: g.size.width + 48, height: 3).shadow(color: Color(hex: 0xFFE08A), radius: 12).offset(x: -24, y: y - 1.5)
                        Circle().fill(.white).frame(width: 14, height: 14).shadow(color: Color(hex: 0xFFE08A), radius: 9)
                            .offset(x: g.size.width * (right ? 0.86 : 0.1), y: y - 7)
                            .animation(moving && !still ? .easeInOut(duration: 2.4).repeatForever(autoreverses: true) : .default, value: right)
                    }
                }
            }
            .background(alignment: .bottom) { Ellipse().fill(.black.opacity(0.22)).frame(height: 40).blur(radius: 16).offset(y: 22).padding(.horizontal, 10) }
            .onAppear { right = moving && !still }.onChange(of: moving) { _, on in right = on && !still }
            .animation(.easeOut(duration: 0.8), value: done).frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityHidden(true)
    }
}

// MARK: Cards

private struct PrinterCamera: View {
    @Environment(HomeStore.self) private var home
    var body: some View { if let c = home.layout.printerCamera { feed(c) } }
    private func feed(_ camera: HomeLayout.Camera) -> some View {
        let on = home.entities[camera.entity]?.attributes["has_frame"]?.bool == true
        return ZStack {
            LinearGradient(colors: [Color(hex: 0x46506E), Color(hex: 0x16203F)], startPoint: .top, endPoint: .bottom)
            if on { CameraStills(camera: camera.entity, every: .seconds(1)) }
            else { VStack(spacing: 10) { Image(systemName: "video.slash").font(.system(size: 28)); Text("No picture right now").font(.system(size: 15, weight: .semibold)) }.foregroundStyle(.white.opacity(0.9)) }
        }.overlay(alignment: .bottomLeading) { CameraTag(text: "Printer Cam").padding(12) }.clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            .accessibilityElement(children: .ignore).accessibilityLabel(on ? "Printer camera" : "Printer camera, no picture right now")
    }
}

private struct Spools: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), trays = home.printer.trays
        VStack(alignment: .leading, spacing: 10) {
            Text("Filament").font(.system(size: 17, weight: .bold))
            if trays.isEmpty { Text(home.printer.isOffline ? "The spools show when the printer is on." : "The printer hasn’t reported its spools.").font(.system(size: 15)).foregroundStyle(p.muted) }
            HStack(spacing: 0) { ForEach(trays.prefix(4)) { spool($0, p) } }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).card(p.card)
    }
    private func spool(_ t: Printer.Tray, _ p: Palette) -> some View {
        let light = brightness(t.colour) > 0.25
        return VStack(spacing: 5) {
            ZStack {
                if t.empty { Circle().strokeBorder(p.muted.opacity(0.5), style: StrokeStyle(lineWidth: 1.5, dash: [4])) } else {
                    Circle().fill(Color(hex: t.colour)).overlay(Circle().strokeBorder(p.muted.opacity(0.35)))
                    ForEach(1..<4) { Circle().stroke((light ? Color.black : .white).opacity(light ? 0.08 : 0.16), lineWidth: 1).padding(CGFloat($0) * 5) }
                    Circle().fill(p.dark ? Color(hex: 0x1D2C56) : .white).frame(width: 19).overlay(Circle().strokeBorder(p.muted.opacity(0.35)))
                }
            }.frame(width: 58, height: 58).padding(5).overlay { if t.active { Circle().strokeBorder(p.accent, lineWidth: 3) } }
            Text(t.empty ? "Empty" : t.type).font(.system(size: 15, weight: .semibold))
            Text(t.empty ? " " : t.active ? "In use" : colourName(t.colour)).font(.system(size: 13, weight: .medium)).foregroundStyle(t.active ? p.accent : p.muted)
        }.lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity).accessibilityElement(children: .combine)
    }
    private func brightness(_ c: UInt32) -> Double { (Double(c >> 16 & 255) * 0.3 + Double(c >> 8 & 255) * 0.59 + Double(c & 255) * 0.11) / 255 }
}

/// A plain word for a spool's colour.
func colourName(_ c: UInt32) -> String {
    var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0
    UIColor(red: CGFloat(c >> 16 & 255) / 255, green: CGFloat(c >> 8 & 255) / 255, blue: CGFloat(c & 255) / 255, alpha: 1).getHue(&h, saturation: &s, brightness: &b, alpha: nil)
    if b < 0.2 || b < 0.3 && s < 0.4 { return "Black" }
    if s < 0.12 { return b > 0.9 ? "White" : "Grey" }
    switch h * 360 {
    case ..<14, 345...: return s < 0.5 && b > 0.7 ? "Pink" : "Red"
    case ..<42: return b < 0.65 ? "Brown" : "Orange"
    case ..<70: return "Yellow"
    case ..<165: return "Green"
    case ..<195: return "Teal"
    case ..<255: return "Blue"
    case ..<290: return "Purple"
    default: return "Pink"
    }
}

private struct PrinterHeat: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), r = home.printer
        VStack(alignment: .leading, spacing: 10) {
            Text("Heat").font(.system(size: 17, weight: .bold))
            HStack(spacing: 0) { ring("Nozzle", r.nozzle, r.nozzleTarget, 300, p); ring("Bed", r.bed, r.bedTarget, 110, p) }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).card(p.card)
    }
    private func ring(_ n: String, _ v: Double, _ target: Double, _ top: Double, _ p: Palette) -> some View {
        let going = target > 0 && abs(target - v) > 3
        return VStack(spacing: 6) {
            ZStack {
                Circle().trim(from: 0, to: 0.75).stroke(p.track, style: StrokeStyle(lineWidth: 9, lineCap: .round)).rotationEffect(.degrees(135))
                Circle().trim(from: 0, to: 0.75 * min(1, max(0.01, v / top))).stroke(p.barNow, style: StrokeStyle(lineWidth: 9, lineCap: .round)).rotationEffect(.degrees(135))
                Text("\(Int(v.rounded()))°").font(.system(size: 21, weight: .bold)).monospacedDigit()
            }.frame(width: 80, height: 80).padding(.top, 5)
            Text(going ? "\(n) to \(Int(target))°" : n).font(.system(size: 14, weight: .semibold)).foregroundStyle(p.muted).lineLimit(1).minimumScaleFactor(0.8)
        }.frame(maxWidth: .infinity).animation(.easeOut(duration: 0.5), value: v).accessibilityElement(children: .combine)
    }
}

private struct LightButton: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), on = home.chamberLight, printing = home.printer.isPrinting
        Button { home.print(on ? "turn_off" : "turn_on", label: "Changing light…", entity: "switch.printer_chamber_light") } label: {
            Label("Light", systemImage: on ? "lightbulb.fill" : "lightbulb").font(.system(size: 15, weight: .bold)).foregroundStyle(on ? Color(hex: 0x6A3200) : printing ? p.ink : .white)
                .frame(maxWidth: .infinity, minHeight: 50).background(on ? AnyShapeStyle(Color(hex: 0xFFDFA0)) : printing ? AnyShapeStyle(p.track) : AnyShapeStyle(.white.opacity(0.2)), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }.buttonStyle(Press()).disabled(home.printerBusy != nil).accessibilityLabel("Printer light").accessibilityValue(on ? "On" : "Off")
    }
}

private struct PrintControls: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var sure = false
    @State private var asked = 0
    var body: some View {
        let p = Palette(scheme), r = home.printer
        VStack(alignment: .leading, spacing: 10) {
            Text("Speed").font(.system(size: 17, weight: .bold))
            Segments(options: [("1", "Quiet"), ("2", "Normal"), ("3", "Sport"), ("4", "Max")], selected: "\(r.speed)", track: p.track, ink: p.ink) { home.print("set_speed", ["speed_level": .number(Double($0) ?? 2)], label: "Changing speed…") }
            Spacer(minLength: 0)
            HStack(spacing: 8) {
                LightButton()
                button(r.isPaused ? "Resume" : "Pause", AnyShapeStyle(p.track), p.ink) { home.print(r.isPaused ? "resume" : "pause", label: r.isPaused ? "Resuming…" : "Pausing…") }
                button(sure ? "Sure?" : "Stop", sure ? AnyShapeStyle(Color(hex: 0xC2321F)) : AnyShapeStyle(p.track), sure ? .white : p.ink) {
                    if sure { sure = false; home.print("stop", label: "Stopping…") }
                    else { sure = true; asked += 1; let n = asked; Task { try? await Task.sleep(for: .seconds(4)); if asked == n { sure = false } } }
                }.accessibilityLabel(sure ? "Stop the print, are you sure?" : "Stop").accessibilityHint(sure ? "Ends the print for good" : "Asks once more before stopping")
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).disabled(home.printerBusy != nil).card(p.card).animation(.easeOut(duration: 0.2), value: sure)
    }
    private func button(_ t: String, _ fill: AnyShapeStyle, _ ink: Color, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { Text(t).font(.system(size: 15, weight: .bold)).foregroundStyle(ink).frame(maxWidth: .infinity, minHeight: 50).background(fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous)) }.buttonStyle(Press())
    }
}

// MARK: Recent prints

private struct PrintPicture: View {
    let print: PastPrint
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        ZStack {
            p.track
            if let art = home.printArt[print.id] { Image(uiImage: art).resizable().scaledToFit().padding(10) }
            else { Image(systemName: "cube.transparent").font(.system(size: 26)).foregroundStyle(p.muted) }
        }.accessibilityHidden(true)
    }
}

private struct RecentStrip: View {
    let count: Int
    let open: () -> Void
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        Button(action: open) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 7) { Text("Recent prints"); Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)).opacity(0.7) }.font(.system(size: 17, weight: .bold))
                HStack(spacing: 14) {
                    ForEach(home.prints.prefix(count)) { x in
                        HStack(spacing: 11) {
                            PrintPicture(print: x).frame(width: 88, height: 104).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                            VStack(alignment: .leading, spacing: 3) {
                                Text(x.title).font(.system(size: 15, weight: .semibold)).lineLimit(3)
                                Text(x.day(.abbreviated)).font(.system(size: 13, weight: .medium)).foregroundStyle(p.muted).lineLimit(1).minimumScaleFactor(0.8)
                            }
                            Spacer(minLength: 0)
                        }.multilineTextAlignment(.leading).frame(maxWidth: .infinity)
                    }
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).card(p.card)
        }.buttonStyle(Press()).accessibilityElement(children: .ignore).accessibilityLabel("Recent prints").accessibilityAddTraits(.isButton).accessibilityHint("Shows them all")
    }
}

/// Everything the printer remembers, with pictures.
struct RecentPrints: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let p = Palette(scheme)
        ZStack {
            Backdrop()
            VStack(spacing: 0) {
                HStack {
                    Text("Recent prints").font(.system(size: 28, weight: .bold)).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button { dismiss() } label: { Text("Done").font(.system(size: 16, weight: .bold)).padding(.horizontal, 20).frame(height: 44).background(p.dark ? p.track : .white, in: Capsule()) }.buttonStyle(Press())
                }.padding(.horizontal, 24).padding(.top, 22).padding(.bottom, 16)
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 14)], spacing: 14) {
                        ForEach(home.prints) { x in
                            VStack(alignment: .leading, spacing: 0) {
                                PrintPicture(print: x).frame(height: 150).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                Text(x.title).font(.system(size: 16, weight: .bold)).lineLimit(1).padding(.top, 12)
                                Text("\(x.id == home.printNow ? "Printing now" : x.day), plate \(x.plate)").font(.system(size: 14, weight: .medium)).foregroundStyle(x.id == home.printNow ? p.accent : p.muted).lineLimit(1).padding(.top, 3)
                                Text(x.facts.isEmpty ? " " : x.facts).font(.system(size: 14, weight: .medium)).foregroundStyle(p.muted).lineLimit(1).padding(.top, 2)
                            }.card(p.card, padding: 14).accessibilityElement(children: .combine)
                        }
                    }.padding(.horizontal, 24).padding(.bottom, 28)
                }.scrollIndicators(.hidden)
            }
        }.foregroundStyle(p.ink)
    }
}
