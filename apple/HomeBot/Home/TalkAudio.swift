import AVFoundation

@MainActor protocol TalkSound: AnyObject {
    /// Starts the microphone; the return value says what is wrong, if anything. Speech still plays without it.
    func start(_ mic: @escaping @Sendable (Data) -> Void) async -> String?
    func play(_ pcm: Data)
    func hush()
    func stop()
    /// Seconds of speech still to come.
    var pending: Double { get }
    var voiceLevel: Float { get }
}

/// Microphone in and speech out through Apple's voice processing, which removes the assistant's own voice from the
/// microphone. That is what lets you talk over her.
@MainActor final class TalkAudio: TalkSound {
    private var engine = AVAudioEngine()
    private var player = AVAudioPlayerNode()
    private let format = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1)!
    private var ends = Date.distantPast
    private var levels: [(at: Date, level: Float)] = []
    private var mic: (@Sendable (Data) -> Void)?
    private var watchers: [NSObjectProtocol] = []
    private var running = false, allowed = false

    var pending: Double { max(0, ends.timeIntervalSinceNow) }
    var voiceLevel: Float {
        let now = Date()
        while levels.count > 1, levels[1].at <= now { levels.removeFirst() }
        return pending > 0 && (levels.first?.at ?? .distantFuture) <= now ? levels[0].level : 0
    }

    func start(_ mic: @escaping @Sendable (Data) -> Void) async -> String? {
        self.mic = mic; running = true
        allowed = await AVAudioApplication.requestRecordPermission()
        guard running else { return nil }
        let nc = NotificationCenter.default
        // Headphones coming and going, or another app taking the sound for a moment.
        for n in [Notification.Name.AVAudioEngineConfigurationChange, AVAudioSession.interruptionNotification] {
            watchers.append(nc.addObserver(forName: n, object: nil, queue: .main) { [weak self] note in
                let began = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init) == .began
                MainActor.assumeIsolated { if !began, self?.running == true, self?.engine.isRunning == false { _ = self?.build() } }
            })
        }
        let problem = build()
        return problem ?? (allowed ? nil : "The microphone is off for HomeBot. Turn it on in Settings, Apps, HomeBot. You can type meanwhile.")
    }

    private func build() -> String? {
        engine.stop(); engine = AVAudioEngine(); player = AVAudioPlayerNode(); ends = .distantPast; levels = []
        do {
            let s = AVAudioSession.sharedInstance()
            try s.setCategory(allowed ? .playAndRecord : .playback, mode: allowed ? .voiceChat : .default, options: allowed ? [.defaultToSpeaker, .allowBluetoothHFP] : [])
            try s.setActive(true)
            if allowed { try engine.inputNode.setVoiceProcessingEnabled(true) }
            engine.attach(player); engine.connect(player, to: engine.mainMixerNode, format: format)
            if allowed { try tap() }
            engine.prepare(); try engine.start(); player.play()
            return nil
        } catch { return "The sound couldn’t start. Close this and try again." }
    }

    private func tap() throws {
        let input = engine.inputNode, from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0, let mono = AVAudioFormat(standardFormatWithSampleRate: from.sampleRate, channels: 1),
              let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true), let convert = AVAudioConverter(from: mono, to: to), let mic else { throw HomeError.unreachable }
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(from.sampleRate * 0.04), format: from) { b, _ in
            // Voice processing may offer several channels; the first is the clean one.
            guard let src = b.floatChannelData, let one = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: b.frameLength) else { return }
            one.frameLength = b.frameLength
            one.floatChannelData![0].update(from: src[0], count: Int(b.frameLength))
            guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(b.frameLength) * 16000 / from.sampleRate) + 32) else { return }
            var given = false
            convert.convert(to: out, error: nil) { _, status in
                if given { status.pointee = .noDataNow; return nil }
                given = true; status.pointee = .haveData; return one
            }
            if out.frameLength > 0 { mic(Data(bytes: out.int16ChannelData![0], count: Int(out.frameLength) * 2)) }
        }
    }

    func play(_ pcm: Data) {
        let n = pcm.count / 2
        guard n > 0, engine.isRunning, let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)) else { return }
        b.frameLength = AVAudioFrameCount(n)
        let out = b.floatChannelData![0]
        pcm.withUnsafeBytes { raw in for i in 0..<n { out[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))) / 32768 } }
        // A short cushion at the start of a reply, so a late packet is not heard as a gap.
        let begin = max(ends, Date().addingTimeInterval(0.08))
        if ends < Date() { player.stop(); player.scheduleBuffer(silence(0.08)); player.play() }
        for part in stride(from: 0, to: n, by: 1200) {
            let slice = pcm.subdata(in: pcm.startIndex + part * 2 ..< pcm.startIndex + min(n, part + 1200) * 2)
            levels.append((begin.addingTimeInterval(Double(part) / 24000), TalkLevel.loudness(slice)))
        }
        player.scheduleBuffer(b)
        ends = begin.addingTimeInterval(Double(n) / 24000)
    }

    private func silence(_ seconds: Double) -> AVAudioPCMBuffer {
        let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(seconds * 24000))!
        b.frameLength = b.frameCapacity   // new buffers are zeroed
        return b
    }

    func hush() { ends = .distantPast; levels = []; player.stop(); if engine.isRunning { player.play() } }

    func stop() {
        running = false; mic = nil
        watchers.forEach(NotificationCenter.default.removeObserver); watchers = []
        engine.inputNode.removeTap(onBus: 0); player.stop(); engine.stop(); ends = .distantPast; levels = []
        // After the engine has let go; other apps' music comes back.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
