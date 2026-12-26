import SwiftUI

/// What to cook, how to set the cooker, and what to buy.
struct KitchenPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private var k: KitchenStore { home.kitchen }

    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            if wide { HStack(spacing: 16) { title(p); tabs(p).frame(width: 560) } } else { title(p); tabs(p) }
            if k.book != nil, k.state != nil {
                ScrollView {
                    Group {
                        if let r = k.recipe(k.open) { RecipeView(recipe: r, wide: wide) } else {
                            switch k.tab {
                            case .tonight: TonightView(wide: wide)
                            case .week: WeekView(wide: wide)
                            case .recipes: RecipesView(wide: wide)
                            case .groceries: GroceriesView(wide: wide)
                            case .fish: FishView(wide: wide)
                            case .cooker: CookerView(wide: wide)
                            }
                        }
                    }.padding(.bottom, 20)
                }
                .id("\(k.tab)\(k.open ?? "")").scrollIndicators(.hidden).scrollClipDisabled().frozen(home.frozen)
            } else {
                VStack(spacing: 12) {
                    if let why = k.problem { Image(systemName: "frying.pan").font(.system(size: 34)); Text(why).font(.system(size: 17, weight: .medium)).multilineTextAlignment(.center) } else { ProgressView() }
                }.foregroundStyle(p.muted).frame(maxWidth: .infinity, minHeight: 300)
            }
        }
        .task(id: home.canLoad) { while home.canLoad && !Task.isCancelled { await k.load(home); try? await Task.sleep(for: .seconds(k.state?.cook == nil ? 20 : 4)) } }
    }

    private func title(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(k.recipe(k.open) != nil ? "Recipe" : ["Kitchen", "The week", "Recipes", "Groceries", "Fish", "Cooker"][KitchenStore.Tab.allCases.firstIndex(of: k.tab) ?? 0]).font(.system(size: 32, weight: .bold)).tracking(-0.5).accessibilityAddTraits(.isHeader)
            TimelineView(.everyMinute) { t in Text(sub(t.date)).font(.system(size: 15)).foregroundStyle(p.muted).lineLimit(1).minimumScaleFactor(0.8) }
        }.frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
    }
    private func sub(_ now: Date) -> String {
        if let r = k.recipe(k.open) { return "Start now and you eat at \(clockText(now.addingTimeInterval(Double(r.minutes) * 60)))" }
        switch k.tab {
        case .tonight: return k.tonight.map { "Start now and you eat at \(clockText(now.addingTimeInterval(Double($0.minutes) * 60)))" } ?? " "
        case .week: return k.state?.week.last.map { "Until \($0.day.formatted(.dateTime.weekday(.wide).day().month(.wide))). Drag a plate to move it" } ?? " "
        case .recipes: return "\(k.book?.recipes.count ?? 0) dishes, for the cooker and the pan"
        case .groceries: return "For the next seven days, sorted by shop"
        case .fish: return "What each one gives you, from India’s food tables"
        case .cooker: return "The right setting for anything"
        }
    }
    private func tabs(_ p: Palette) -> some View {
        Segments(options: KitchenStore.Tab.allCases.map { ($0.rawValue, $0.rawValue.capitalized) }, selected: k.tab.rawValue, track: p.track, ink: p.ink) { k.open = nil; k.tab = .init(rawValue: $0) ?? .tonight }
    }
}

// MARK: Pieces

private struct Fact: View {
    let n, unit: String
    let muted: Color
    var size: CGFloat = 26
    var body: some View { HStack(alignment: .firstTextBaseline, spacing: 5) { Text(n).font(.system(size: size, weight: .bold)).tracking(-0.4); Text(unit).font(.system(size: 14, weight: .medium)).foregroundStyle(muted) }.lineLimit(1).fixedSize() }
}
private struct Pill: View {
    let icon, value, label: String
    let muted: Color
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Image(systemName: icon).font(.system(size: 17, weight: .medium)).frame(height: 22)
            Text(value).font(.system(size: 17, weight: .bold)).lineLimit(1).minimumScaleFactor(0.65).padding(.top, 4)
            Text(label).font(.system(size: 13, weight: .medium)).foregroundStyle(muted).lineLimit(1)
        }.padding(.horizontal, 12).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true).modifier(Glass()).accessibilityElement(children: .combine)
    }
}
/// The see-through patches on a warm card.
private struct Glass: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    var radius: CGFloat = 18
    func body(content: Content) -> some View { content.background(scheme == .dark ? Color(hex: 0xA0B9FF, 0.13) : .white.opacity(0.5), in: RoundedRectangle(cornerRadius: radius, style: .continuous)) }
}
struct KitchenButton: View {
    enum Look { case main, quiet, plain, glass }
    let text, icon: String
    var look = Look.main
    var height: CGFloat = 52
    var full = false
    let act: () -> Void
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        Button(action: act) {
            Label(text, systemImage: icon).font(.system(size: height > 60 ? 19 : height > 48 ? 16 : 15, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8)
                .foregroundStyle(look == .main ? (p.dark ? Color(hex: 0x2B1700) : .white) : look == .glass ? p.lightsInk : p.ink)
                .padding(.horizontal, height / 2 - 4).frame(maxWidth: full ? .infinity : nil, minHeight: height)
                .background {
                    switch look {
                    case .main: Capsule().fill(p.dark ? Color(hex: 0xFFC04D) : Color(hex: 0x371700))
                    case .quiet: Capsule().fill(p.track)
                    case .plain: Capsule().fill(p.dark ? AnyShapeStyle(p.track) : AnyShapeStyle(Color.white))
                    case .glass: Capsule().fill(p.dark ? Color(hex: 0xA0B9FF, 0.13) : .white.opacity(0.5))
                    }
                }
        }.buttonStyle(Press())
    }
}
/// What can be said here. Tapping it starts talking.
struct AskByVoice: View {
    let says, hint: String
    @Environment(HomeStore.self) private var home
    @Environment(Talk.self) private var talk
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        Button { talk.begin(home) } label: {
            HStack(spacing: 14) {
                Image(systemName: "waveform").font(.system(size: 19, weight: .bold)).foregroundStyle(.white).frame(width: 46, height: 46).background(LinearGradient(colors: [Color(hex: 0x3F6BFF), Color(hex: 0x9A5CFF)], startPoint: .topLeading, endPoint: .bottomTrailing), in: Circle())
                VStack(alignment: .leading, spacing: 1) { Text(says).font(.system(size: 16, weight: .semibold)); Text(hint).font(.system(size: 14)).foregroundStyle(Palette(scheme).muted) }.multilineTextAlignment(.leading).lineLimit(2).minimumScaleFactor(0.85)
                Spacer(minLength: 0)
            }.card(Palette(scheme).card, padding: 11)
        }.buttonStyle(Press()).accessibilityHint("Starts talking to HomeBot")
    }
}
@MainActor extension Recipe {
    func cookMinutes(_ k: KitchenStore) -> Int? { cooker?.minutes.map { k.state?.mine[id] ?? $0 } }
    var tool: String { cooker == nil ? "Pan" : "Combi" }
    var toolIcon: String { cooker == nil ? "frying.pan" : "oven" }
    var short: String { "\(minutes) min, \(Int(protein)) g protein" }
    func pills(_ k: KitchenStore) -> [(String, String, String)] {
        guard let c = cooker else { return [("frying.pan", "Pan", "On the hob"), ("flame", (heat ?? "Medium").prefix(1).uppercased() + (heat ?? "medium").dropFirst(), "Heat"), ("clock", "\(minutes) min", "In all"), ("person.2", "\(serves)", "Serves")] }
        return [("switch.2", c.up ? "Up" : "Down", "Switch"), ("thermometer.medium", c.temp.map { "\($0) °C" } ?? "Automatic", c.function), ("clock", cookMinutes(k).map { "\($0) min" } ?? "Automatic", "Cook"), ("drop", c.water.map { "\($0) ml" } ?? "None", "Water")]
    }
    var steamLine: String? { cooker.flatMap { c in c.up ? "\(c.function) steams for \(c.steam?.replacingOccurrences(of: "-", with: " to ") ?? "a few") minutes first\(c.minutes == nil ? "" : ", then the countdown starts"). Keep the door shut." : nil } }
}

