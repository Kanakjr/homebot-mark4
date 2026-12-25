import MetalKit
import SwiftUI

/// The two drafts of the talk screen.
enum TalkLook: String, CaseIterable, Identifiable {
    case aurora, night
    var id: String { rawValue }
    var name: String { self == .aurora ? "Aurora" : "Night" }
}

/// The moving gradient and the assistant herself, drawn together so she always sits in her own light.
struct TalkBackdrop: UIViewRepresentable {
    let look: TalkLook
    let phase: Talk.Phase
    let tint: UInt32
    let centre: CGPoint     // where she is, in points
    let radius: CGFloat
    let level: TalkLevel
    @Environment(\.accessibilityReduceMotion) private var calm

    func makeCoordinator() -> TalkRenderer { TalkRenderer(level: level) }
    func makeUIView(context: Context) -> MTKView {
        let v = MTKView(frame: .zero, device: context.coordinator.device)
        v.preferredFramesPerSecond = 60
        v.colorPixelFormat = .bgra8Unorm
        v.delegate = context.coordinator
        v.isUserInteractionEnabled = false
        v.backgroundColor = UIColor(look == .aurora ? Color(hex: 0x3B49D8) : Color(hex: 0x0B1230))
        return v
    }
    func updateUIView(_ v: MTKView, context: Context) {
        let r = context.coordinator
        r.look = look == .aurora ? 0 : 1; r.phase = phase; r.calm = calm
        r.tint = SIMD3(Float(tint >> 16 & 255), Float(tint >> 8 & 255), Float(tint & 255)) / 255
        r.aim(centre, radius)
    }
}

final class TalkRenderer: NSObject, MTKViewDelegate {
    private struct Uniforms {
        var size = SIMD2<Float>(), centre = SIMD2<Float>()
        var gaze = SIMD2<Float>(), radius: Float = 1, time: Float = 0
        var tint = SIMD4<Float>(0.4, 0.35, 1, 1)
        var look: Float = 0, voice: Float = 0, mic: Float = 0, think: Float = 0
        var blink: Float = 0, happy: Float = 0, awake: Float = 1, spare: Float = 0
    }
    let device = MTLCreateSystemDefaultDevice()
    let level: TalkLevel
    var look: Float = 0, phase = Talk.Phase.connecting, tint = SIMD3<Float>(0.4, 0.35, 1), calm = false
    private var u = Uniforms(), centre: SIMD2<Float>?, target = SIMD2<Float>(), radius: Float = 100
    private var last = CACurrentMediaTime(), nextBlink = 2.0, blinkAt = -1.0, clock = 0.0
    private let queue: MTLCommandQueue?
    private static var made: MTLRenderPipelineState?   // compiled once; the source ships with the app
    private var pipe: MTLRenderPipelineState?

    init(level: TalkLevel) {
        self.level = level
        queue = device?.makeCommandQueue()
        super.init()
        if Self.made == nil, let device, let lib = try? device.makeLibrary(source: Self.source, options: nil) {
            let d = MTLRenderPipelineDescriptor()
            d.vertexFunction = lib.makeFunction(name: "v"); d.fragmentFunction = lib.makeFunction(name: "f"); d.colorAttachments[0].pixelFormat = .bgra8Unorm
            Self.made = try? device.makeRenderPipelineState(descriptor: d)
        }
        pipe = Self.made
    }

