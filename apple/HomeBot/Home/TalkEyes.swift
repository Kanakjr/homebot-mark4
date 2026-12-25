import AVFoundation
import CoreImage
import UIKit

/// The iPad's camera during a talk. Once a second a small picture goes to the assistant; nothing is saved.
@MainActor @Observable
final class TalkEyes {
    private(set) var on = false
    private(set) var problem: String?
    private(set) var front = false
    @ObservationIgnored let session = AVCaptureSession()
    @ObservationIgnored private let reader = FrameReader()
    @ObservationIgnored private let queue = DispatchQueue(label: "homebot.eyes")
    @ObservationIgnored private var turn: AVCaptureDevice.RotationCoordinator?
    @ObservationIgnored private(set) var device: AVCaptureDevice?

    func open(_ send: @escaping @MainActor (Data) -> Void) async {
        problem = nil
        guard await AVCaptureDevice.requestAccess(for: .video) else { problem = "The camera is off for HomeBot. Turn it on in Settings, Apps, HomeBot."; return }
        reader.send = { d in Task { @MainActor in send(d) } }
        on = connect()
    }

    func flip() { front.toggle(); on = connect() }

    func close() {
        on = false; reader.send = nil; turn = nil; device = nil
        let s = session
        queue.async { if s.isRunning { s.stopRunning() } }
    }

    private func connect() -> Bool {
        guard let cam = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: front ? .front : .back) ?? AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: cam) else {
            problem = "This device has no camera to use."; return false
        }
        session.beginConfiguration()
        session.automaticallyConfiguresApplicationAudioSession = false // the talk owns the sound
        session.sessionPreset = .hd1280x720
        session.inputs.forEach(session.removeInput); session.outputs.forEach(session.removeOutput)
        let out = AVCaptureVideoDataOutput()
        out.alwaysDiscardsLateVideoFrames = true
        out.setSampleBufferDelegate(reader, queue: queue)
        guard session.canAddInput(input), session.canAddOutput(out) else { session.commitConfiguration(); problem = "The camera couldn’t start."; return false }
        session.addInput(input); session.addOutput(out)
        session.commitConfiguration()
        device = cam
        let t = AVCaptureDevice.RotationCoordinator(device: cam, previewLayer: nil)
        turn = t; reader.angle = { t.videoRotationAngleForHorizonLevelCapture }
        let s = session
        queue.async { if !s.isRunning { s.startRunning() } }
        return true
    }
}

private final class FrameReader: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    var send: (@Sendable (Data) -> Void)?
    var angle: (() -> CGFloat)?
    private var last = Date.distantPast
    private let context = CIContext()

    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let send, Date().timeIntervalSince(last) >= 1, let pixels = buffer.imageBuffer else { return }
        if let a = angle?(), connection.isVideoRotationAngleSupported(a), connection.videoRotationAngle != a { connection.videoRotationAngle = a; return } // the next one is upright
        last = Date()
        if let d = Self.jpeg(CIImage(cvPixelBuffer: pixels), context) { send(d) }
    }

    /// Long side 1024: enough to read handwriting, about 100 KB.
    static func jpeg(_ i: CIImage, _ context: CIContext) -> Data? {
        let k = min(1, 1024 / max(i.extent.width, i.extent.height))
        return context.jpegRepresentation(of: i.transformed(by: CGAffineTransform(scaleX: k, y: k)), colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.65])
    }
}