// MARK: Tonight

private struct TonightView: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private var k: KitchenStore { home.kitchen }
    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            if let r = k.cooking { cooking(r, p) }
            if let r = k.tonight { hero(r, p) }
            let row = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(spacing: 14))
            row { ideas(p); week(p); here(p) }
        }
    }

    private func cooking(_ r: Recipe, _ p: Palette) -> some View {
        Button { k.following = true } label: {
            HStack(spacing: 14) {
                Image(systemName: "flame.fill").font(.system(size: 22)).foregroundStyle(p.warn)
                VStack(alignment: .leading, spacing: 1) { Text(r.title).font(.system(size: 17, weight: .bold)); Text(k.state?.cook.map { "Step \($0.step + 1) of \($0.steps.count): \($0.now.title)" } ?? "").font(.system(size: 14)).foregroundStyle(p.muted) }
                Spacer()
                TimelineView(.periodic(from: .now, by: 1)) { t in if let s = k.left(t.date) { Text(CookView.clock(s)).font(.system(size: 26, weight: .bold)).monospacedDigit() } }
                Image(systemName: "chevron.right").foregroundStyle(p.muted)
            }.card(p.card)
        }.buttonStyle(Press())
    }

    private func hero(_ r: Recipe, _ p: Palette) -> some View {
        let ink = p.lightsInk, muted = p.lightsMuted
        let text = VStack(alignment: .leading, spacing: 0) {
            Text(r.serves == 1 ? "Tonight, one plate" : "Tonight, \(r.serves) plates: dinner and tomorrow’s lunch").font(.system(size: 14, weight: .semibold)).foregroundStyle(muted)
            Text(r.title).font(.system(size: 32, weight: .bold)).tracking(-0.6).lineLimit(3).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true).padding(.top, 6)
            HStack(spacing: 20) { Fact(n: "\(r.minutes)", unit: "min", muted: muted); Fact(n: "\(Int(r.protein))", unit: "g protein", muted: muted); Fact(n: "\(r.kcal)", unit: "kcal", muted: muted) }.padding(.top, 10)
            HStack(spacing: 8) { ForEach(r.pills(k), id: \.2) { Pill(icon: $0.0, value: $0.1, label: $0.2, muted: muted) } }.padding(.top, 13)
            if let line = r.steamLine { Text(line).font(.system(size: 14, weight: .medium)).foregroundStyle(muted).fixedSize(horizontal: false, vertical: true).padding(.top, 10) }
            HStack(spacing: 10) {
                KitchenButton(text: "Start cooking", icon: "play.fill") { k.start(r, home) }
                KitchenButton(text: "Not this", icon: "arrow.triangle.2.circlepath", look: .glass) { if let d = k.today { k.plan(d, nil, home) } }
            }.padding(.top, 14)
        }
        return VStack(spacing: 14) {
            if wide { HStack(spacing: 20) { text.frame(maxWidth: .infinity, alignment: .leading); picture(r, 420) } } else { text.frame(maxWidth: .infinity, alignment: .leading); picture(r, 420) }
            HStack(spacing: 10) {
                if let c = r.cooker {
                    if !c.level2.isEmpty { chip("Level 2, top", c.level2, r, muted) }
                    if !c.level1.isEmpty { chip("Level 1, bottom", c.level1.replacingOccurrences(of: "crisper ", with: ""), r, muted) }
                }
                more("Whole recipe", "Every step", "list.bullet", muted) { k.pan = false; k.open = r.id }
                if r.pan != nil { more("No cooker?", "Pan version", "frying.pan", muted) { k.pan = true; k.open = r.id } }
            }
        }.foregroundStyle(ink).card(p.lights, padding: 22)
    }
    @ViewBuilder private func picture(_ r: Recipe, _ w: CGFloat) -> some View {
        if let c = r.cooker { CombiView(c, minutes: r.cookMinutes(k), width: w) } else { PanView(recipe: r, width: w) }
    }
    /// What sits on a level, with the picture of the ingredient that gives it its name.
    private func chip(_ level: String, _ what: String, _ r: Recipe, _ muted: Color) -> some View {
        let item = what.contains("rice") ? "rice" : r.ingredients.first { i in what.split(separator: " ").contains { i.text.lowercased().contains($0) } }?.item ?? r.ingredients.first?.item ?? "rice"
        return HStack(spacing: 10) {
            if what == "water" { Image(systemName: "drop.fill").font(.system(size: 22)).foregroundStyle(Color(hex: 0x4FB3E8)).frame(width: 38, height: 38) } else { FoodIcon(item: item, size: 38) }
            label(level, what.prefix(1).uppercased() + what.dropFirst(), muted); Spacer(minLength: 0)
        }.padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 62).modifier(Glass()).accessibilityElement(children: .combine)
    }
    private func label(_ a: String, _ b: String, _ muted: Color) -> some View { VStack(alignment: .leading, spacing: 0) { Text(a).font(.system(size: 13, weight: .medium)).foregroundStyle(muted); Text(b).font(.system(size: 15, weight: .bold)) }.lineLimit(1).minimumScaleFactor(0.75) }
    private func more(_ a: String, _ b: String, _ icon: String, _ muted: Color, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { HStack(spacing: 10) { Image(systemName: icon).font(.system(size: 20)).frame(width: 30); label(a, b, muted); Spacer(minLength: 0); Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(muted) }.padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 62).modifier(Glass()) }.buttonStyle(Press())
    }

    /// One of each other kind, and something quick.
    private var others: [Recipe] {
        guard let all = k.book?.recipes, let now = k.tonight else { return [] }
        let planned = Set(k.state?.week.map(\.recipe) ?? []), day = Calendar.current.ordinality(of: .day, in: .era, for: Date()) ?? 0
        func one(_ test: (Recipe) -> Bool) -> Recipe? { let x = all.filter { $0.id != now.id && test($0) }, fresh = x.filter { !planned.contains($0.id) }; let from = fresh.isEmpty ? x : fresh; return from.isEmpty ? nil : from[day % from.count] }
        let kinds = ["fish", "chicken", "veg"].filter { $0 != now.kind }.compactMap { kind in one { $0.kind == kind && $0.meal == "dinner" } }
        return kinds + [one { r in r.minutes <= 20 && !kinds.contains(r) }].compactMap { $0 }
    }
    private func ideas(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Or one of these").font(.system(size: 17, weight: .bold))
            ForEach(others) { r in
                Button { k.pan = false; k.open = r.id } label: {
                    HStack(spacing: 12) { Plate(recipe: r, size: 54); VStack(alignment: .leading, spacing: 2) { Text(r.title).font(.system(size: 15, weight: .bold)).lineLimit(2); Text(r.short).font(.system(size: 14)).foregroundStyle(p.muted) }.multilineTextAlignment(.leading); Spacer(minLength: 0) }.frame(minHeight: 58)
                }.buttonStyle(Press())
            }
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card)
    }
    private func week(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("The next days").font(.system(size: 17, weight: .bold))
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 4), spacing: 9) {
                ForEach(k.state?.week ?? []) { d in
                    if let r = k.recipe(d.recipe) {
                        Button { k.pan = false; k.open = r.id } label: { VStack(spacing: 4) { Plate(recipe: r, size: 54); Text(d.day.formatted(.dateTime.weekday(.abbreviated))).font(.system(size: 13, weight: .semibold)).foregroundStyle(p.muted) } }.buttonStyle(Press()).accessibilityLabel("\(d.day.formatted(.dateTime.weekday(.wide))), \(r.title)")
                    }
                }
                Button { k.tab = .week } label: { VStack(spacing: 4) { Image(systemName: "chevron.right").font(.system(size: 19, weight: .bold)).frame(width: 54, height: 54).background(p.track, in: Circle()); Text("Plan").font(.system(size: 13, weight: .semibold)) }.foregroundStyle(p.accent) }.buttonStyle(Press())
            }
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card)
    }
    private func here(_ p: Palette) -> some View {
        let need = Set(k.tonight?.ingredients.map(\.item) ?? []), all = k.state?.groceries.filter { need.contains($0.item) } ?? [], missing = all.filter { !$0.have }
        return VStack(alignment: .leading, spacing: 8) {
            Text(missing.isEmpty ? "It is all here" : "Is it all here?").font(.system(size: 17, weight: .bold))
            ForEach((missing + all.filter(\.have)).prefix(3)) { g in
                Button { k.have(g, !g.have, home) } label: {
                    HStack(spacing: 11) {
                        FoodIcon(item: g.item, size: 36)
                        VStack(alignment: .leading, spacing: 0) { Text(g.name).font(.system(size: 15, weight: .semibold)); Text(g.have ? g.staple ? "In the cupboard" : "At home" : "Not at home").font(.system(size: 14)).foregroundStyle(g.have ? p.muted : p.warn) }
                        Spacer(minLength: 0)
                        Image(systemName: g.have ? "checkmark" : "cart").font(.system(size: 16, weight: .bold)).foregroundStyle(g.have ? p.ok : p.warn)
                    }.frame(minHeight: 44)
                }.buttonStyle(Press()).accessibilityHint(g.have ? "Puts it back on the list" : "Marks it as at home")
            }
            KitchenButton(text: "The list", icon: "cart", look: .quiet, height: 44, full: true) { k.tab = .groceries }
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card)
    }
}

