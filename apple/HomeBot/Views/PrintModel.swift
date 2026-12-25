import SceneKit
import SwiftUI

/// The print as a solid thing: drag to turn it, pinch to come closer, two fingers to move it, double tap to start over.
struct PrintModel: UIViewRepresentable {
    let shape: PrintShape
    let built: Float // mm; everything above is still to come
    let working: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var still

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> SCNView {
        let v = SCNView(frame: .zero)
        v.backgroundColor = .clear; v.isOpaque = false; v.antialiasingMode = .multisampling4X; v.preferredFramesPerSecond = 60
        v.isAccessibilityElement = true; v.accessibilityLabel = "3D model of the print"; v.accessibilityTraits = .image
        context.coordinator.build(shape, in: v)
        return v
    }
    func updateUIView(_ v: SCNView, context: Context) {
        let c = context.coordinator
        if c.shown !== shape.geometry { c.build(shape, in: v) }
        c.show(shape, built: built, whole: built >= shape.size.z - 0.01, working: working && !still, dark: scheme == .dark, still: still)
    }
    static func dismantleUIView(_ v: SCNView, coordinator: Coordinator) { coordinator.rest?.cancel(); v.scene = nil; v.isPlaying = false }

    @MainActor final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        private(set) var shown: SCNGeometry?
        var rest: Task<Void, Never>?
        private weak var view: SCNView?
        private var traced: (height: Float, moving: Bool)?
        private let tilt = SCNNode(), turn = SCNNode(), spin = SCNNode(), camera = SCNNode(), head = SCNNode()
        private var material = SCNMaterial(), width: Float = 1, still = false
        private var angle: Float = -0.6, lean: Float = 0.42, near: Float = 1, move = SIMD2<Float>.zero, from: (Float, Float, Float, SIMD2<Float>) = (0, 0, 1, .zero)

        private static let paint = """
        #pragma arguments
        float built;
        float3 ghost;
        float glow;
        #pragma body
        float h = (scn_node.inverseModelTransform * scn_frame.inverseViewTransform * float4(_surface.position, 1.0)).z;
        if (h > built) {
            _surface.diffuse = float4(ghost, 1.0);
        } else if (glow > 0.5 && h > built - 0.5) {
            _surface.emission = float4(1.0, 0.86, 0.5, 1.0);
        }
        """

