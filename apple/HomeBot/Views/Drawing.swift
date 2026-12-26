import SwiftUI

/// Reads the path data of an SVG drawing, so a picture made for the web is drawn here with the same numbers.
extension Path {
    init(svg d: String) {
        self.init()
        let s = Array(d.utf8); var i = 0
        func skip() { while i < s.count, s[i] == 32 || s[i] == 44 || s[i] == 10 { i += 1 } }
        func more() -> Bool { skip(); return i < s.count && (s[i] == 45 || s[i] == 46 || s[i] == 43 || (48...57).contains(s[i])) }
        func num() -> CGFloat {
            skip(); let from = i; var dot = false
            if i < s.count, s[i] == 45 || s[i] == 43 { i += 1 }
            while i < s.count, (48...57).contains(s[i]) || (s[i] == 46 && !dot) { if s[i] == 46 { dot = true }; i += 1 }
            return CGFloat(Double(String(decoding: s[from..<i], as: UTF8.self)) ?? 0)
        }
        func flag() -> Bool { skip(); defer { i += 1 }; return i < s.count && s[i] == 49 }
        var p = CGPoint.zero, start = CGPoint.zero, c2 = CGPoint.zero, last: UInt8 = 0
        while i < s.count {
            skip(); guard i < s.count else { break }
            var cmd = s[i]; i += 1
            repeat {
                let rel = cmd > 96, up = rel ? cmd - 32 : cmd
                func pt() -> CGPoint { let x = num(), y = num(); return rel ? CGPoint(x: p.x + x, y: p.y + y) : CGPoint(x: x, y: y) }
                let mirror = CGPoint(x: 2 * p.x - c2.x, y: 2 * p.y - c2.y)
                switch up {
                case 77: p = pt(); start = p; move(to: p); cmd = rel ? 108 : 76
                case 76: p = pt(); addLine(to: p)
                case 72: let x = num(); p.x = rel ? p.x + x : x; addLine(to: p)
                case 86: let y = num(); p.y = rel ? p.y + y : y; addLine(to: p)
                case 67: let a = pt(), b = pt(), e = pt(); addCurve(to: e, control1: a, control2: b); c2 = b; p = e
                case 83: let a = last == 67 || last == 83 ? mirror : p; let b = pt(), e = pt(); addCurve(to: e, control1: a, control2: b); c2 = b; p = e
                case 81: let a = pt(), e = pt(); addQuadCurve(to: e, control: a); c2 = a; p = e
                case 84: let a = last == 81 || last == 84 ? mirror : p; let e = pt(); addQuadCurve(to: e, control: a); c2 = a; p = e
                case 65: let rx = num(), ry = num(); _ = num(); let big = flag(), sweep = flag(), e = pt(); arc(p, e, rx, ry, big, sweep); p = e
                case 90: closeSubpath(); p = start
                default: return
                }
                last = up
            } while more()
        }
    }
    /// An SVG arc without a tilt, as a circle's arc squeezed to shape.
    private mutating func arc(_ from: CGPoint, _ to: CGPoint, _ rx: CGFloat, _ ry: CGFloat, _ big: Bool, _ sweep: Bool) {
        guard rx > 0, ry > 0, from != to else { addLine(to: to); return }
        let a = CGPoint(x: from.x / rx, y: from.y / ry), b = CGPoint(x: to.x / rx, y: to.y / ry)
        let dx = b.x - a.x, dy = b.y - a.y, half = hypot(dx, dy) / 2, r = max(1, half)
        let h = sqrt(max(0, r * r - half * half)) * (big == sweep ? -1 : 1)
        let m = CGPoint(x: (a.x + b.x) / 2 - h * dy / (2 * half), y: (a.y + b.y) / 2 + h * dx / (2 * half))
        addArc(center: m, radius: r, startAngle: .radians(atan2(a.y - m.y, a.x - m.x)), endAngle: .radians(atan2(b.y - m.y, b.x - m.x)), clockwise: !sweep, transform: CGAffineTransform(scaleX: rx, y: ry))
    }
}

