import SwiftUI

/// Cooking along, on the whole screen. Read from across the kitchen, moved on with a wet knuckle or by voice.
struct CookView: View {
    @Environment(HomeStore.self) private var home
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var stopping = false
    private var k: KitchenStore { home.kitchen }
    static func clock(_ s: Double) -> String { let n = Int(s.rounded(.up)); return "\(n / 60):" + String(format: "%02d", n % 60) }

    var body: some View {
        GeometryReader { g in
            let wide = g.size.width > g.size.height, p = Palette(.dark)
            ZStack {
                Backdrop()
                if let c = k.state?.cook, let r = k.cooking {
                    TimelineView(.periodic(from: .now, by: 1)) { t in
                        let left = k.left(t.date), machine = r.cooker != nil && !c.pan
                        VStack(spacing: 18) {
                            top(r, c, t.date, p)
                            rail(c, wide, p)
                            Group { if machine { cooker(r, c, left, wide, g.size, p) } else { pan(r, c, left, wide, g.size, p) } }
                                .frame(maxWidth: .infinity, maxHeight: .infinity).id(c.step).transition(still ? .opacity : .asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .opacity))
                            if !machine, c.step + 1 < c.steps.count { HStack(alignment: .firstTextBaseline, spacing: 12) { Text("Next").font(.system(size: 16, weight: .semibold)).foregroundStyle(p.muted); Text(c.steps[c.step + 1].text).font(.system(size: 18, weight: .medium)).lineLimit(2) }.frame(maxWidth: .infinity, alignment: .leading) }
                            bottom(r, c, left, wide, p)
                        }
                        .animation(still ? nil : .spring(duration: 0.4), value: c.step)
                        .onChange(of: t.date) { _, now in k.listen(now) }
                    }.padding(.horizontal, 34).padding(.top, 24).padding(.bottom, 26)
                }
                VStack { ToastView().padding(.top, 19); Spacer() }
            }.foregroundStyle(p.ink).tint(p.accent)
        }
        .environment(\.colorScheme, .dark)
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(3)); await k.load(home) } } // a voice may have moved it on
        .confirmationDialog("Stop cooking along?", isPresented: $stopping, titleVisibility: .visible) { Button("Stop and forget the timers", role: .destructive) { k.cook("stop", home) } } message: { Text("The cooker itself keeps running.") }
    }

    private func top(_ r: Recipe, _ c: KitchenState.Cook, _ now: Date, _ p: Palette) -> some View {
        HStack(spacing: 10) {
            KitchenButton(text: "Stop", icon: "xmark", look: .quiet, height: 46) { stopping = true }
            KitchenButton(text: "Hide", icon: "chevron.down", look: .quiet, height: 46) { k.following = false }
            VStack(alignment: .leading, spacing: 1) { Text(r.title).font(.system(size: 18, weight: .bold)); Text(c.pan ? "Pan version" : r.serves == 1 ? "One plate" : "\(r.serves) plates").font(.system(size: 14)).foregroundStyle(p.muted) }.lineLimit(1).padding(.leading, 6)
            Spacer()
            Text(clockText(now)).font(.system(size: 30, weight: .bold)).monospacedDigit()
        }
    }
    private func rail(_ c: KitchenState.Cook, _ wide: Bool, _ p: Palette) -> some View {
        HStack(alignment: .top, spacing: 10) {
            ForEach(Array(c.steps.enumerated()), id: \.offset) { i, s in
                VStack(alignment: .leading, spacing: 8) {
                    Capsule().fill(i < c.step ? p.ok : i == c.step ? Color(hex: 0xFFC04D) : Color(hex: 0xA0B9FF, 0.2)).frame(height: 7)
                    if wide || c.steps.count < 6 { Text(s.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(i == c.step ? p.ink : p.muted).lineLimit(1).minimumScaleFactor(0.7) } // the step says its name below
                }
            }
        }.accessibilityElement(children: .ignore).accessibilityLabel("Step \(c.step + 1) of \(c.steps.count)")
    }

    // MARK: With the cooker

    private func tone(_ s: CookStep) -> Color { s.kind == "steam" ? Color(hex: 0x9FDCFF) : s.kind == "cook" ? Color(hex: 0xFFB36B) : Palette(.dark).accent }
    private func cooker(_ r: Recipe, _ c: KitchenState.Cook, _ left: Double?, _ wide: Bool, _ size: CGSize, _ p: Palette) -> some View {
        let s = c.now, w = min(520, size.width * (wide ? 0.44 : 0.72))
        let row = wide ? AnyLayout(HStackLayout(spacing: 34)) : AnyLayout(VStackLayout(spacing: 24))
        return row {
            if !wide { art(r, c, left, w, p) }
            VStack(alignment: .leading, spacing: 0) {
                Text("Step \(c.step + 1) of \(c.steps.count)").font(.system(size: 16, weight: .semibold)).foregroundStyle(p.muted)
                Text(s.title).font(.system(size: 46, weight: .bold)).tracking(-1).minimumScaleFactor(0.7).padding(.top, 4)
                if let sub = under(s, r, left) { Text(sub).font(.system(size: left == nil ? 22 : 64, weight: .bold)).monospacedDigit().foregroundStyle(left == 0 ? Color(hex: 0xFF8A6B) : tone(s)).contentTransition(.numericText()).padding(.top, 6) }
                Text(left == 0 && s.kind == "cook" ? "Time is up. Check it now." : s.text).font(.system(size: 21, weight: .medium)).lineSpacing(4).fixedSize(horizontal: false, vertical: true).padding(.top, 16)
                VStack(alignment: .leading, spacing: 13) { ForEach(s.points, id: \.self) { x in HStack(alignment: .firstTextBaseline, spacing: 12) { Circle().fill(tone(s)).frame(width: 9, height: 9).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 3 }; Text(x).font(.system(size: 19, weight: .medium)).fixedSize(horizontal: false, vertical: true) } } }.padding(.top, 18)
                extra(s, left, p)
            }.frame(maxWidth: .infinity, alignment: .leading)
            if wide { art(r, c, left, w, p) }
        }
    }
    private func under(_ s: CookStep, _ r: Recipe, _ left: Double?) -> String? {
        if let left { return Self.clock(left) }
        switch s.kind { case "steam": return "The cooker decides, \(r.cooker?.steam?.replacingOccurrences(of: "-", with: " to ") ?? "a few") min"
        case "cook": return "The cooker sets the time"
        case "set": return "\(s.points.count) things"
        default: return nil }
    }
    /// Its own small timer, or more time.
    @ViewBuilder private func extra(_ s: CookStep, _ left: Double?, _ p: Palette) -> some View {
        if s.kind == "do", let m = s.minutes, left == nil { KitchenButton(text: "Start \(Int(m)) minutes", icon: "timer", look: .quiet, height: 56) { k.cook("timer", home) }.padding(.top, 22) }
        else if left != nil || s.title.hasPrefix("Check") { HStack(spacing: 10) { ForEach([1, 3, 5], id: \.self) { m in KitchenButton(text: "\(m) min", icon: "plus", look: .quiet, height: 50) { k.cook("more", minutes: Double(m), home) } } }.padding(.top, 22) }
    }
    @ViewBuilder private func art(_ r: Recipe, _ c: KitchenState.Cook, _ left: Double?, _ w: CGFloat, _ p: Palette) -> some View {
        if let m = r.cooker {
            let s = c.now, set = c.steps.firstIndex { $0.kind == "set" } ?? 0
            let done = c.steps.prefix(c.step + 1).map(\.text).joined(separator: " "), one = done.contains("Level 1") || done.contains("Combi Pan"), two = done.contains("Level 2") || done.contains("Bake Tray")
            if s.kind == "do", c.step > set { Plate(recipe: r, size: w * 0.76).frame(width: w) }
            else if s.kind == "do", !s.text.contains("Level"), !s.text.contains("Combi Pan"), !s.text.contains("Tray") { bench(r, s, w) }
            else {
                CombiView(m, minutes: r.cookMinutes(k), time: s.kind == "steam" ? "Steam" : s.kind == "cook" ? left.map(Self.clock) ?? "Auto" : s.kind == "set" ? nil : "--:--", phase: s.kind == "steam" ? .steam : s.kind == "cook" && left != 0 ? .cook : .off,
                          level1: c.step >= set || one, level2: c.step >= set || two, labels: c.step <= set, done: left == 0, width: w)
            }
        }
    }
    /// What goes into this step, on the worktop.
    private func bench(_ r: Recipe, _ s: CookStep, _ w: CGFloat) -> some View {
        let text = s.text.lowercased(), names = r.ingredients.filter { i in i.item.split(separator: "-").contains { text.contains($0) } || i.text.lowercased().split(whereSeparator: { !$0.isLetter }).contains { $0.count > 3 && !["small", "large", "thick", "clean", "piece", "pieces", "tbsp", "about", "half"].contains($0) && text.contains($0) } }.map(\.item)
        let show = Array((names.isEmpty ? [r.ingredients[0].item] : names).prefix(3)) + ["spice", "coriander"].filter { $0 == "coriander" ? text.contains("coriander") : text.contains("spice") || text.contains("chilli") || text.contains("turmeric") || text.contains("masala") }
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: show.count == 1 ? 1 : 2), spacing: 26) { ForEach(show.prefix(4), id: \.self) { FoodIcon(item: $0, size: show.count == 1 ? w * 0.6 : w * 0.36) } }.frame(width: w)
    }

    // MARK: With a pan: one very large step

    private func pan(_ r: Recipe, _ c: KitchenState.Cook, _ left: Double?, _ wide: Bool, _ size: CGSize, _ p: Palette) -> some View {
        let s = c.now, long = s.text.count
        let row = wide ? AnyLayout(HStackLayout(spacing: 30)) : AnyLayout(VStackLayout(spacing: 24))
        return row {
            VStack(alignment: .leading, spacing: 0) {
                Text("Step \(c.step + 1) of \(c.steps.count): \(s.title)").font(.system(size: 20, weight: .semibold)).foregroundStyle(p.accent)
                Text(s.text).font(.system(size: long < 50 ? 58 : long < 85 ? 48 : 40, weight: .bold)).tracking(-1.2).minimumScaleFactor(0.6).fixedSize(horizontal: false, vertical: true).padding(.top, 12)
                HStack(spacing: 20) {
                    if let left, let all = s.minutes { ring(left, max(all * 60 + c.added * 60, left), p); extra(s, left, p).padding(.top, -22) }
                    else if s.minutes != nil { extra(s, left, p) }
                }.padding(.top, s.minutes == nil ? 0 : 20)
            }.frame(maxWidth: .infinity, alignment: .leading)
            let w = min(430, size.width * (wide ? 0.38 : 0.6))
            if s.pan == "bench" { bench(r, s, w) } else { PanView(recipe: r, width: w, hot: true, full: s.pan != "base") }
        }
    }
    private func ring(_ left: Double, _ all: Double, _ p: Palette) -> some View {
        ZStack {
            Circle().stroke(Color(hex: 0xA0B9FF, 0.18), lineWidth: 12)
            Circle().trim(from: 0, to: all > 0 ? left / all : 0).stroke(Color(hex: 0xFFC04D), style: StrokeStyle(lineWidth: 12, lineCap: .round)).rotationEffect(.degrees(-90)).animation(still ? nil : .linear(duration: 1), value: left)
            Text(left == 0 ? "Now" : Self.clock(left)).font(.system(size: 36, weight: .bold)).monospacedDigit().minimumScaleFactor(0.6).padding(18)
        }.frame(width: 142, height: 142).accessibilityElement(children: .ignore).accessibilityLabel(left == 0 ? "Time is up" : "\(Self.clock(left)) left")
    }

    // MARK: Buttons

    private func bottom(_ r: Recipe, _ c: KitchenState.Cook, _ left: Double?, _ wide: Bool, _ p: Palette) -> some View {
        let last = c.step == c.steps.count - 1
        return VStack(spacing: 14) {
            if last, let own = k.longer(r) { KitchenButton(text: "It needed \(own) minutes: use that next time", icon: "checkmark", look: .quiet, height: 50) { k.keep(r, minutes: own, asCooked: true, home) }.frame(maxWidth: .infinity, alignment: .leading) }
            HStack(spacing: 14) {
                AskByVoice(says: "“\(asks(c.now, left)[0])”", hint: "You can say: " + asks(c.now, left).dropFirst().joined(separator: ", "))
                if c.step > 0 { KitchenButton(text: "Back", icon: "chevron.left", look: .quiet, height: 68) { k.cook("back", home) } }
                KitchenButton(text: last ? "Done" : c.now.kind == "steam" ? "Counting now" : c.now.kind == "set" ? "Started" : "Next", icon: last ? "checkmark" : "chevron.right", height: 68) { k.cook(last ? "finish" : "next", home) }
            }
        }
    }
    private func asks(_ s: CookStep, _ left: Double?) -> [String] {
        if left != nil { return ["How long left?", "add 3 minutes", "next"] }
        switch s.kind { case "steam": return ["It’s counting now", "next", "why is there no timer yet"]
        case "set": return ["I’ve started it", "read me the setting again"]
        default: return s.minutes == nil ? ["Next", "go back", "what do I do now"] : ["Start the timer", "next", "go back"] }
    }
}