// MARK: Week

private struct WeekView: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private var k: KitchenStore { home.kitchen }
    private var days: [(day: KitchenState.Day, recipe: Recipe)] { k.state?.week.compactMap { d in k.recipe(d.recipe).map { (d, $0) } } ?? [] }
    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 9, alignment: .top), count: wide ? 7 : 4), spacing: 9) { ForEach(Array(days.enumerated()), id: \.element.day.id) { i, x in card(x.day, x.recipe, i == 0, p) } }
            let row = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(spacing: 14))
            row { protein(p); rules(p); list(p) }
            AskByVoice(says: "“What are we eating this week?”", hint: "You can say: what’s for dinner tonight, how do I make the khichdi, what do I still need to buy")
        }
    }
    private func card(_ d: KitchenState.Day, _ r: Recipe, _ first: Bool, _ p: Palette) -> some View {
        let ink = first ? p.lightsInk : p.ink, muted = first ? p.lightsMuted : p.muted
        return Button { k.pan = false; k.open = r.id
        } label: {
            VStack(spacing: 0) {
                Text(d.day.formatted(.dateTime.weekday(.abbreviated))).font(.system(size: 14, weight: .semibold)).foregroundStyle(muted)
                Text(d.day.formatted(.dateTime.day())).font(.system(size: 24, weight: .bold)).padding(.bottom, 8)
                Plate(recipe: r, size: 104)
                Text(r.title).font(.system(size: 15, weight: .bold)).multilineTextAlignment(.center).lineLimit(4).minimumScaleFactor(0.8).frame(minHeight: 74, alignment: .top).padding(.top, 12)
                Text("\(r.minutes) min").font(.system(size: 14, weight: .medium)).foregroundStyle(muted).padding(.top, 5)
                Spacer(minLength: 8)
                Label(r.tool, systemImage: r.toolIcon).font(.system(size: 13, weight: .semibold)).foregroundStyle(muted)
            }
            .foregroundStyle(ink).frame(maxWidth: .infinity).frame(height: 312).card(first ? AnyShapeStyle(p.lights) : AnyShapeStyle(p.card), padding: 8)
        }
        .buttonStyle(Press()).accessibilityLabel("\(d.day.formatted(.dateTime.weekday(.wide))), \(r.title), \(r.minutes) minutes, \(r.tool)")
        .draggable(d.date) { Plate(recipe: r, size: 100) }
        .dropDestination(for: String.self) { got, _ in
            guard let from = days.first(where: { $0.day.date == got.first }), from.day.date != d.date else { return false }
            withAnimation(.spring(duration: 0.35)) { k.swap(from.day, d, home) }; return true
        }
        // Its own button: a menu on the whole card opens on press and hold, which is how a drag starts.
        .overlay(alignment: .topTrailing) {
            Menu {
                Button { k.plan(d, nil, home) } label: { Label(["fish": "Another fish", "veg": "Another without meat"][r.kind] ?? "Another chicken dish", systemImage: "arrow.triangle.2.circlepath") }
                Menu("Swap with") { ForEach(days.filter { $0.day.date != d.date }, id: \.day.id) { x in Button("\(x.day.day.formatted(.dateTime.weekday(.wide))): \(x.recipe.title)") { withAnimation(.spring(duration: 0.35)) { k.swap(d, x.day, home) } } } }
                Menu("Something else") { ForEach(k.book?.recipes.filter { $0.meal == "dinner" && $0.id != r.id } ?? []) { x in Button(x.title) { k.plan(d, x, home) } } }
            } label: { Image(systemName: "ellipsis").font(.system(size: 15, weight: .bold)).foregroundStyle(muted).frame(width: 38, height: 44).contentShape(Rectangle()) }
            .accessibilityLabel("Change \(d.day.formatted(.dateTime.weekday(.wide)))")
        }
    }
    private func protein(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Text("Protein a plate").font(.system(size: 17, weight: .bold)); Spacer(); Text("grams, estimated").font(.system(size: 14)).foregroundStyle(p.muted) }
            HStack(alignment: .bottom, spacing: 12) {
                ForEach(Array(days.enumerated()), id: \.element.day.id) { i, x in
                    VStack(spacing: 5) {
                        Text("\(Int(x.recipe.protein))").font(.system(size: 14, weight: .semibold))
                        RoundedRectangle(cornerRadius: 9, style: .continuous).fill(i == 0 ? p.barNow : p.bars).frame(height: max(8, x.recipe.protein / 60 * 150))
                        Text(x.day.day.formatted(.dateTime.weekday(.narrow))).font(.system(size: 13, weight: .semibold)).foregroundStyle(p.muted)
                    }.frame(maxWidth: .infinity).accessibilityElement(children: .combine)
                }
            }.frame(height: 200, alignment: .bottom)
        }.frame(maxWidth: .infinity, minHeight: 236, alignment: .top).card(p.card)
    }
    private func rules(_ p: Palette) -> some View {
        let fish = days.filter { $0.recipe.kind == "fish" }, veg = days.filter { $0.recipe.kind == "veg" }, more = days.filter { $0.recipe.serves > 1 }
        let names = { (x: [(day: KitchenState.Day, recipe: Recipe)]) in x.map { $0.day.day.formatted(.dateTime.weekday(.wide)) }.formatted(.list(type: .and)) }
        return VStack(alignment: .leading, spacing: 14) {
            Text("What is in it").font(.system(size: 17, weight: .bold))
            rule("fish", fish.count == 1 ? "One fish day" : "\(fish.count) fish days", fish.isEmpty ? "Two a week is the plan" : names(fish), 0x2C70E0, p)
            rule("leaf", veg.isEmpty ? "No day without meat" : veg.count == 1 ? "One day without meat" : "\(veg.count) days without meat", veg.isEmpty ? "One a week is the plan" : names(veg), 0x3C8B4A, p)
            rule("takeoutbag.and.cup.and.straw", "Leftovers for lunch", more.isEmpty ? "None this week" : "After \(more.count) of 7 dinners", 0xC96A1E, p)
        }.frame(maxWidth: .infinity, minHeight: 236, alignment: .topLeading).card(p.card)
    }
    private func rule(_ icon: String, _ a: String, _ b: String, _ c: UInt32, _ p: Palette) -> some View {
        HStack(spacing: 11) { Image(systemName: icon).font(.system(size: 17)).foregroundStyle(p.dark ? Color(hex: c).softened(0.5, with: 0xFFFFFF) : Color(hex: c)).frame(width: 38, height: 38).background(p.track, in: Circle()); VStack(alignment: .leading, spacing: 0) { Text(a).font(.system(size: 15, weight: .semibold)); Text(b).font(.system(size: 14)).foregroundStyle(p.muted) } }.accessibilityElement(children: .combine)
    }
    private func list(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack { Text("Still to buy").font(.system(size: 17, weight: .bold)); Spacer(); Text("\(k.toBuy.count) items").font(.system(size: 14, weight: .semibold)).foregroundStyle(p.muted) }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 5), spacing: 12) { ForEach(k.toBuy.prefix(10)) { FoodIcon(item: $0.item, size: 48) } }.frame(minHeight: 108, alignment: .top)
            KitchenButton(text: "Check the list", icon: "cart", look: .quiet, height: 46, full: true) { k.tab = .groceries }
        }.frame(maxWidth: .infinity, minHeight: 236, alignment: .top).card(p.card)
    }
}

