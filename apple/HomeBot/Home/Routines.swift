import SwiftUI

/// Something HomeBot starts by itself. The rules live in HomeBot.
struct AutoRoutine: Decodable, Identifiable, Equatable {
    let id, name, symbol, when, detail: String
    var on: Bool
    let last_run, last_result: String?

    /// "Today 05:30: Turned off: Bedside"
    var last: String {
        guard let last_result, let last_run, let d = try? Date(last_run, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: last_run.contains("."))) else { return "Has not run yet" }
        let day = Calendar.current.isDateInToday(d) ? "Today" : Calendar.current.isDateInYesterday(d) ? "Yesterday" : d.formatted(.dateTime.day().month())
        return "\(day) \(clockText(d)): \(last_result)"
    }
}

struct HomeTimer: Decodable, Identifiable, Equatable {
    let id, name, time: String
    var due: String? // the moment itself, where HomeBot says it
    var ended: Bool {
        guard let due, let d = try? Date(due, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: due.contains("."))) else { return false }
        return d <= Date()
    }
}

struct RoutinesReply: Decodable, Equatable {
    var paused: Bool
    var routines: [AutoRoutine]
    var timers: [HomeTimer]
}

extension HomeStore {
    func loadRoutines() async {
        guard !demo, !frozen, client != nil else { return }
        let mine = routinesTurn
        let got = try? await get(Asks.routines)
        guard mine == routinesTurn, !Task.isCancelled else { return } // a tap since then knows better
        if let got { if routines != got { routines = got }; if routinesUnconfirmed { routinesUnconfirmed = false } }
        routinesMissing = got == nil && routines == nil
    }

    func switchRoutine(_ r: AutoRoutine) {
        change("\(r.name) was not changed", show: { $0.routines = $0.routines.map { var x = $0; if x.id == r.id { x.on = !r.on }; return x } }) { try await $0.post("/api/routines/\(r.id)", ["on": .bool(!r.on)]) }
    }
    func pauseRoutines(_ paused: Bool) { change("Nothing was changed", show: { $0.paused = paused }) { try await $0.post("/api/routines/pause", ["paused": .bool(paused)]) } }
    func lightsOff(in minutes: Int) {
        change("The timer was not set", show: { if self.demo { $0.timers.append(HomeTimer(id: UUID().uuidString, name: "Lights off", time: clockText(Date().addingTimeInterval(Double(minutes) * 60)))) } }) {
            try await $0.post("/api/timers", ["kind": .string("do"), "text": .string("lights off"), "minutes": .number(Double(minutes))])
        }
    }
    /// A timer in plain words, like "lights off every night at 11". Returns why it was not set, or nil when it was.
    func setTimer(_ words: String) async -> String? {
        guard !demo, let client else {
            routines?.timers.append(HomeTimer(id: UUID().uuidString, name: words, time: "Demo")); return nil
        }
        routinesTurn += 1
        let mine = routinesTurn
        do {
            let data = try await client.post("/api/timers", ["kind": .string("say"), "text": .string(words)])
            let got = try JSONDecoder().decode(RoutinesReply.self, from: data)
            if mine == routinesTurn, self.client?.server == client.server { routines = got; routinesUnconfirmed = false; keep(data, as: Asks.routines) }
            return nil
        } catch HomeError.said(let why) {
            return why.prefix(1).uppercased() + why.dropFirst()
        } catch HomeError.unreachable {
            await loadRoutines()        // it may have arrived all the same
            return "HomeBot did not answer. Check the list before you try again."
        } catch { return "The timer was not set." }
    }
    func cancelTimer(_ t: HomeTimer) { change("The timer was not cancelled", show: { $0.timers.removeAll { $0.id == t.id } }) { try await $0.delete("/api/timers/\(t.id)") } }

    /// Shows the change at once, then what HomeBot answers. One that fails goes back.
    private func change(_ failed: String, show: (inout RoutinesReply) -> Void, send: @escaping (HomeClient) async throws -> Data) {
        guard var next = routines else { return }
        let before = routines
        show(&next); routines = next; routinesTurn += 1
        guard !demo, let client else { return }
        let mine = routinesTurn
        Task {
            do {
                let data = try await send(client)
                let got = try JSONDecoder().decode(RoutinesReply.self, from: data)
                if mine == routinesTurn, self.client?.server == client.server { routines = got; routinesUnconfirmed = false; keep(data, as: Asks.routines) }
            } catch {
                say(failed)
                if mine == routinesTurn { routines = before }
                await loadRoutines()
            }
        }
    }
}

extension Demo {
    static var routines: RoutinesReply {
        let stamp = ISO8601DateFormatter()
        func today(_ h: Int, _ m: Int) -> String { stamp.string(from: Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: Date())!) }
        return RoutinesReply(paused: false, routines: [
            AutoRoutine(id: "forgotten_lamps", name: "Forgotten lamps", symbol: "lightbulb.slash", when: "5:30 every morning", detail: "Turns off lamps that are still on", on: true, last_run: today(5, 30), last_result: "Turned off: Bedside"),
            AutoRoutine(id: "clean_air", name: "Clean air", symbol: "wind", when: "Fine dust at 50 or more for 5 minutes", detail: "Purifier to Favorite, then back to Auto when the air is clean", on: true, last_run: nil, last_result: nil),
            AutoRoutine(id: "purifier_reset", name: "Purifier reset", symbol: "arrow.counterclockwise", when: "10:00 every morning", detail: "Puts a purifier left on Silent back to Auto", on: false, last_run: today(10, 0), last_result: "Purifier back to Auto"),
        ], timers: [HomeTimer(id: "a", name: "Lights off", time: "23:10"), HomeTimer(id: "b", name: "Reminder: take the laundry out", time: "18:00 tomorrow")])
    }
}