extension GraphicsContext {
    func fill(_ d: String, _ c: UInt32, _ a: Double = 1) { fill(Path(svg: d), with: .color(Color(hex: c, a))) }
    func line(_ d: String, _ c: UInt32, _ w: CGFloat, _ a: Double = 1, dash: [CGFloat] = []) { stroke(Path(svg: d), with: .color(Color(hex: c, a)), style: StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round, dash: dash)) }
    func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ c: UInt32, _ a: Double = 1) { fill(Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)), with: .color(Color(hex: c, a))) }
    func oval(_ x: CGFloat, _ y: CGFloat, _ rx: CGFloat, _ ry: CGFloat, _ c: UInt32, _ a: Double = 1) { fill(Path(ellipseIn: CGRect(x: x - rx, y: y - ry, width: 2 * rx, height: 2 * ry)), with: .color(Color(hex: c, a))) }
    func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, _ c: UInt32, _ a: Double = 1) { fill(Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r), with: .color(Color(hex: c, a))) }
    func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, down stops: [(UInt32, CGFloat)]) {
        fill(Path(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: r), with: .linearGradient(Gradient(stops: stops.map { .init(color: Color(hex: $0.0), location: $0.1) }), startPoint: CGPoint(x: x, y: y), endPoint: CGPoint(x: x, y: y + h)))
    }
    /// Draws with its own origin, turn (degrees) and size.
    func at(_ x: CGFloat, _ y: CGFloat, turn: Double = 0, scale: CGFloat = 1, tall: CGFloat? = nil, _ draw: (GraphicsContext) -> Void) {
        var g = self; g.translateBy(x: x, y: y); g.rotate(by: .degrees(turn)); g.scaleBy(x: scale, y: tall ?? scale); draw(g)
    }
}

/// The kitchen's pictures: food, fish and groceries, made by art/kitchen_art.py.
enum Art {
    struct Shape { let path: Path; let fill, line: Color?; let style: StrokeStyle; let opacity: Double }
    private static let raw: [String: [String]] = Bundle.main.url(forResource: "kitchen-art", withExtension: "json").flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode([String: [String]].self, from: $0) } ?? [:]
    @MainActor private static var ready: [String: [Shape]] = [:]
    static var names: Set<String> { Set(raw.keys) }

    @MainActor static func shapes(_ name: String) -> [Shape] {
        if let s = ready[name] { return s }
        let made = (raw[name] ?? []).map { line -> Shape in
            let f = line.split(separator: "|", maxSplits: 6, omittingEmptySubsequences: false).map(String.init)
            let colour = { (s: String) in UInt32(s, radix: 16).map { Color(hex: $0) } }
            let numbers = { (s: String) in s.split(separator: " ").compactMap { Double($0).map { CGFloat($0) } } }
            var p = Path(svg: f[6]); let m = numbers(f[5])
            let t = m.count == 6 ? CGAffineTransform(a: m[0], b: m[1], c: m[2], d: m[3], tx: m[4], ty: m[5]) : .identity
            p = p.applying(t)
            let size = sqrt(abs(t.a * t.d - t.b * t.c))
            return Shape(path: p, fill: colour(f[0]), line: colour(f[1]), style: StrokeStyle(lineWidth: (Double(f[2]) ?? 1) * size, lineCap: .round, lineJoin: .round, dash: numbers(f[4]).map { $0 * size }), opacity: Double(f[3]) ?? 1)
        }
        ready[name] = made
        return made
    }
}
extension GraphicsContext {
    @MainActor func art(_ name: String) {
        for s in Art.shapes(name) {
            if let c = s.fill { fill(s.path, with: .color(c.opacity(s.opacity))) }
            if let c = s.line { stroke(s.path, with: .color(c.opacity(s.opacity)), style: s.style) }
        }
    }
}