// MARK: Recipes

private struct RecipesView: View {
    let wide: Bool
    @State private var kind = "all"
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private var k: KitchenStore { home.kitchen }
    var body: some View {
        let p = Palette(scheme)
        VStack(spacing: 14) {
            Segments(options: [("all", "All"), ("chicken", "Chicken"), ("fish", "Fish"), ("veg", "No meat"), ("pan", "Pan"), ("quick", "20 minutes")], selected: kind, track: p.track, ink: p.ink) { kind = $0 }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: wide ? 4 : 3), spacing: 12) {
                ForEach(k.book?.recipes.filter { r in kind == "all" || r.kind == kind || kind == "pan" && (r.cooker == nil || r.pan != nil) || kind == "quick" && r.minutes <= 20 } ?? []) { r in
                    Button { k.pan = kind == "pan" && r.pan != nil; k.open = r.id } label: {
                        VStack(spacing: 8) {
                            Plate(recipe: r, size: 122)
                            Text(r.title).font(.system(size: 16, weight: .bold)).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.85).frame(minHeight: 42, alignment: .top)
                            HStack(spacing: 6) { Image(systemName: r.toolIcon); Text(r.short) }.font(.system(size: 13, weight: .medium)).foregroundStyle(p.muted).lineLimit(1).minimumScaleFactor(0.8)
                        }.frame(maxWidth: .infinity).card(p.card, padding: 14)
                    }.buttonStyle(Press())
                }
            }
        }
    }
}

