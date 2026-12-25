import AVFoundation
import SwiftUI

/// What the assistant is looking at.
struct EyesCard: View {
    let talk: Talk
    let small: Bool
    var body: some View {
        // The picture fills a fixed frame; its own shape must never widen the column.
        Color.black.frame(maxWidth: .infinity).frame(height: small ? 250 : 430)
        .overlay { if talk.sampleSight { Image("sample-camera").resizable().scaledToFill() } else { CameraPicture(eyes: talk.eyes) } }
        .clipped()
        .overlay(alignment: .topLeading) {
            HStack(spacing: 8) { Image(systemName: "eye.fill"); Text("\(talk.name) can see this") }.font(.system(size: 15, weight: .semibold)).padding(.horizontal, 14).frame(height: 38)
                .foregroundStyle(.white).background(.black.opacity(0.5), in: Capsule()).padding(14)
        }
        .overlay(alignment: .bottomTrailing) {
            Button { talk.eyes.flip() } label: { Image(systemName: "arrow.triangle.2.circlepath.camera").font(.system(size: 19, weight: .semibold)).foregroundStyle(.white).frame(width: 50, height: 50).background(.black.opacity(0.5), in: Circle()) }
                .buttonStyle(Press()).padding(14).accessibilityLabel("Use the other camera")
        }
        .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
        .shadow(color: .black.opacity(0.25), radius: 24, y: 10)
    }
}

private struct CameraPicture: UIViewRepresentable {
    let eyes: TalkEyes
    func makeUIView(context: Context) -> Picture { let v = Picture(); v.video.session = eyes.session; v.video.videoGravity = .resizeAspectFill; v.follow(eyes.device); return v }
    func updateUIView(_ v: Picture, context: Context) { _ = eyes.front; v.follow(eyes.device) }

    final class Picture: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var video: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        private var turn: AVCaptureDevice.RotationCoordinator?, watch: NSKeyValueObservation?
        func follow(_ d: AVCaptureDevice?) {
            guard let d, turn?.device !== d else { return }
            let t = AVCaptureDevice.RotationCoordinator(device: d, previewLayer: video)
            turn = t
            watch = t.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) { [weak self] t, _ in
                let a = t.videoRotationAngleForHorizonLevelPreview
                DispatchQueue.main.async { if let c = self?.video.connection, c.isVideoRotationAngleSupported(a) { c.videoRotationAngle = a } }
            }
        }
    }
}