struct Drawing: View {
    let name: String
    let box: CGSize
    let width: CGFloat
    var body: some View {
        Canvas { g, _ in g.scaleBy(x: width / box.width, y: width / box.width); g.art(name) }
            .frame(width: width, height: width * box.height / box.width).accessibilityHidden(true)
    }
}
struct Plate: View { let recipe: Recipe; let size: CGFloat; var body: some View { Drawing(name: "dish/" + recipe.id, box: .init(width: 200, height: 200), width: size) } }
struct FoodIcon: View { let item: String; var size: CGFloat = 40; var body: some View { Drawing(name: "item/" + item, box: .init(width: 64, height: 64), width: size) } }
struct FishDrawing: View { let id: String; let width: CGFloat; var body: some View { Drawing(name: "fish/" + id, box: .init(width: 200, height: 90), width: width) } }

/// The Ninja Combi, see-through, with what belongs on each level. Drawn after the real one: glass left, panel right, switch on top.
struct CombiView: View {
    enum Phase { case off, steam, cook }
    var up = true
    var function = "Combi Meals"
    var temp = "200°"
    var time = "15:00"
    var level1 = "", level2 = ""
    var phase = Phase.off
    var tray = true, labels = true, done = false
    let width: CGFloat
    @Environment(\.accessibilityReduceMotion) private var still

    init(_ c: Recipe.Cooker, minutes: Int? = nil, time: String? = nil, phase: Phase = .off, level1: Bool = true, level2: Bool = true, labels: Bool = true, done: Bool = false, width: CGFloat) {
        up = c.up; function = c.function; temp = c.temp.map { "\($0)°" } ?? "Auto"; self.time = time ?? (minutes ?? c.minutes).map { "\($0):00" } ?? "Auto"
        self.level1 = level1 ? c.level1 : ""; self.level2 = level2 ? c.level2 : ""; self.phase = phase; tray = level2 && !c.level2.isEmpty; self.labels = labels; self.done = done; self.width = width
    }

    var body: some View {
        let s = width / 520
        ZStack {
            Canvas { g, _ in g.scaleBy(x: s, y: s); g.translateBy(x: 0, y: 20); draw(g) }
            if phase != .off {
                TimelineView(.animation(minimumInterval: 1 / 24, paused: still)) { t in
                    Canvas { g, _ in g.scaleBy(x: s, y: s); g.translateBy(x: 0, y: 20); move(g, still ? 1 : t.date.timeIntervalSinceReferenceDate) }
                }
            }
        }
        .frame(width: width, height: width * 420 / 520)   // 20 above for the raised switch
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Combi cooker: switch \(up ? "up" : "down"), \(function), \(temp), \(time). \(level2.isEmpty ? "Level 2 empty" : level2 + " on Level 2"), \(level1.isEmpty ? "Level 1 empty" : level1 + " on Level 1")")
    }