struct RecipeView: View {
    let recipe: Recipe
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private var k: KitchenStore { home.kitchen }
    private var pan: Bool { k.pan && recipe.pan != nil }
    var body: some View {
        let p = Palette(scheme)
        let row = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(spacing: 14))
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) { KitchenButton(text: "Back", icon: "chevron.left", look: .plain, height: 50) { k.open = nil }; Spacer(minLength: 0); act }
            row { if wide { need(p).frame(width: 300); VStack(spacing: 14) { hero(p); steps(p) } } else { hero(p); need(p); steps(p) } }
        }
    }
    private func need(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack { Text("You need").font(.system(size: 17, weight: .bold)); Spacer(); Text("For \(recipe.serves)").font(.system(size: 15, weight: .bold)).foregroundStyle(p.muted) }.padding(.bottom, 8)
            ForEach(Array(recipe.ingredients.enumerated()), id: \.offset) { i, x in
                if i > 0 { Rectangle().fill(p.track).frame(height: 1) }
                HStack(spacing: 12) { FoodIcon(item: x.item, size: 42); Text(x.text).font(.system(size: 15, weight: .semibold)).fixedSize(horizontal: false, vertical: true); Spacer(minLength: 0) }.frame(minHeight: 60)
            }
            if !recipe.spices.isEmpty { Rectangle().fill(p.track).frame(height: 1); HStack(alignment: .top, spacing: 12) { FoodIcon(item: "spice", size: 42); Text(recipe.spices.joined(separator: ", ")).font(.system(size: 14)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true); Spacer(minLength: 0) }.padding(.top, 12) }
        }.card(p.card)
    }
    private func hero(_ p: Palette) -> some View {
        let muted = p.lightsMuted
        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 20) {
                Plate(recipe: recipe, size: 160)
                VStack(alignment: .leading, spacing: 8) {
                    Text(recipe.title).font(.system(size: 28, weight: .bold)).tracking(-0.5).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 16) { Fact(n: "\(recipe.minutes)", unit: "min", muted: muted, size: 22); Fact(n: "\(Int(recipe.protein))", unit: "g protein", muted: muted, size: 22); Fact(n: "\(recipe.kcal)", unit: "kcal", muted: muted, size: 22) }
                    Text("Estimates for one plate, with \(recipe.satfat.formatted(.number.precision(.fractionLength(0...1)))) g saturated fat.").font(.system(size: 14, weight: .medium)).foregroundStyle(muted)
                    if recipe.pan != nil { Segments(options: [("combi", "Combi"), ("pan", "Pan")], selected: pan ? "pan" : "combi", track: p.dark ? p.track : .white.opacity(0.4), ink: p.lightsInk) { k.pan = $0 == "pan" }.frame(width: 220) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 8) { ForEach(pan ? [("frying.pan", "Non-stick", "Pan"), ("flame", "Medium-high", "Heat"), ("thermometer.medium", "74 °C inside", "Chicken"), ("drop", "Own pot", "Rice")] : recipe.pills(k), id: \.2) { Pill(icon: $0.0, value: $0.1, label: $0.2, muted: muted) } }
            if !pan, let c = recipe.cooker {
                if let line = recipe.steamLine { Text(line).font(.system(size: 14, weight: .medium)).foregroundStyle(muted) }
                if let own = c.minutes { minutes(own, c, muted) }
            }
        }.foregroundStyle(p.lightsInk).card(p.lights, padding: 20)
    }
    /// The time that works in this kitchen.
    private func minutes(_ own: Int, _ c: Recipe.Cooker, _ muted: Color) -> some View {
        let now = recipe.cookMinutes(k) ?? own
        return HStack(spacing: 4) {
            VStack(alignment: .leading, spacing: 1) { Text(now == own ? "The recipe says \(c.range ?? "\(own)") minutes" : "Your time: \(now) minutes").font(.system(size: 15, weight: .bold)); Text(now == own ? "Change it if your cooker needs more or less" : "The recipe says \(c.range ?? "\(own)")").font(.system(size: 13)).foregroundStyle(muted) }
            Spacer()
            Button { k.keep(recipe, minutes: now - 1 == own ? nil : now - 1, home) } label: { Image(systemName: "minus").font(.system(size: 17, weight: .bold)).frame(width: 44, height: 44) }.buttonStyle(Press()).disabled(now <= 3).accessibilityLabel("One minute less")
            Text("\(now)").font(.system(size: 22, weight: .bold)).monospacedDigit().frame(width: 36)
            Button { k.keep(recipe, minutes: now + 1 == own ? nil : now + 1, home) } label: { Image(systemName: "plus").font(.system(size: 17, weight: .bold)).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel("One minute more")
        }.padding(.leading, 14).padding(.vertical, 6).padding(.trailing, 6).modifier(Glass())
    }
    private func steps(_ p: Palette) -> some View {
        let all = pan ? recipe.pan ?? [] : recipe.steps
        return VStack(alignment: .leading, spacing: 14) {
            Text("Steps").font(.system(size: 17, weight: .bold))
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 22, alignment: .top), count: 2), alignment: .leading, spacing: 16) {
                ForEach(Array(all.enumerated()), id: \.offset) { i, s in
                    HStack(alignment: .top, spacing: 12) {
                        Text("\(i + 1)").font(.system(size: 14, weight: .bold)).frame(width: 28, height: 28).background(p.track, in: Circle())
                        VStack(alignment: .leading, spacing: 2) { Text(s.title).font(.system(size: 15, weight: .bold)); Text(s.kind == "set" ? s.points.joined(separator: ". ") + "." : s.kind == "cook" ? ([s.minutes.map { "\(recipe.cookMinutes(k) ?? Int($0)) minutes." }, s.points.map { $0 + "." }.joined(separator: " ")] as [String?]).compactMap { $0 }.joined(separator: " ") : s.text).font(.system(size: 14)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true) }
                    }.accessibilityElement(children: .combine)
                }
            }
            Label(source.0, systemImage: source.1 ? "checkmark.seal" : "book").font(.system(size: 14, weight: .semibold)).foregroundStyle(source.1 ? p.ok : p.warn).fixedSize(horizontal: false, vertical: true)
        }.frame(maxWidth: .infinity, alignment: .leading).card(p.card)
    }
    private var source: (String, Bool) {
        if pan { return ("Pan version not tested yet, so go by 74 °C and not by the clock", false) }
        guard let c = recipe.cooker else { return ("Done when: " + recipe.done.prefix(1).lowercased() + recipe.done.dropFirst(), true) }
        switch c.source { case "Ninja chart": return ("Setting from Ninja’s own chart" + (c.note.map { ". " + $0 } ?? ""), true)
        case "community": return ("Other cooks’ timing, so check early" + (c.note.map { ". " + $0 } ?? ""), false)
        default: return ("Worked out from Ninja’s settings, so check early" + (c.note.map { ". " + $0 } ?? ""), false) }
    }
    private var act: some View {
        HStack(spacing: 12) {
            KitchenButton(text: "Start cooking", icon: "play.fill", height: 50) { k.start(recipe, pan: pan, home) }
            if recipe.meal == "dinner", k.today?.recipe != recipe.id { KitchenButton(text: "Make it tonight’s dinner", icon: "calendar", look: .plain, height: 50) { if let d = k.today { k.plan(d, recipe, home); k.open = nil; k.tab = .tonight } } }
        }
    }
}