        func build(_ shape: PrintShape, in v: SCNView) {
            view = v; shown = shape.geometry; traced = nil
            let scene = SCNScene(); scene.background.contents = UIColor.clear
            for n in [tilt, turn, spin, camera, head] { n.removeFromParentNode(); n.childNodes.forEach { $0.removeFromParentNode() } }
            material = SCNMaterial(); material.lightingModel = .lambert; material.isDoubleSided = true; material.diffuse.contents = UIColor.white
            material.shaderModifiers = [.surface: Self.paint]
            shape.geometry.materials = [material]
            let model = SCNNode(geometry: shape.geometry)
            model.eulerAngles.x = -.pi / 2; model.position.y = -shape.size.z / 2
            spin.addChildNode(model); turn.addChildNode(spin); tilt.addChildNode(turn); scene.rootNode.addChildNode(tilt)

            // A soft shadow on the plate, which turns with the model.
            width = max(shape.size.x, shape.size.y)
            let floor = SCNPlane(width: CGFloat(shape.size.x) * 1.7 + 12, height: CGFloat(shape.size.y) * 1.7 + 12)
            floor.firstMaterial?.diffuse.contents = Self.shadow; floor.firstMaterial?.lightingModel = .constant; floor.firstMaterial?.writesToDepthBuffer = false
            let ground = SCNNode(geometry: floor); ground.eulerAngles.x = -.pi / 2; ground.position.y = -shape.size.z / 2 - 0.1; ground.renderingOrder = -1
            spin.addChildNode(ground)

            // The nozzle, a bright bead over the layer it is on.
            let bead = SCNSphere(radius: CGFloat(max(0.6, simd_length(shape.size) / 85))); bead.firstMaterial?.lightingModel = .constant; bead.firstMaterial?.diffuse.contents = UIColor.white
            let dot = SCNNode(geometry: bead); head.addChildNode(dot); spin.addChildNode(head)

            let lens = SCNCamera(); lens.fieldOfView = 26; lens.zNear = 1; lens.zFar = 5000
            camera.camera = lens
            let reach = simd_length(shape.size) / 2
            camera.position = SCNVector3(0, 0, reach / sin(13 * .pi / 180) * 1.24)
            scene.rootNode.addChildNode(camera)
            func light(_ type: SCNLight.LightType, _ strength: CGFloat, _ x: Float = 0, _ y: Float = 0) {
                let n = SCNNode(); n.light = SCNLight(); n.light?.type = type; n.light?.intensity = strength; n.eulerAngles = SCNVector3(x, y, 0); camera.addChildNode(n)
            }
            light(.ambient, 210); light(.directional, 720, -0.7, -0.75); light(.directional, 130, 0.15, 0.95)
            v.scene = scene; v.pointOfView = camera

            v.gestureRecognizers?.forEach(v.removeGestureRecognizer)
            let drag = UIPanGestureRecognizer(target: self, action: #selector(drag(_:))); drag.maximumNumberOfTouches = 1
            let shift = UIPanGestureRecognizer(target: self, action: #selector(shift(_:))); shift.minimumNumberOfTouches = 2
            let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinch(_:)))
            let again = UITapGestureRecognizer(target: self, action: #selector(again(_:))); again.numberOfTapsRequired = 2
            for g in [drag, shift, pinch, again] { g.delegate = self; v.addGestureRecognizer(g) }
            angle = -0.6; lean = 0.42; near = 1; move = .zero; place()
        }

        func show(_ shape: PrintShape, built: Float, whole: Bool, working: Bool, dark: Bool, still: Bool) {
            self.still = still
            SCNTransaction.begin(); SCNTransaction.animationDuration = 0.8
            material.setValue(whole ? Float(1e6) : built, forKey: "built")
            SCNTransaction.commit()
            let g = dark ? SIMD3<Float>(0.13, 0.24, 0.36) : SIMD3<Float>(0.30, 0.62, 0.68)
            material.setValue(SCNVector3(g.x, g.y, g.z), forKey: "ghost"); material.setValue(Float(whole ? 0 : 1), forKey: "glow")
            head.isHidden = whole
            if !whole, traced?.height != built || traced?.moving != working { trace(shape, built, working) }
            if rest == nil { idle(after: 0) }
        }

        /// The nozzle goes around the outline of its layer.
        private func trace(_ shape: PrintShape, _ built: Float, _ moving: Bool) {
            traced = (built, moving); head.removeAllActions()
            let y = built - shape.size.z / 2 + 0.3, line = shape.outline(at: built).map { SCNVector3($0.x, y, -$0.y) }
            guard let first = line.first else { head.isHidden = true; return }
            head.position = first
            guard moving, line.count > 1 else { return }
            let far = { (a: SCNVector3, b: SCNVector3) in Double(hypot(a.x - b.x, a.z - b.z)) }
            let pairs = Array(zip(line, line.dropFirst() + [first])), whole = max(1, pairs.map { far($0, $1) }.reduce(0, +))
            head.runAction(.repeatForever(.sequence(pairs.map { a, b in .move(to: b, duration: max(0.01, 5 * far(a, b) / whole)) })))
        }

        /// Turns slowly by itself until someone takes hold of it.
        private func idle(after seconds: Double) {
            rest?.cancel(); spin.removeAction(forKey: "idle")
            guard !still else { return }
            rest = Task { [weak self] in
                try? await Task.sleep(for: .seconds(seconds))
                guard !Task.isCancelled, let self else { return }
                self.wander()
            }
        }
        private func wander() { spin.runAction(.repeatForever(.rotateBy(x: 0, y: 2 * .pi, z: 0, duration: 36)), forKey: "idle") }
        private func hold() { rest?.cancel(); spin.removeAction(forKey: "idle"); turn.removeAllActions(); from = (angle, lean, near, move) }
        private func place() {
            turn.eulerAngles.y = angle; tilt.eulerAngles.x = lean; tilt.scale = SCNVector3(near, near, near); tilt.position = SCNVector3(move.x, move.y, 0)
        }

        @objc private func drag(_ g: UIPanGestureRecognizer) {
            guard let v = view else { return }
            if g.state == .began { hold() }
            let t = g.translation(in: v)
            angle = from.0 + Float(t.x) * 0.0095; lean = min(1.45, max(-0.12, from.1 + Float(t.y) * 0.007)); place()
            guard g.state == .ended || g.state == .cancelled else { return }
            // It keeps a little of the push, like a thing on a turntable.
            let push = max(-3, min(3, Float(g.velocity(in: v).x) * 0.0095 * 0.35))
            if !still, abs(push) > 0.05 {
                angle += push
                let a = SCNAction.rotateTo(x: 0, y: CGFloat(angle), z: 0, duration: 0.9); a.timingMode = .easeOut
                turn.runAction(a)
            }
            idle(after: 12)
        }
        @objc private func shift(_ g: UIPanGestureRecognizer) {
            guard let v = view, v.bounds.height > 0 else { return }
            if g.state == .began { hold() }
            let t = g.translation(in: v), mm = 2 * camera.position.z * tan(13 * .pi / 180) / Float(v.bounds.height), limit = width * near
            move = simd_clamp(from.3 + SIMD2(Float(t.x), -Float(t.y)) * mm, SIMD2(repeating: -limit), SIMD2(repeating: limit)); place()
            if g.state == .ended || g.state == .cancelled { idle(after: 12) }
        }
        @objc private func pinch(_ g: UIPinchGestureRecognizer) {
            if g.state == .began { hold() }
            near = min(4, max(0.6, from.2 * Float(g.scale))); place()
            if g.state == .ended || g.state == .cancelled { idle(after: 12) }
        }
        @objc private func again(_ g: UITapGestureRecognizer) {
            hold(); angle = -0.6; lean = 0.42; near = 1; move = .zero
            SCNTransaction.begin(); SCNTransaction.animationDuration = still ? 0 : 0.5; place(); SCNTransaction.commit()
            idle(after: 3)
        }
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            other.view === g.view && (g is UIPinchGestureRecognizer || other is UIPinchGestureRecognizer)
        }

        private static let shadow: UIImage = UIGraphicsImageRenderer(size: CGSize(width: 256, height: 256)).image { c in
            let g = CGGradient(colorsSpace: nil, colors: [UIColor.black.withAlphaComponent(0.42).cgColor, UIColor.black.withAlphaComponent(0.2).cgColor, UIColor.clear.cgColor] as CFArray, locations: [0, 0.45, 1])!
            c.cgContext.drawRadialGradient(g, startCenter: CGPoint(x: 128, y: 128), startRadius: 0, endCenter: CGPoint(x: 128, y: 128), endRadius: 128, options: [])
        }
    }
}
