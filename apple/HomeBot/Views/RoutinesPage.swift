import SwiftUI

struct RoutinesPage: View {
    let wide: Bool
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                PageTitle(text: "Routines")
                if let r = home.routines {
                    if wide { HStack(alignment: .top, spacing: 14) { TimersCard(timers: r.timers).frame(width: 330); AutoCard(r: r) } }
                    else { TimersCard(timers: r.timers); AutoCard(r: r) }
                } else {
                    Text(home.routinesMissing ? "HomeBot did not send its routines. Trying again shortly." : "Loading").font(.system(size: 17)).foregroundStyle(Palette(scheme).muted)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(12).card(Palette(scheme).card)
                }
            }.padding(.bottom, 20)
        }
        .scrollIndicators(.hidden).scrollClipDisabled().scrollBounceBehavior(.basedOnSize).frozen(home.frozen)
        .task(id: home.canLoad) { while home.canLoad && !Task.isCancelled { await home.loadRoutines(); try? await Task.sleep(for: .seconds(10)) } }
    }
}

/// What is set, a box for any timer in plain words, and three quick ways to add "lights off".
private struct TimersCard: View {
    let timers: [HomeTimer]
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    @State private var words = ""
    @State private var problem: String?
    @State private var sending = false
    @FocusState private var typing: Bool
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 10) {
            Text("Timers").font(.system(size: 17, weight: .bold)).padding(.bottom, 2)
            box(p)      // at the top, where the keyboard does not cover it
            if let problem { Text(problem).font(.system(size: 15, weight: .medium)).fixedSize(horizontal: false, vertical: true).accessibilityLabel("Not set. \(problem)") }
            if timers.isEmpty, !home.routinesUnconfirmed { Text("None set").font(.system(size: 16)).foregroundStyle(p.lightsMuted) }
            ForEach(timers) { t in
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t.name).font(.system(size: 16, weight: .semibold)).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                        Text(t.time).font(.system(size: 15)).foregroundStyle(p.lightsMuted).monospacedDigit()
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    Button { home.cancelTimer(t) } label: { Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).frame(width: 44, height: 44) }.buttonStyle(Press()).accessibilityLabel("Cancel \(t.name)")
                }
                .padding(.leading, 14).padding(.vertical, 8).background(p.dark ? p.track : .white.opacity(0.42), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            if !home.lamps.isEmpty { Text("Lights off in").font(.system(size: 15)).foregroundStyle(p.lightsMuted).padding(.top, 6)
            HStack(spacing: 8) {
                ForEach([(15, "15 min"), (30, "30 min"), (60, "1 hour")], id: \.0) { m, name in
                    Button { home.lightsOff(in: m) } label: {
                        Text(name).font(.system(size: 15, weight: .semibold)).frame(maxWidth: .infinity, minHeight: 46).background(p.dark ? p.track : .white, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
                    }.buttonStyle(Press()).accessibilityLabel("Lights off in \(name)")
                }
            } }
            if !examples.isEmpty { Text("You can also say").font(.system(size: 15)).foregroundStyle(p.lightsMuted).padding(.top, 6) }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(examples, id: \.self) { e in
                    Button { words = e; problem = nil; typing = true } label: {
                        Text(e).font(.system(size: 16)).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                    }.buttonStyle(Press()).accessibilityHint("Puts it in the box")
                }
            }
        }
        .foregroundStyle(p.lightsInk).frame(maxWidth: .infinity, alignment: .leading).card(p.lights)
        .animation(.spring(duration: 0.3), value: timers).animation(.spring(duration: 0.3), value: problem)
    }

    private var examples: [String] { home.layout.timerExamples }
    private var empty: Bool { words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private func box(_ p: Palette) -> some View {
        HStack(spacing: 8) {
            TextField("", text: $words, prompt: Text("Remind me at 6 to call home").foregroundStyle(p.lightsMuted)).font(.system(size: 16)).focused($typing).submitLabel(.done).onSubmit(set)
                .accessibilityLabel("Set a timer in words")
                .onChange(of: words) { if words.count > 100 { words = String(words.prefix(100)) } }
            Button(action: set) {
                Group { if sending { ProgressView().tint(.white) } else { Image(systemName: "plus").font(.system(size: 17, weight: .bold)) } }
                    .foregroundStyle(.white).frame(width: 44, height: 44).background(p.selection, in: Circle())
            }.buttonStyle(Press()).accessibilityLabel("Set the timer").disabled(empty || sending).opacity(empty ? 0.45 : 1)
        }
        .padding(.leading, 16).padding(.trailing, 4).frame(height: 52).background(p.dark ? p.track : .white, in: Capsule())
    }
    private func set() {
        guard !empty, !sending else { return }
        sending = true; problem = nil
        Task {
            problem = await home.setTimer(words.trimmingCharacters(in: .whitespacesAndNewlines))
            if problem == nil { words = ""; typing = false }
            sending = false
        }
    }
}

private struct AutoCard: View {
    let r: RoutinesReply
    @Environment(HomeStore.self) private var home
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let p = Palette(scheme)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Runs by itself").font(.system(size: 17, weight: .bold))
                    Text(r.paused ? "Paused. Your timers still run." : "Leaves a device alone for 2 hours after you change it").font(.system(size: 14)).foregroundStyle(p.muted)
                }
                Spacer(minLength: 0)
                Button { home.pauseRoutines(!r.paused) } label: {
                    Text(r.paused ? "Resume" : "Pause all").font(.system(size: 15, weight: .semibold)).padding(.horizontal, 18).frame(minHeight: 44).background(p.track, in: Capsule())
                }.buttonStyle(Press())
            }.padding(.bottom, 8)
            ForEach(r.routines) { x in
                HStack(spacing: 14) {
                    Image(systemName: x.symbol).font(.system(size: 19)).foregroundStyle(p.accent).frame(width: 48, height: 48).background(p.track, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    VStack(alignment: .leading, spacing: 3) {
                        Text(x.name).font(.system(size: 17, weight: .semibold))
                        Text(x.detail).font(.system(size: 15))
                        Text(x.when).font(.system(size: 14)).foregroundStyle(p.muted)
                        Text(x.last).font(.system(size: 14)).foregroundStyle(p.muted)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                    BigSwitch(on: x.on, tint: p.accent, off: p.track) { home.switchRoutine(x) }.accessibilityLabel(x.name)
                }.padding(.vertical, 13).overlay(alignment: .top) { p.track.frame(height: 1) }
            }.opacity(r.paused ? 0.55 : 1)
        }.card(p.card)
    }
}