// MARK: Groceries

private struct GroceriesView: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @Environment(\.openURL) private var open
    private var k: KitchenStore { home.kitchen }
    var body: some View {
        let p = Palette(scheme), all = k.state?.groceries ?? []
        let row = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(spacing: 14))
        VStack(spacing: 14) {
            row {
                shop("Instamart", "Vegetables and the rest", 0xC2410C, all.filter { $0.shop == "rest" && !$0.staple }, "https://www.swiggy.com/instamart", p)
                VStack(spacing: 14) {
                    shop("Licious", "Chicken", 0xB4232C, all.filter { $0.shop == "meat" }, "https://www.licious.in", p)
                    shop("FreshToHome", "Fish, usually next day", 0x0B7285, all.filter { $0.shop == "fish" }, "https://www.freshtohome.com", p)
                }
                VStack(alignment: .leading, spacing: 0) {
                    Text("In the cupboard").font(.system(size: 18, weight: .bold)); Text("Tap what has run out").font(.system(size: 13, weight: .medium)).foregroundStyle(p.muted).padding(.bottom, 12)
                    ForEach(all.filter(\.staple)) { item($0, p) }
                }.frame(maxWidth: .infinity, alignment: .topLeading).card(p.card)
            }
            AskByVoice(says: "“I already have onions.”", hint: "You can say: what do I still need to buy, I have the fish")
        }
    }
    private func shop(_ name: String, _ sub: String, _ c: UInt32, _ items: [KitchenState.Grocery], _ url: String, _ p: Palette) -> some View {
        let buy = items.filter { !$0.have }
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "bag").font(.system(size: 18, weight: .semibold)).foregroundStyle(.white).frame(width: 38, height: 38).background(Color(hex: c), in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                VStack(alignment: .leading, spacing: 0) { Text(name).font(.system(size: 18, weight: .bold)); Text(sub).font(.system(size: 13, weight: .medium)).foregroundStyle(p.muted) }
            }.padding(.bottom, 12)
            ForEach(buy + items.filter(\.have)) { item($0, p) }
            KitchenButton(text: buy.isEmpty ? "Nothing to buy" : "Copy the list and open", icon: buy.isEmpty ? "checkmark" : "arrow.up.right", look: .quiet, height: 48, full: true) {
                UIPasteboard.general.string = buy.map { "\($0.name) \($0.amount)" }.joined(separator: "\n"); home.say("The list for \(name) is copied"); if let u = URL(string: url) { open(u) }
            }.disabled(buy.isEmpty).padding(.top, 12)
        }.frame(maxWidth: .infinity, alignment: .topLeading).card(p.card)
    }
    private func item(_ g: KitchenState.Grocery, _ p: Palette) -> some View {
        Button { withAnimation(.easeOut(duration: 0.2)) { k.have(g, !g.have, home) } } label: {
            VStack(spacing: 0) {
                Rectangle().fill(p.track).frame(height: 1)
                HStack(spacing: 11) {
                    Image(systemName: g.have ? "checkmark.circle.fill" : "circle").font(.system(size: 23)).foregroundStyle(g.have ? p.ok : p.muted)
                    FoodIcon(item: g.item, size: 38)
                    VStack(alignment: .leading, spacing: 0) { Text(g.name).font(.system(size: 15, weight: .semibold)).strikethrough(g.have && !g.staple); Text(g.staple && !g.have ? "Run out" : days(g)).font(.system(size: 13)).foregroundStyle(g.staple && !g.have ? p.warn : p.muted) }.lineLimit(1).minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                    Text(g.amount).font(.system(size: 14, weight: .semibold)).foregroundStyle(p.muted)
                }.frame(minHeight: 55)
            }
        }.buttonStyle(Press()).accessibilityLabel("\(g.name), \(g.amount)").accessibilityValue(g.have ? "At home" : "To buy")
    }
    private func days(_ g: KitchenState.Grocery) -> String {
        g.days.count > 4 ? "Most days" : (k.state?.week ?? []).filter { g.days.contains($0.date) }.map { $0.day.formatted(.dateTime.weekday(.abbreviated)) }.joined(separator: ", ")
    }
}

