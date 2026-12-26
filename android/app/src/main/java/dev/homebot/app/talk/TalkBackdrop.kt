package dev.homebot.app.talk

import android.content.Context
import android.graphics.Paint
import android.graphics.RuntimeShader
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.HandlerThread
import android.provider.Settings
import android.util.Log
import android.view.Choreographer
import android.view.Surface
import android.view.TextureView
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import dev.homebot.app.home.nowMs
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.sin
import kotlin.random.Random

/** The moving gradient and the assistant herself, drawn together so she always sits in her own light. `x`, `y` and `radius` are in pixels. */
@Composable
fun TalkBackdrop(night: Boolean, phase: Talk.Phase, tint: Long, x: Float, y: Float, radius: Float, level: TalkLevel, modifier: Modifier = Modifier) = AndroidView({ TalkSurface(it, level) }, modifier) { v ->
    v.painter.apply { look = if (night) 1f else 0f; this.phase = phase; this.tint = floatArrayOf((tint shr 16 and 255) / 255f, (tint shr 8 and 255) / 255f, (tint and 255) / 255f); aim(x, y, radius) }
}

/** Draws on a thread of its own, so nothing on the screen ever waits for the animation. */
class TalkSurface(c: Context, level: TalkLevel) : TextureView(c), TextureView.SurfaceTextureListener {
    val painter = TalkPainter(level, Settings.Global.getFloat(c.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f)
    private var thread: HandlerThread? = null
    @Volatile private var alive = false
    private var full = 0 to 0
    init { surfaceTextureListener = this; isOpaque = true; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    override fun onSurfaceTextureAvailable(t: SurfaceTexture, w: Int, h: Int) {
        full = w to h; alive = true
        val th = HandlerThread("talk-draw", android.os.Process.THREAD_PRIORITY_DISPLAY).also { it.start() }; thread = th
        Handler(th.looper).post { Loop(t).begin() }
    }
    override fun onSurfaceTextureSizeChanged(t: SurfaceTexture, w: Int, h: Int) { full = w to h }
    override fun onSurfaceTextureDestroyed(t: SurfaceTexture): Boolean { alive = false; thread?.let { it.quitSafely(); it.join(300) }; thread = null; return true }
    override fun onSurfaceTextureUpdated(t: SurfaceTexture) {}

    /** Sixty pictures a second. Where that is too much for the phone, fewer pixels. */
    private inner class Loop(private val t: SurfaceTexture) : Choreographer.FrameCallback {
        private val surface = Surface(t); private var scale = 0.8f; private var size = 0 to 0; private var last = 0L; private var spent = 0L; private var n = 0
        fun begin() { Choreographer.getInstance().postFrameCallback(this) }
        override fun doFrame(now: Long) {
            if (!alive) { surface.release(); return }
            Choreographer.getInstance().postFrameCallback(this)
            if (now - last < 15_000_000) return
            val dt = if (last == 0L) 0.016f else ((now - last) / 1e9f).coerceAtMost(0.05f); last = now
            val want = (full.first * scale).toInt() to (full.second * scale).toInt()
            if (want != size) { t.setDefaultBufferSize(want.first, want.second); size = want }
            val at = System.nanoTime()
            try { val c = surface.lockHardwareCanvas(); try { painter.draw(c, scale, dt) } finally { surface.unlockCanvasAndPost(c) } } catch (_: Exception) { return }
            spent += System.nanoTime() - at
            if (++n == 60) { val ms = spent / 60e6f; Log.d("HomeBotSpeed", "talk picture ${"%.1f".format(ms)} ms at ${(scale * 100).toInt()}%"); if (ms > 12 && scale > 0.45f) scale -= 0.12f; n = 0; spent = 0 }
        }
    }
}

class TalkPainter(private val level: TalkLevel, private val calm: Boolean) {
    @Volatile var look = 0f
    @Volatile var phase: Talk.Phase = Talk.Phase.Connecting
    @Volatile var tint = floatArrayOf(0.4f, 0.35f, 1f)
    @Volatile private var target = floatArrayOf(0f, 0f, 100f)
    private var cx = -1f; private var cy = 0f; private var r = 0f
    private var time = 0f; private var voice = 0f; private var mic = 0f; private var think = 0f; private var lookNow = -1f; private var awake = 1f; private var happy = 0f; private var gx = 0f; private var gy = 0f
    private val col = floatArrayOf(0.4f, 0.35f, 1f)
    private var clock = 0.0; private var nextBlink = 2.0; private var blinkAt = -1.0
    private val shader by lazy { RuntimeShader(SOURCE) }
    private val paint = Paint()

    fun aim(x: Float, y: Float, radius: Float) { target = floatArrayOf(x, y, radius) }

    fun draw(c: android.graphics.Canvas, scale: Float, dt: Float) {
        fun ease(v: Float, to: Float, rate: Float) = v + (to - v) * (1 - exp(-rate * dt))
        val p = phase; val speaking = p == Talk.Phase.Speaking; val thinking = p == Talk.Phase.Thinking || p == Talk.Phase.Connecting; val over = p is Talk.Phase.Over; val (tx, ty, tr) = target
        if (cx < 0) { cx = tx; cy = ty; r = tr * 0.2f; lookNow = look } // she grows out of a point of light
        clock += dt * if (calm) 0.25 else 1.0
        time += dt * (if (calm) 0.2f else 1f) * (0.55f + voice * 0.9f + think * 0.9f)
        cx = ease(cx, tx, 6f); cy = ease(cy, ty, 6f); r = ease(r, tr, 5f)
        voice = ease(voice, if (speaking) max(0.12f, level.voice) else 0f, if (speaking) 16f else 5f); mic = ease(mic, if (p == Talk.Phase.Listening) level.mic else 0f, 12f)
        think = ease(think, if (thinking) 1f else 0f, 4f); lookNow = ease(lookNow, look, 5f).let { if (kotlin.math.abs(it - look) < 0.004f) look else it }; awake = ease(awake, if (over) 0f else 1f, 3f); happy = ease(happy, if (nowMs() < level.happyUntil) 1f else 0f, 9f)
        val want = tint; for (i in 0..2) col[i] = ease(col[i], want[i], 2.2f)
        // Eyes: up and away while thinking, at you while listening, wandering a little while talking.
        val k = clock.toFloat()
        gx = ease(gx, if (thinking) 0.34f + 0.08f * sin(k * 1.3f) else 0.10f * sin(k * 0.7f) + 0.05f * sin(k * 1.9f), 7f); gy = ease(gy, if (thinking) -0.30f else 0.05f * sin(k * 0.9f), 7f)
        if (clock > nextBlink) { blinkAt = clock; nextBlink = clock + Random.nextDouble(2.2, 5.5) }
        val s = ((clock - blinkAt) / 0.2).toFloat(); val blink = max(if (over) 1f else 0f, if (s in 0f..1f) sin(s * PI.toFloat()) else 0f)
        val w = c.width.toFloat(); val h = c.height.toFloat()
        shader.setFloatUniform("size", w, h); shader.setFloatUniform("centre", cx * scale, cy * scale); shader.setFloatUniform("gaze", gx, gy); shader.setFloatUniform("radius", r * scale); shader.setFloatUniform("t", time)
        shader.setFloatUniform("tint", col[0], col[1], col[2]); shader.setFloatUniform("look", lookNow); shader.setFloatUniform("voice", voice); shader.setFloatUniform("mic", mic); shader.setFloatUniform("think", think)
        shader.setFloatUniform("blink", blink); shader.setFloatUniform("happy", happy); shader.setFloatUniform("awake", awake)
        paint.shader = shader; c.drawRect(0f, 0f, w, h, paint)
    }

    companion object {
        /** The iPad's picture, in Android's shading language: colours as "#rrggbb" are filled in below, since it has no whole numbers to take apart. */
        val SOURCE = """
    uniform float2 size; uniform float2 centre; uniform float2 gaze; uniform float radius; uniform float t; uniform float3 tint;
    uniform float look; uniform float voice; uniform float mic; uniform float think; uniform float blink; uniform float happy; uniform float awake;

    // Whole numbers only: they stay exact on every graphics chip, so neighbouring squares always agree and no seams show.
    float wrap(float x) { return x - floor(x / 289.0) * 289.0; }
    float perm(float x) { return wrap((x * 34.0 + 1.0) * x); }
    float hash(float2 p) { return perm(perm(wrap(p.x)) + wrap(p.y)) / 288.0; }
    float grain(float2 p) { p = fract(p * float2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
    float noise(float2 p) {
        float2 i = floor(p); float2 f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(mix(hash(i), hash(i + float2(1.0, 0.0)), f.x), mix(hash(i + float2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
    }
    float flow(float2 p) { return noise(p) * 0.6 + noise(p * 2.03 + 7.1) * 0.28 + noise(p * 4.1 + 3.7) * 0.12; }

    // Light that wanders: two warped fields choose between four colours.
    float3 wash(float2 p, float t, float3 a, float3 b, float3 c, float3 d) {
        float2 q = float2(flow(p + float2(0.0, t * 0.16)), flow(p + float2(5.2, 1.3 - t * 0.13)));
        float2 r = p + 1.7 * q;
        float m = flow(r + float2(t * 0.09, -t * 0.07)); float n = flow(r * 0.8 + 11.0 + q.yx);
        float3 k = mix(a, b, smoothstep(0.28, 0.72, m));
        k = mix(k, c, smoothstep(0.48, 0.82, n));
        return mix(k, d, smoothstep(0.60, 0.92, q.x * 0.55 + n * 0.55));
    }
    // Opposite colours meet in grey; this takes the grey back out.
    float3 vivid(float3 c) { float hi = max(c.r, max(c.g, c.b)); float lo = min(c.r, min(c.g, c.b)) * 0.38; return (c - lo) / max(hi - lo, 0.001) * mix(hi, 0.80, 0.5); }
    float capsule(float2 p, float2 h) { float r = min(h.x, h.y); float2 q = abs(p) - h + r; return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r; }

    half4 main(float2 px) {
        float s = min(size.x, size.y);
        float2 uv = px / size; float2 p = (px - 0.5 * size) / s;
        float2 o = (px - centre) / radius; float d = length(o);
        float3 col = float3(0.0);

        // Draft one: the whole screen is light. Kept deep enough for white words.
        // The whole palette leans the way the topic does, so neighbours never clash: warm goes plum and rose, green goes sea.
        if (look < 1.0) {
            float warm = smoothstep(0.05, 0.55, tint.r - tint.b); float sea = smoothstep(0.0, 0.25, tint.g - max(tint.r, tint.b * 0.92));
            float3 deep = mix(mix(#2F55E0, #6B3AC4, warm), #1C62B8, sea); float3 mid = mix(mix(#6E45E6, #B0408F, warm), #1A86A6, sea);
            float3 day = wash(p * 1.0, t, deep, mid, mix(mix(#B651C9, #E0705E, warm), #27A08C, sea), mix(mix(#3F8FE6, #E88A4E, warm), #3E7FD6, sea));
            float rise = smoothstep(0.55, 1.1, uv.y + 0.10 * (flow(float2(uv.x * 2.2, t * 0.35)) - 0.5) + 0.10 * (voice + mic));
            day = mix(day, mix(mix(#D0609E, #E8895A, warm), #35AE8E, sea), rise * 0.5);
            day = vivid(day);
            day *= 0.98 - 0.22 * smoothstep(0.35, 1.0, length(p));
            col = day;
        }
        // Draft two: a dark room, lit only by her.
        if (look > 0.0) {
            float3 night = mix(#0E1838, #080D22, uv.y);
            float3 haze = wash(p * 0.9, t * 0.8, #16245E, #2A1C66, tint * 0.45, #123A5E);
            night += haze * exp(-max(d - 0.8, 0.0) * 0.62) * (0.55 + 0.5 * voice + 0.35 * mic);
            col = mix(col, night, look);
        }

        // Her shape breathes, and ripples with whoever is talking.
        float an = atan(o.y, o.x);
        float wobble = (0.55 * sin(2.0 * an + t * 1.1) + 0.45 * sin(3.0 * an - t * 1.5)) * (0.012 + 0.050 * voice + 0.022 * mic + 0.012 * think)
                     + (sin(5.0 * an + t * 3.1) + 0.6 * sin(7.0 * an - t * 4.3)) * 0.013 * voice;
        float edge = 1.0 + wobble + 0.018 * sin(t * 1.7) + 0.05 * voice;
        float soft = 1.5 / radius;
        float glow = exp(-max(d - edge, 0.0) * (3.6 - 1.4 * voice - 1.2 * mic));
        float3 light = mix(float3(1.0), mix(#7FA0FF, tint, 0.65), mix(0.35, 0.9, look));
        col += light * glow * mix(0.26, 0.42, look) * (0.6 + 0.8 * voice + 0.9 * mic) * awake;
        // Rings leave her while she listens.
        for (int i = 0; i < 2; i++) {
            float w = fract(t * 0.30 + 0.5 * float(i)); float e = edge + 0.04 + w * 0.42;
            col += light * (1.0 - w) * (1.0 - w) * mic * 0.55 * (1.0 - smoothstep(0.0, 0.035, abs(d - e)));
        }

        float body = 1.0 - smoothstep(edge - soft, edge + soft, d);
        if (body > 0.0) {
            float q = d / edge; float z = sqrt(max(0.0, 1.0 - q * q));
            float2 bend = o * (0.75 + 0.35 * (1.0 - z));
            float spin = t * (0.18 + 0.5 * think);
            float2 w = float2(cos(spin) * bend.x + sin(spin) * bend.y, -sin(spin) * bend.x + cos(spin) * bend.y);
            float3 orb = float3(0.0);
            if (look < 1.0) {
                float3 sheen = wash(w * 0.55 + 3.0, t * 1.4, #E6EBFF, #F1DDFF, mix(#FFD3E6, mix(tint, float3(1.0), 0.45), 0.6), #CFEFFF);
                orb = mix(#FFFFFF, sheen, smoothstep(-0.75, 0.85, o.y + 0.25 * o.x));
            }
            if (look > 0.0) orb = mix(orb, wash(w * 0.62 + 3.0, t * 1.5, #3E7BFF, #8A55FF, mix(#FF6FA8, tint, 0.6), #55D6F2), look);
            float up = clamp(dot(normalize(float3(o, z + 0.0001)), normalize(float3(-0.35, -0.75, 0.6))), 0.0, 1.0);
            orb *= mix(0.95, 0.66, look) + mix(0.07, 0.50, look) * up;
            orb += mix(0.10, 0.55, look) * pow(1.0 - z, 3.0) * light;
            orb += 0.42 * (1.0 - smoothstep(0.0, 0.42, length((o - float2(-0.34, -0.52)) * float2(1.0, 1.7)))) * mix(0.5, 1.0, look);
            orb = mix(orb, float3(dot(orb, float3(0.33))) * 0.8, 0.6 * (1.0 - awake));

            float2 face = o - gaze * float2(0.62, 0.55) - float2(0.0, 0.02);
            float wide = 1.0 + 0.18 * mic; float tall = mix(0.215 * wide, 0.026, blink);
            float2 eye = float2(abs(face.x) - 0.27, face.y);
            float open = capsule(eye, float2(0.088 * wide, tall));
            float smile = max(abs(length(eye - float2(0.0, 0.085)) - 0.135) - 0.042, eye.y - 0.05);
            float ed = mix(open, smile, step(0.5, happy) * (1.0 - blink));
            float ink = 1.0 - smoothstep(-soft, soft, ed);
            float3 eyes = mix(#1B2250, float3(1.0), look);
            orb += look * exp(-max(ed, 0.0) * 14.0) * 0.18;
            orb = mix(orb, eyes, ink);
            col = mix(col, orb, body);
        }
        col += (grain(px + fract(t)) - 0.5) / 160.0;
        return half4(half3(clamp(col, 0.0, 1.0)), 1.0);
    }
""".replace(Regex("#([0-9A-F]{6})")) { m -> val v = m.groupValues[1].toInt(16); val f = { s: Int -> String.format(java.util.Locale.US, "%.5f", (v shr s and 255) / 255f) }; "float3(${f(16)}, ${f(8)}, ${f(0)})" }
    }
}
