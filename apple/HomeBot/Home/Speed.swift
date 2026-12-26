import os

/// How long the waits are, to be read off the iPad itself: Console, subsystem dev.homebot.dashboard, category speed.
/// Times and page names only, nothing about the home.
@MainActor enum Speed {
    enum Wait: CaseIterable { case launch, resume, page }
    private static let log = Logger(subsystem: "dev.homebot.dashboard", category: "speed")
    private static let posts = OSSignposter(subsystem: "dev.homebot.dashboard", category: "speed")
    private static var running: [Wait: (since: ContinuousClock.Instant, mark: OSSignpostIntervalState, what: String)] = [:]

    static func start(_ w: Wait, _ page: String = "") {
        end(w)
        let mark: OSSignpostIntervalState
        switch w {
        case .launch: mark = posts.beginInterval("launch")
        case .resume: mark = posts.beginInterval("resume")
        case .page: mark = posts.beginInterval("page")
        }
        running[w] = (.now, mark, page)
    }
    static func waiting(_ w: Wait) -> Bool { running[w] != nil }
    /// Says how long it took, once.
    static func done(_ w: Wait) {
        guard let r = running[w] else { return }
        let c = r.since.duration(to: .now).components, ms = Int(c.seconds) * 1000 + Int(c.attoseconds / 1_000_000_000_000_000)
        let name = w == .launch ? "launch to content" : w == .resume ? "resume to live" : "page \(r.what) to content"
        log.notice("\(name, privacy: .public): \(ms, privacy: .public) ms")
        end(w)
    }
    private static func end(_ w: Wait) {
        guard let r = running.removeValue(forKey: w) else { return }
        switch w {
        case .launch: posts.endInterval("launch", r.mark)
        case .resume: posts.endInterval("resume", r.mark)
        case .page: posts.endInterval("page", r.mark)
        }
    }
}