// MARK: Fish and cooker

private struct FishView: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme), verdict: CGFloat = wide ? 176 : 130
        VStack(spacing: 14) {
            VStack(spacing: 0) {
                HStack(spacing: 16) { Text("Per 100 g, raw").frame(width: 246, alignment: .leading); Text("Omega-3 (EPA and DHA), mg").frame(maxWidth: .infinity, alignment: .leading); Text("Protein").frame(width: 52, alignment: .trailing); Text("In short").frame(width: verdict, alignment: .leading) }.font(.system(size: 14, weight: .semibold)).foregroundStyle(p.muted).lineLimit(1).minimumScaleFactor(0.7).padding(.bottom, 8)
                ForEach(home.kitchen.book?.fish ?? []) { f in
                    Rectangle().fill(p.track).frame(height: 1)
                    HStack(spacing: 16) {
                        FishDrawing(id: f.id, width: 118)
                        VStack(alignment: .leading, spacing: 0) { Text(f.name).font(.system(size: 17, weight: .bold)); Text(f.english).font(.system(size: 13)).foregroundStyle(p.muted) }.lineLimit(1).minimumScaleFactor(0.8).frame(width: 112, alignment: .leading)
                        GeometryReader { g in ZStack(alignment: .leading) { Capsule().fill(p.track); Capsule().fill(f.omega3 >= 900 ? p.barNow : p.bars).frame(width: max(20, g.size.width * CGFloat(f.omega3) / 1100)) } }.frame(height: 20)
                        Text(f.omega3.formatted()).font(.system(size: 16, weight: .bold)).frame(width: 50, alignment: .trailing)
                        Text("\(f.protein) g").font(.system(size: 16, weight: .semibold)).frame(width: 46, alignment: .trailing)
                        Text(f.verdict).font(.system(size: 14, weight: .medium)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true).frame(width: verdict, alignment: .leading)
                    }.frame(minHeight: 62).accessibilityElement(children: .combine)
                }
            }.card(p.card)
            let row = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(spacing: 14))
            row {
                note("Surmai once covers a week", "The usual target is 250 mg a day. 200 g of surmai gives about that for all seven.", AnyShapeStyle(p.lights), p.lightsInk, p.lightsMuted)
                note("Mercury: keep surmai weekly", "Big hunting fish hold more, so ask for a smaller one. I found no Indian test figures.", AnyShapeStyle(p.card), p.ink, p.muted)
                note("Good to know", "June to mid-August is dear: fishing ban. Rawas, basa and tilapia have no omega-3 figure I trust.", AnyShapeStyle(p.card), p.ink, p.muted)
            }
        }
    }
    private func note(_ a: String, _ b: String, _ fill: AnyShapeStyle, _ ink: Color, _ muted: Color) -> some View {
        VStack(alignment: .leading, spacing: 5) { Text(a).font(.system(size: 17, weight: .bold)).foregroundStyle(ink); Text(b).font(.system(size: 15)).foregroundStyle(muted).fixedSize(horizontal: false, vertical: true) }.frame(maxWidth: .infinity, minHeight: wide ? 96 : nil, alignment: .topLeading).card(fill)
    }
}