    private func draw(_ g: GraphicsContext) {
        let hot = phase == .cook, steam = phase == .steam
        g.oval(260, 388, 236, 10, 0, 0.22); g.box(44, 374, 46, 13, 5, 0x1B2029); g.box(430, 374, 46, 13, 5, 0x1B2029)
        var lever = g; lever.translateBy(x: 376, y: 52); lever.rotate(by: .degrees(up ? -34 : 0)); lever.translateBy(x: -376, y: -52)
        lever.box(372, 43, 104, 17, 8.5, 0x39424F); lever.box(440, 45, 33, 13, 6.5, up ? 0x4FB3E8 : 0xF2994A)
        g.dot(380, 52, 15, 0x2A313C); g.dot(380, 52, 6, 0x8D99A8)
        let steel: [(UInt32, CGFloat)] = [(0xF4F6F9, 0), (0xC9D0D9, 0.18), (0xE4E8ED, 0.55), (0xA3ACB8, 1)]
        g.box(58, 24, 270, 30, 15, down: steel); g.box(74, 44, 238, 18, 0, 0x2A313C); g.box(12, 56, 496, 322, 30, down: steel)
        g.box(32, 80, 322, 280, 20, 0x20262F)
        g.box(42, 90, 302, 260, 13, down: hot ? [(0x7A2D12, 0), (0x3B1A12, 0.6), (0x5A2411, 1)] : steam ? [(0x29425F, 0), (0x1D3049, 0.6), (0x1B2A40, 1)] : [(0x2B3140, 0), (0x1C212D, 0.6), (0x1A1E29, 1)])
        g.stroke(Path(ellipseIn: CGRect(x: 162, y: 127, width: 62, height: 62)), with: .color(Color(hex: 0xC8D2E0, 0.34)), lineWidth: 2)
        g.line("M193 158c0-14 9-22 18-22M193 158c14 0 22 9 22 18M193 158c0 14-9 22-18 22M193 158c-14 0-22-9-22-18", 0xC8D2E0, 2, 0.34)
        g.line(Self.coil, 0x5D6675, 6); g.box(58, 337, 270, 7, 3.5, 0x5D6675)
        if tray {
            if !level2.isEmpty { g.art("level2/" + level2) }
            g.fill("M50 219h9v10h268v-10h9v13q0 5-5 5H55q-5 0-5-5z", 0x8E9AAA); g.box(54, 229, 278, 4, 0, 0xB9C3D0)
        }
        g.fill(Path(svg: "M54 268h278l-7 58q-1 8-9 8H70q-8 0-9-8z"), with: .linearGradient(Gradient(colors: [Color(hex: 0x6E7B8C, 0.94), Color(hex: 0x465161, 0.94)]), startPoint: CGPoint(x: 0, y: 268), endPoint: CGPoint(x: 0, y: 334)))
        g.box(46, 262, 294, 9, 4.5, 0x97A3B3)
        if !level1.isEmpty { g.art("level1/" + level1 + (hot || done ? "/done" : "")) }
        g.fill("M60 100L128 100L74 340L60 340z", 0xFFFFFF, 0.07); g.box(96, 70, 194, 9, 4.5, 0x5D6675)
        if labels {
            for (n, y) in [("Level 2", 170.5), ("Level 1", 249.5)] as [(String, CGFloat)] { g.box(268, y - 10, 62, 20, 10, 0, 0.5); word(g, n, 299, y, 12, 0xFFFFFF) }
        }
        g.box(368, 80, 124, 280, 20, 0x12161D); g.box(380, 94, 100, 62, 10, 0x05070B)
        let lit: UInt32 = steam ? 0x9FDCFF : 0xFFF3DF
        word(g, temp, 430, 113, 24, lit, mono: true); word(g, time, 430, 140, time.count < 7 ? 17 : 13, lit, mono: true)
        g.box(380, 166, 47, 17, 8.5, up ? 0x4FB3E8 : 0x2A313C); g.box(433, 166, 47, 17, 8.5, up ? 0x2A313C : 0xF2994A)
        word(g, "Combi", 403.5, 174.5, 9.5, up ? 0x06202F : 0x8D99A8); word(g, "Hob/Fry", 456.5, 174.5, 9.5, up ? 0x8D99A8 : 0x331700)
        let functions = up ? ["Combi Meals", "Combi Crisp", "Combi Bake", "Rice/Pasta", "Steam", "Prove"] : ["Grill", "Air Fry", "Bake", "Reheat", "Slow Cook", "Sear/Sauté", "Pizza", "Toast"]
        let gap = min(17, 102 / CGFloat(functions.count - 1))   // eight rows in the lower half still clear the buttons
        for (i, f) in functions.enumerated() {
            let y = 199.5 + CGFloat(i) * gap, on = f == function
            g.box(384, y - 2.5, 11, 5, 2.5, on ? 0xFFFFFF : 0x3B4452); word(g, f, 402, y, 11, on ? 0xFFFFFF : 0x8D99A8, bold: on, anchor: .leading)
        }
        g.dot(402, 327, 15, 0x262D38); g.line("M402 320v7M397 323a7 7 0 1 0 10 0", 0x8D99A8, 2)
        g.dot(455, 327, 18, phase == .off ? 0xEDF1F6 : 0xFF7A3D)
        phase == .off ? g.fill("M450 319l12 8-12 8z", 0x12161D) : g.fill("M449 321h4v12h-4zM457 321h4v12h-4z", 0xFFFFFF)
    }
    private static let coil = "M58 104h20q8 0 8 7t8 7h12q8 0 8-7t8-7h24q8 0 8 7t8 7h12q8 0 8-7t8-7h24q8 0 8 7t8 7h12q8 0 8-7t8-7h40"
    private func word(_ g: GraphicsContext, _ s: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ c: UInt32, bold: Bool = true, mono: Bool = false, anchor: UnitPoint = .center) {
        g.draw(Text(s).font(.system(size: size, weight: bold ? .bold : .medium, design: mono ? .monospaced : .default)).foregroundStyle(Color(hex: c)), at: CGPoint(x: x, y: y), anchor: anchor)
    }
    /// Glowing elements, warm air coming down, steam going up.
    private func move(_ g: GraphicsContext, _ t: Double) {
        let glow = 0.82 + 0.18 * cos(t * 3.9)
        g.line("M61.500 340.500h263", 0xFF8A3C, 7, glow)
        if phase == .cook {
            g.line(Self.coil, 0xFF8A3C, 6, glow)
            for i in 0..<6 { let f = (t / 1.9 + Double(i) * 0.13).truncatingRemainder(dividingBy: 1); g.at(88 + CGFloat(i) * 42, 120 + 18 * f) { $0.line("M0 0q7 8 0 16t0 16", 0xFFB36B, 3.5, 0.7 * sin(f * .pi)) } }
        } else {
            for i in 0..<6 { let f = (t / 2.6 + Double(i) * 0.14).truncatingRemainder(dividingBy: 1); g.at(84 + CGFloat(i) * 44, 272 - 26 * f) { $0.line("M0 0c-10 -12 10 -20 0 -32s10 -20 0 -32", 0xDDF1FF, 5, 0.75 * sin(f * .pi)) } }
        }
    }
}