    func aim(_ c: CGPoint, _ r: CGFloat) {
        target = SIMD2(Float(c.x), Float(c.y)); radius = Float(r)
        if centre == nil, c.x > 0 { centre = target; u.radius = radius * 0.2 } // she grows out of a point of light
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        guard let pipe, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable, let b = queue?.makeCommandBuffer(), let e = b.makeRenderCommandEncoder(descriptor: pass) else { return }
        let now = CACurrentMediaTime(), dt = min(0.05, now - last); last = now
        step(Float(dt), Float(view.drawableSize.width / max(1, view.bounds.width)), view.drawableSize)
        e.setRenderPipelineState(pipe)
        e.setFragmentBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 0)
        e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        e.endEncoding(); b.present(drawable); b.commit()
    }

    private func step(_ dt: Float, _ scale: Float, _ size: CGSize) {
        func ease(_ v: inout Float, _ to: Float, _ rate: Float) { v += (to - v) * (1 - exp(-rate * dt)) }
        let speaking = phase == .speaking, thinking = phase == .thinking || phase == .connecting
        var over = false; if case .over = phase { over = true }
        clock += Double(dt) * (calm ? 0.25 : 1)
        u.time += dt * (calm ? 0.2 : 1) * (0.55 + u.voice * 0.9 + u.think * 0.9)
        u.size = SIMD2(Float(size.width), Float(size.height))
        var c = centre ?? target; c += (target - c) * (1 - exp(-6 * dt)); centre = c
        u.centre = c * scale
        ease(&u.radius, radius * scale, 5)
        ease(&u.voice, speaking ? max(0.12, level.voice) : 0, speaking ? 16 : 5)
        ease(&u.mic, phase == .listening ? level.mic : 0, 12)
        ease(&u.think, thinking ? 1 : 0, 4)
        ease(&u.look, look, 5)
        ease(&u.awake, over ? 0 : 1, 3)
        ease(&u.happy, Date() < level.happyUntil ? 1 : 0, 9)
        var t = SIMD3(u.tint.x, u.tint.y, u.tint.z); t += (tint - t) * (1 - exp(-2.2 * dt)); u.tint = SIMD4(t, 1)
        // Eyes: up and away while thinking, at you while listening, wandering a little while talking.
        let k = Float(clock)
        let g = thinking ? SIMD2<Float>(0.34 + 0.08 * sin(k * 1.3), -0.30) : SIMD2(0.10 * sin(k * 0.7) + 0.05 * sin(k * 1.9), 0.05 * sin(k * 0.9))
        u.gaze += (g - u.gaze) * (1 - exp(-7 * dt))
        if clock > nextBlink { blinkAt = clock; nextBlink = clock + Double.random(in: 2.2...5.5) }
        let s = Float((clock - blinkAt) / 0.2)
        u.blink = max(over ? 1 : 0, s >= 0 && s <= 1 ? sin(s * .pi) : 0)
    }

    // Compiled when first opened: this Xcode has no Metal toolchain installed, and the iPad does it in a moment.
    private static let source = """
    #include <metal_stdlib>
    using namespace metal;
    struct U { float2 size, centre, gaze; float radius, time; float4 tint; float look, voice, mic, think, blink, happy, awake, spare; };
    struct V { float4 p [[position]]; };
    vertex V v(uint i [[vertex_id]]) { float2 a = float2((i << 1) & 2, i & 2); V o; o.p = float4(a * 2 - 1, 0, 1); return o; }

    static float hash(float2 p) { p = fract(p * float2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
    static float noise(float2 p) {
        float2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6 - 15) + 10);
        return mix(mix(hash(i), hash(i + float2(1, 0)), f.x), mix(hash(i + float2(0, 1)), hash(i + 1), f.x), f.y);
    }
    static float flow(float2 p) { return noise(p) * 0.6 + noise(p * 2.03 + 7.1) * 0.28 + noise(p * 4.1 + 3.7) * 0.12; }
    static float3 rgb(uint h) { return float3((h >> 16) & 255, (h >> 8) & 255, h & 255) / 255.0; }

    // Light that wanders: two warped fields choose between four colours.
    static float3 wash(float2 p, float t, float3 a, float3 b, float3 c, float3 d) {
        float2 q = float2(flow(p + float2(0, t * 0.16)), flow(p + float2(5.2, 1.3 - t * 0.13)));
        float2 r = p + 1.7 * q;
        float m = flow(r + float2(t * 0.09, -t * 0.07)), n = flow(r * 0.8 + 11.0 + q.yx);
        float3 k = mix(a, b, smoothstep(0.28, 0.72, m));
        k = mix(k, c, smoothstep(0.48, 0.82, n));
        return mix(k, d, smoothstep(0.60, 0.92, q.x * 0.55 + n * 0.55));
    }
    // Opposite colours meet in grey; this takes the grey back out.
    static float3 vivid(float3 c) { float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)) * 0.38; return (c - lo) / max(hi - lo, 0.001) * mix(hi, 0.80, 0.5); }
    static float capsule(float2 p, float2 h) { float r = min(h.x, h.y); float2 q = abs(p) - h + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

    fragment float4 f(V in [[stage_in]], constant U& u [[buffer(0)]]) {
        float2 px = in.p.xy; float s = min(u.size.x, u.size.y);
        float2 uv = px / u.size, p = (px - 0.5 * u.size) / s;
        float3 tint = u.tint.rgb;
        float t = u.time;

        // Draft one: the whole screen is light. Kept deep enough for white words.
        // The whole palette leans the way the topic does, so neighbours never clash: warm goes plum and rose, green goes sea.
        float warm = smoothstep(0.05, 0.55, tint.r - tint.b), sea = smoothstep(0.0, 0.25, tint.g - max(tint.r, tint.b * 0.92));
        float3 deep = mix(mix(rgb(0x2F55E0), rgb(0x6B3AC4), warm), rgb(0x1C62B8), sea), mid = mix(mix(rgb(0x6E45E6), rgb(0xB0408F), warm), rgb(0x1A86A6), sea);
        float3 day = wash(p * 1.0, t, deep, mid, mix(mix(rgb(0xB651C9), rgb(0xE0705E), warm), rgb(0x27A08C), sea), mix(mix(rgb(0x3F8FE6), rgb(0xE88A4E), warm), rgb(0x3E7FD6), sea));
        float rise = smoothstep(0.55, 1.1, uv.y + 0.10 * (flow(float2(uv.x * 2.2, t * 0.35)) - 0.5) + 0.10 * (u.voice + u.mic));
        day = mix(day, mix(mix(rgb(0xD0609E), rgb(0xE8895A), warm), rgb(0x35AE8E), sea), rise * 0.5);
        day = vivid(day);
        day *= 0.98 - 0.22 * smoothstep(0.35, 1.0, length(p));
        // Draft two: a dark room, lit only by her.
        float2 o = (px - u.centre) / u.radius; float d = length(o);
        float3 night = mix(rgb(0x0E1838), rgb(0x080D22), uv.y);
        float3 haze = wash(p * 0.9, t * 0.8, rgb(0x16245E), rgb(0x2A1C66), tint * 0.45, rgb(0x123A5E));
        night += haze * exp(-max(d - 0.8, 0.0) * 0.62) * (0.55 + 0.5 * u.voice + 0.35 * u.mic);
        float3 col = mix(day, night, u.look);

        // Her shape breathes, and ripples with whoever is talking.
        float an = atan2(o.y, o.x);
        float wobble = (0.55 * sin(2.0 * an + t * 1.1) + 0.45 * sin(3.0 * an - t * 1.5)) * (0.012 + 0.050 * u.voice + 0.022 * u.mic + 0.012 * u.think)
                     + (sin(5.0 * an + t * 3.1) + 0.6 * sin(7.0 * an - t * 4.3)) * 0.013 * u.voice;
        float edge = 1.0 + wobble + 0.018 * sin(t * 1.7) + 0.05 * u.voice;
        float soft = 2.0 / u.radius;
        float glow = exp(-max(d - edge, 0.0) * (3.6 - 1.4 * u.voice - 1.2 * u.mic));
        float3 light = mix(float3(1.0), mix(rgb(0x7FA0FF), tint, 0.65), mix(0.35, 0.9, u.look));
        col += light * glow * mix(0.26, 0.42, u.look) * (0.6 + 0.8 * u.voice + 0.9 * u.mic) * u.awake;
        // Rings leave her while she listens.
        for (int i = 0; i < 2; i++) {
            float w = fract(t * 0.30 + 0.5 * i), e = edge + 0.04 + w * 0.42;
            col += light * (1.0 - w) * (1.0 - w) * u.mic * 0.55 * smoothstep(0.035, 0.0, abs(d - e));
        }

        float body = smoothstep(edge + soft, edge - soft, d);
        if (body > 0.0) {
            float q = d / edge, z = sqrt(max(0.0, 1.0 - q * q));
            float2 bend = o * (0.75 + 0.35 * (1.0 - z));
            float spin = t * (0.18 + 0.5 * u.think); float2x2 turn = float2x2(cos(spin), -sin(spin), sin(spin), cos(spin));
            float2 w = turn * bend;
            float3 liquid = wash(w * 0.62 + 3.0, t * 1.5, rgb(0x3E7BFF), rgb(0x8A55FF), mix(rgb(0xFF6FA8), tint, 0.6), rgb(0x55D6F2));
            float3 sheen = wash(w * 0.55 + 3.0, t * 1.4, rgb(0xE6EBFF), rgb(0xF1DDFF), mix(rgb(0xFFD3E6), mix(tint, float3(1), 0.45), 0.6), rgb(0xCFEFFF));
            float3 pearl = mix(rgb(0xFFFFFF), sheen, smoothstep(-0.75, 0.85, o.y + 0.25 * o.x));
            float3 orb = mix(pearl, liquid, u.look);
            float up = clamp(dot(normalize(float3(o, z + 0.0001)), normalize(float3(-0.35, -0.75, 0.6))), 0.0, 1.0);
            orb *= mix(0.95, 0.66, u.look) + mix(0.07, 0.50, u.look) * up;
            orb += mix(0.10, 0.55, u.look) * pow(1.0 - z, 3.0) * light;                  // rim
            orb += 0.42 * smoothstep(0.42, 0.0, length((o - float2(-0.34, -0.52)) * float2(1.0, 1.7))) * mix(0.5, 1.0, u.look);
            orb = mix(orb, float3(dot(orb, float3(0.33))) * 0.8, 0.6 * (1.0 - u.awake));

            float2 face = o - u.gaze * float2(0.62, 0.55) - float2(0, 0.02);
            float wide = 1.0 + 0.18 * u.mic; float tall = mix(0.215 * wide, 0.026, u.blink);
            float2 eye = float2(abs(face.x) - 0.27, face.y);
            float open = capsule(eye, float2(0.088 * wide, tall));
            float smile = max(abs(length(eye - float2(0, 0.085)) - 0.135) - 0.042, eye.y - 0.05);   // two arcs
            float ed = mix(open, smile, step(0.5, u.happy) * (1.0 - u.blink));
            float ink = smoothstep(soft, -soft, ed);
            float3 eyes = mix(rgb(0x1B2250), float3(1.0), u.look);
            orb += u.look * exp(-max(ed, 0.0) * 14.0) * 0.18;
            orb = mix(orb, eyes, ink);
            col = mix(col, orb, body);
        }
        col += (hash(px + fract(t)) - 0.5) / 160.0;   // keeps the gradient free of bands
        return float4(saturate(col), 1);
    }
    """
}