private struct CookerView: View {
    let wide: Bool
    @State private var words = ""
    @State private var shown: CookerSetting?
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    private var all: [CookerSetting] { home.kitchen.book?.settings ?? [] }
    private var found: [CookerSetting] { words.isEmpty ? all : all.filter { ($0.name + " " + $0.function).localizedCaseInsensitiveContains(words) } }
    var body: some View {
        let p = Palette(scheme)
        let row = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 14)) : AnyLayout(VStackLayout(spacing: 14))
        row { if !wide { side(p) }; table(p); if wide { side(p).frame(width: 318) } }
    }
    private func table(_ p: Palette) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) { Image(systemName: "magnifyingglass").foregroundStyle(p.muted); TextField("Search settings", text: $words).font(.system(size: 16)).autocorrectionDisabled(); if !words.isEmpty { Button { words = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(p.muted).frame(width: 44, height: 44) }.accessibilityLabel("Clear") } }.padding(.leading, 16).frame(height: 46).background(p.track, in: Capsule())
            HStack(spacing: 12) { Text("What and function").padding(.leading, 54).frame(maxWidth: .infinity, alignment: .leading); Text("Temp").frame(width: 66, alignment: .leading); Text("Minutes").frame(width: 82, alignment: .leading); Text("Water").frame(width: 62, alignment: .leading); Text("From").frame(width: 50, alignment: .leading) }.font(.system(size: 13, weight: .semibold)).foregroundStyle(p.muted).padding(.top, 12).padding(.bottom, 6)
            ForEach(Array(found.enumerated()), id: \.element.name) { _, s in
                Rectangle().fill(p.track).frame(height: 1)
                Button { withAnimation { shown = s } } label: {
                    HStack(spacing: 12) {
                        HStack(spacing: 12) { FoodIcon(item: s.item, size: 42); VStack(alignment: .leading, spacing: 1) { Text(s.name).font(.system(size: 15, weight: .bold)); Text(s.function).font(.system(size: 14, weight: .semibold)).foregroundStyle(up(s) ? p.accent : p.warn) }.multilineTextAlignment(.leading) }.frame(maxWidth: .infinity, alignment: .leading)
                        Text(s.temp.map { "\($0) °C" } ?? "Auto").font(.system(size: 16, weight: .bold)).frame(width: 66, alignment: .leading)
                        Text(s.minutes.replacingOccurrences(of: "-", with: " to ")).font(.system(size: 15, weight: .semibold)).frame(width: 82, alignment: .leading)
                        Text(s.water).font(.system(size: 15)).frame(width: 62, alignment: .leading)
                        Text(s.source == "ninja" ? "Ninja" : "Cooks").font(.system(size: 14, weight: .semibold)).foregroundStyle(s.source == "ninja" ? p.ok : p.warn).frame(width: 50, alignment: .leading)
                    }.lineLimit(1).minimumScaleFactor(0.75).frame(minHeight: 62).background(s == (shown ?? all.first) ? p.track.opacity(0.7) : .clear, in: RoundedRectangle(cornerRadius: 14))
                }.buttonStyle(Press()).accessibilityHint("Shows it on the cooker")
            }
            if found.isEmpty { Text("Nothing by that name. Ask HomeBot for it.").font(.system(size: 15)).foregroundStyle(p.muted).padding(.vertical, 30).frame(maxWidth: .infinity) }
            Text("“Cooks” is other people’s timing. Ninja has no chart for Indian fish, so check early.").font(.system(size: 14)).foregroundStyle(p.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 12)
        }.card(p.card)
    }
    private func up(_ s: CookerSetting) -> Bool { s.function != "Air Fry" }
    private func side(_ p: Palette) -> some View {
        VStack(spacing: 12) {
            if let s = shown ?? all.first { CombiView(setting(s), time: s.minutes == "Automatic" ? "Auto" : (s.minutes.split(separator: "-").first ?? "") + ":00", width: 286).padding(.top, 8).frame(maxWidth: .infinity).card(LinearGradient(colors: [Color(hex: 0x22335F), Color(hex: 0x17244A)], startPoint: .topLeading, endPoint: .bottomTrailing), padding: 14) }
            half("Switch up", "steam and heat", "Combi Meals, Combi Crisp, Combi Bake, Rice/Pasta, Steam, Prove", p.dark ? 0xD3EAF8 : 0x0C3D5C, p.dark ? Color(hex: 0x4FB3E8, 0.2) : Color(hex: 0xD3EAF8))
            half("Switch down", "dry heat", "Grill, Air Fry, Bake, Reheat, Slow Cook, Sear/Sauté, Pizza, Toast", p.dark ? 0xFFE3C2 : 0x6B2E00, p.dark ? Color(hex: 0xF2994A, 0.2) : Color(hex: 0xFFE3C2))
            VStack(alignment: .leading, spacing: 11) {
                Text("Worth remembering").font(.system(size: 16, weight: .bold))
                ForEach([("clock", "The countdown starts after the steam, not at once"), ("xmark", "Never open the door while it steams"), ("frying.pan", "Sear with the door open"), ("thermometer.medium", "Chicken is done at 74 °C, fish at 63 °C")], id: \.0) { i, t in HStack(spacing: 9) { Image(systemName: i).foregroundStyle(p.accent).frame(width: 22); Text(t).font(.system(size: 14, weight: .medium)).fixedSize(horizontal: false, vertical: true) } }
            }.frame(maxWidth: .infinity, alignment: .leading).card(p.card, padding: 16)
        }
    }
    private func half(_ a: String, _ b: String, _ c: String, _ ink: UInt32, _ fill: Color) -> some View {
        VStack(alignment: .leading, spacing: 5) { HStack { Label(a, systemImage: "switch.2").font(.system(size: 16, weight: .bold)); Spacer(); Text(b).font(.system(size: 13, weight: .semibold)) }; Text(c).font(.system(size: 14, weight: .medium)).fixedSize(horizontal: false, vertical: true) }
            .foregroundStyle(Color(hex: ink)).padding(.horizontal, 16).padding(.vertical, 13).background(fill, in: RoundedRectangle(cornerRadius: 22, style: .continuous)).accessibilityElement(children: .combine)
    }
    /// The drawing for a row of the table: crisp things on the tray over water, one-pot meals over rice.
    private func setting(_ s: CookerSetting) -> Recipe.Cooker {
        let food = ["thigh": "chicken", "breast": "lemon chicken", "drumsticks": "chicken", "rice": "chicken", "surmai": "surmai", "salmon": "surmai", "prawns": "prawns", "broccoli": "broccoli"][s.item] ?? ""
        let one = !up(s) || s.item == "whole-chicken"
        let bottom = one ? "crisper " + (["whole-chicken": "roast", "surmai": "surmai", "bangda": "bangda"][s.item] ?? "chicken") : s.function == "Combi Crisp" ? "water" : "rice"
        let tray = one && s.item != "prawns" || s.function == "Rice/Pasta" ? "" : food
        return .init(up: up(s), function: s.function, temp: s.temp, minutes: nil, range: nil, steam: nil, water: nil, level1: s.item == "prawns" ? "" : bottom, level2: tray, source: s.source, note: nil)
    }
}