struct PanView: View {
    let recipe: Recipe
    let width: CGFloat
    var hot = false, full = true
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        let s = width / 500
        ZStack(alignment: .topLeading) {
            Drawing(name: "pan/" + recipe.id + (full ? "" : "/base"), box: .init(width: 500, height: 340), width: width)
            if hot {
                TimelineView(.animation(minimumInterval: 1 / 24, paused: still)) { t in
                    Canvas { g, _ in
                        g.scaleBy(x: s, y: s); let now = still ? 1 : t.date.timeIntervalSinceReferenceDate
                        for (i, b) in ([(100, 140, 6), (118, 196, 5), (316, 160, 6), (300, 204, 4), (250, 242, 5), (170, 64, 5), (246, 66, 6), (96, 158, 3)] as [(CGFloat, CGFloat, CGFloat)]).enumerated() { g.dot(b.0, b.1, b.2, 0xFFE3A0, 0.5 + 0.4 * sin(now * 4 + Double(i) * 1.3)) }
                        for i in 0..<3 { let f = (now / 2.6 + Double(i) * 0.3).truncatingRemainder(dividingBy: 1); g.at(168 + CGFloat(i) * 42, 60 - 22 * f) { $0.line("M0 0c-10 -12 10 -20 0 -34", 0xFFFFFF, 5, 0.5 * sin(f * .pi)) } }
                    }
                }
            }
        }.frame(width: width, height: width * 0.68).accessibilityElement(children: .ignore).accessibilityLabel("\(recipe.title) in a pan")
    }
}
