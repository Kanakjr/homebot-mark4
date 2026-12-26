package dev.homebot.app.printer

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.SurfaceTexture
import android.opengl.*
import android.util.Log
import android.view.TextureView
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.math.sqrt

/** The print as a solid thing, drawn on a thread of its own. It draws only while something moves. */
@SuppressLint("ViewConstructor")
class ModelView(context: Context, private val shape: PrintShape) : TextureView(context), TextureView.SurfaceTextureListener {
    private val lock = ReentrantLock(); private val wake = lock.newCondition()
    private var turning: Draw? = null
    // Where it is held. Read by the drawing thread, so always under the lock.
    private var angle = -0.6f; private var lean = 0.42f; private var near = 1f; private var mx = 0f; private var my = 0f; private var push = 0f; private var idleAt = 0L; private var homing = false
    private var built = 0f; private var whole = true; private var working = false; private var dark = false; private var still = false; private var dirty = true

    init { isOpaque = false; surfaceTextureListener = this }

    fun show(built: Float, whole: Boolean, working: Boolean, dark: Boolean, still: Boolean) = change { this.built = built; this.whole = whole; this.working = working; this.dark = dark; this.still = still }
    private inline fun change(edit: () -> Unit) = lock.withLock { edit(); dirty = true; wake.signalAll() }
    private fun held() { push = 0f; homing = false; idleAt = System.nanoTime() + 12_000_000_000 }
    fun turn(dx: Float, dy: Float) = change { held(); angle += dx * 0.0095f; lean = (lean + dy * 0.007f).coerceIn(-0.12f, 1.45f) }
    fun zoom(by: Float, dx: Float, dy: Float) = change { held(); near = (near * by).coerceIn(0.6f, 4f); val mm = shape.reach * 2.5f / height.coerceAtLeast(1) * resources.displayMetrics.density; val most = shape.wide * near; mx = (mx + dx * mm).coerceIn(-most, most); my = (my - dy * mm).coerceIn(-most, most) }
    /** It keeps a little of the push, like a thing on a turntable. */
    fun fling(v: Float) = change { held(); if (!still) push = (v * 0.0095f).coerceIn(-9f, 9f) }
    fun again() = change { held(); homing = true; idleAt = System.nanoTime() + 3_000_000_000 }

    override fun onSurfaceTextureAvailable(s: SurfaceTexture, w: Int, h: Int) { turning = Draw(s, w, h).also { it.start() } }
    override fun onSurfaceTextureSizeChanged(s: SurfaceTexture, w: Int, h: Int) = change { turning?.let { it.w = w; it.h = h } }
    override fun onSurfaceTextureDestroyed(s: SurfaceTexture): Boolean { turning?.let { t -> change { t.over = true }; t.join(600) }; turning = null; return true }
    override fun onSurfaceTextureUpdated(s: SurfaceTexture) {}
    override fun onWindowVisibilityChanged(v: Int) { super.onWindowVisibilityChanged(v); change { turning?.hidden = v != VISIBLE } }

    private inner class Draw(val surface: SurfaceTexture, var w: Int, var h: Int) : Thread("print model") {
        var over = false; var hidden = false
        private var last = 0L; private var spin = 0f; private var shown = -1f; private var path = FloatArray(0); private var pathFor = -1f; private var walked = 0f
        private var body = 0; private var plate = 0; private val ids = IntArray(3); private val m = FloatArray(16); private val mvp = FloatArray(16); private val view = FloatArray(16); private val proj = FloatArray(16); private val tmp = FloatArray(16); private val normal = FloatArray(16)

        override fun run() = try { draw() } catch (e: Exception) { Log.w("HomeBot", "print model", e); Unit }
        private fun draw() {
            val d = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY); EGL14.eglInitialize(d, null, 0, null, 0)
            fun config(samples: Int): EGLConfig? { val n = IntArray(1); val c = arrayOfNulls<EGLConfig>(1)
                EGL14.eglChooseConfig(d, intArrayOf(EGL14.EGL_RENDERABLE_TYPE, EGLExt.EGL_OPENGL_ES3_BIT_KHR, EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_DEPTH_SIZE, 24, EGL14.EGL_SAMPLES, samples, EGL14.EGL_NONE), 0, c, 0, 1, n, 0); return if (n[0] > 0) c[0] else null }
            val c = config(4) ?: config(0) ?: return
            val ctx = EGL14.eglCreateContext(d, c, EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0); val s = EGL14.eglCreateWindowSurface(d, c, surface, intArrayOf(EGL14.EGL_NONE), 0)
            if (!EGL14.eglMakeCurrent(d, s, s, ctx)) return
            try { build(); while (true) { val t = System.nanoTime(); if (!step()) break; if (!EGL14.eglSwapBuffers(d, s)) break; val rest = 16 - (System.nanoTime() - t) / 1_000_000; if (rest > 1 && System.nanoTime() > idleAt) sleep(rest) } }
            finally { EGL14.eglMakeCurrent(d, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT); EGL14.eglDestroySurface(d, s); EGL14.eglDestroyContext(d, ctx) }
        }
        private fun build() {
            body = program(BODY_V, BODY_F); plate = program(PLATE_V, PLATE_F); GLES30.glGenBuffers(3, ids, 0)
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, ids[0]); GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, shape.vertices.capacity(), shape.vertices.duplicate().rewind(), GLES30.GL_STATIC_DRAW)
            GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, ids[1]); GLES30.glBufferData(GLES30.GL_ELEMENT_ARRAY_BUFFER, shape.index.capacity(), shape.index.duplicate().rewind(), GLES30.GL_STATIC_DRAW)
            val q = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()); q.asFloatBuffer().put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)); GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, ids[2]); GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, 32, q, GLES30.GL_STATIC_DRAW)
        }
        private fun program(v: String, f: String): Int {
            val p = GLES30.glCreateProgram()
            for ((k, t) in listOf(GLES30.GL_VERTEX_SHADER to v, GLES30.GL_FRAGMENT_SHADER to f)) { val s = GLES30.glCreateShader(k); GLES30.glShaderSource(s, t); GLES30.glCompileShader(s); val ok = IntArray(1); GLES30.glGetShaderiv(s, GLES30.GL_COMPILE_STATUS, ok, 0); check(ok[0] == 1) { GLES30.glGetShaderInfoLog(s) }; GLES30.glAttachShader(p, s) }
            GLES30.glLinkProgram(p); return p
        }
        /** One picture. False when the view is gone. */
        private fun step(): Boolean {
            val a: Float; val l: Float; val n: Float; val x: Float; val y: Float; val top: Float; val all: Boolean; val work: Boolean; val night: Boolean
            lock.withLock {
                while (!over && (hidden || !(dirty || moving()))) wake.await()
                if (over) return false
                val now = System.nanoTime(); val dt = if (last == 0L || now - last > 200_000_000) 0.016f else (now - last) / 1e9f; last = now; dirty = false
                if (homing) { val k = 1 - exp(-9 * dt); val ease = { v: Float, to: Float -> v + (to - v) * k }; val turns = (Math.PI * 2).toFloat(); angle = ((angle + 0.6f + turns / 2).mod(turns)) - turns / 2 - 0.6f; angle = ease(angle, -0.6f); lean = ease(lean, 0.42f); near = ease(near, 1f); mx = ease(mx, 0f); my = ease(my, 0f); spin = ease((spin + turns / 2).mod(turns) - turns / 2, 0f); if (hypot(angle + 0.6f, hypot(lean - 0.42f, near - 1f)) < 0.002f) homing = false }
                angle += push * dt; push *= exp(-3.2f * dt); if (kotlin.math.abs(push) < 0.02f) push = 0f
                if (!still && now > idleAt) spin += dt * (2 * Math.PI / 36).toFloat() // turns slowly by itself until someone takes hold of it
                a = angle; l = lean; n = near; x = mx; y = my; top = if (whole) 1e6f else built; all = whole; work = working && !still; night = dark
                if (shown < 0 || all) shown = top else if (shown > 1e5f) shown = top else { shown += (top - shown) * (1 - exp(-4 * dt)); if (kotlin.math.abs(top - shown) < 0.01f) shown = top }
                if (work) walked += dt / 5
            }
            frame(a + spin, l, n, x, y, all, work, night); return true
        }
        private fun moving() = homing || push != 0f || (!still) || (!whole && (working && !still || shown != built))

        private fun frame(a: Float, l: Float, n: Float, x: Float, y: Float, all: Boolean, work: Boolean, night: Boolean) {
            val r = shape.reach; val far = r / sin(Math.toRadians(13.0)).toFloat() * 1.24f
            GLES30.glViewport(0, 0, w, h); GLES30.glClearColor(0f, 0f, 0f, 0f); GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT or GLES30.GL_DEPTH_BUFFER_BIT); GLES30.glEnable(GLES30.GL_DEPTH_TEST)
            // The short side sees the whole thing, however the view is shaped.
            val ratio = w / h.coerceAtLeast(1).toFloat(); val t = Math.tan(Math.toRadians(13.0)).toFloat() / minOf(1f, ratio); val z0 = far * 0.2f; Matrix.frustumM(proj, 0, -t * ratio * z0, t * ratio * z0, -t * z0, t * z0, z0, far * 4)
            Matrix.setIdentityM(view, 0); Matrix.translateM(view, 0, x, y, -far); Matrix.rotateM(view, 0, Math.toDegrees(l.toDouble()).toFloat(), 1f, 0f, 0f); Matrix.scaleM(view, 0, n, n, n); Matrix.rotateM(view, 0, Math.toDegrees(a.toDouble()).toFloat(), 0f, 1f, 0f)
            Matrix.setIdentityM(m, 0); Matrix.translateM(m, 0, 0f, -shape.size[2] / 2, 0f); Matrix.rotateM(m, 0, -90f, 1f, 0f, 0f)
            Matrix.multiplyMM(normal, 0, view, 0, m, 0); Matrix.multiplyMM(mvp, 0, proj, 0, normal, 0)
            // A soft shadow on the plate, which turns with the model.
            GLES30.glUseProgram(plate); GLES30.glEnable(GLES30.GL_BLEND); GLES30.glBlendFunc(GLES30.GL_ONE, GLES30.GL_ONE_MINUS_SRC_ALPHA); GLES30.glDepthMask(false)
            GLES30.glUniformMatrix4fv(at(plate, "mvp"), 1, false, mvp, 0); GLES30.glUniform4f(at(plate, "box"), shape.size[0] * 0.85f + 6, shape.size[1] * 0.85f + 6, -0.1f, 0f); GLES30.glUniform2f(at(plate, "spot"), 0f, 0f); GLES30.glUniform1f(at(plate, "bead"), 0f); GLES30.glUniform2f(at(plate, "screen"), w.toFloat(), h.toFloat()); quad(); GLES30.glDepthMask(true); GLES30.glDisable(GLES30.GL_BLEND)
            // The print.
            GLES30.glUseProgram(body); GLES30.glUniformMatrix4fv(at(body, "mvp"), 1, false, mvp, 0); GLES30.glUniformMatrix4fv(at(body, "mv"), 1, false, normal, 0); GLES30.glUniform1f(at(body, "built"), shown); GLES30.glUniform1f(at(body, "glow"), if (all) 0f else 1f)
            if (night) GLES30.glUniform3f(at(body, "ghost"), 0.13f, 0.24f, 0.36f) else GLES30.glUniform3f(at(body, "ghost"), 0.30f, 0.62f, 0.68f)
            GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, ids[0]); GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, ids[1])
            for (i in 0..2) { GLES30.glEnableVertexAttribArray(i); GLES30.glVertexAttribPointer(i, 3, GLES30.GL_FLOAT, false, PrintShape.STRIDE, i * 12) }
            GLES30.glDrawElements(GLES30.GL_TRIANGLES, shape.count, GLES30.GL_UNSIGNED_INT, 0); GLES30.glDisableVertexAttribArray(1); GLES30.glDisableVertexAttribArray(2)
            if (!all) nozzle(work)
        }
        /** A bright bead that goes around the outline of its layer, once in five seconds. */
        private fun nozzle(work: Boolean) {
            if (pathFor != shown) { path = shape.outline(shown); pathFor = shown }
            val n = path.size / 2; if (n == 0) return
            var whole = 0f; for (i in 0 until n) { val j = (i + 1) % n; whole += hypot(path[2 * j] - path[2 * i], path[2 * j + 1] - path[2 * i + 1]) }
            var go = if (work) walked.mod(1f) * whole else 0f; var x = path[0]; var y = path[1]
            for (i in 0 until n) { val j = (i + 1) % n; val d = hypot(path[2 * j] - path[2 * i], path[2 * j + 1] - path[2 * i + 1]); if (go <= d) { val k = if (d > 0) go / d else 0f; x = path[2 * i] + (path[2 * j] - path[2 * i]) * k; y = path[2 * i + 1] + (path[2 * j + 1] - path[2 * i + 1]) * k; break }; go -= d }
            GLES30.glUseProgram(plate); GLES30.glEnable(GLES30.GL_BLEND); GLES30.glUniformMatrix4fv(at(plate, "mvp"), 1, false, mvp, 0); GLES30.glUniform4f(at(plate, "box"), x, y, shown + 0.3f, 0f)
            val s = maxOf(1.4f, shape.reach / 26); GLES30.glUniform2f(at(plate, "spot"), s * proj[0], s * proj[5]); GLES30.glUniform1f(at(plate, "bead"), 1f); quad(); GLES30.glDisable(GLES30.GL_BLEND)
        }
        private fun quad() { GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, ids[2]); GLES30.glEnableVertexAttribArray(0); GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 8, 0); GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4) }
        private fun at(p: Int, n: String) = GLES30.glGetUniformLocation(p, n)
    }
}
private val PrintShape.reach get() = sqrt(size[0] * size[0] + size[1] * size[1] + size[2] * size[2]) / 2
private val PrintShape.wide get() = maxOf(size[0], size[1])

private const val BODY_V = """#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 c;
uniform mat4 mvp, mv; out vec3 vn; out vec3 vc; out float vh;
void main(){ gl_Position = mvp*vec4(p,1.0); vn = mat3(mv)*n; vc = c; vh = p.z; }"""
// Light sits on the camera: one from the upper left, a weak one from the right. Everything above `built` is still to come.
private const val BODY_F = """#version 300 es
precision highp float; in vec3 vn; in vec3 vc; in float vh; uniform float built, glow; uniform vec3 ghost; out vec4 o;
void main(){ vec3 n = normalize(vn); vec3 c = vh > built ? ghost*ghost : vc;
 float a = abs(dot(n, normalize(vec3(-0.52, 0.64, 0.56)))) , b = max(0.0, dot(n, normalize(vec3(0.8, -0.15, 0.58))));
 float l = 0.24 + 0.78*max(dot(n, normalize(vec3(-0.52,0.64,0.56))), a*0.35) + 0.16*b; c *= l;
 if (glow > 0.5 && vh <= built && vh > built-0.5) c = vec3(1.0,0.8,0.42);
 o = vec4(pow(clamp(c,0.0,1.0), vec3(1.0/2.2)), 1.0); }"""
private const val PLATE_V = """#version 300 es
layout(location=0) in vec2 q; uniform mat4 mvp; uniform vec4 box; uniform vec2 spot; uniform float bead; out vec2 v;
void main(){ v = q; if (bead > 0.5) { gl_Position = mvp*vec4(box.xyz,1.0); gl_Position.xy += q*spot; gl_Position.z -= 0.01*gl_Position.w; } else gl_Position = mvp*vec4(q*box.xy, box.z, 1.0); }"""
private const val PLATE_F = """#version 300 es
precision highp float; in vec2 v; uniform float bead; uniform vec2 screen; out vec4 o;
void main(){ float r = length(v); if (bead > 0.5) { float core = smoothstep(0.42,0.34,r), halo = 0.55*pow(max(0.0,1.0-r),2.0); float a = max(core,halo); o = vec4(mix(vec3(1.0,0.86,0.5),vec3(1.0),core)*a, a); }
 else { float a = r < 0.45 ? mix(0.42,0.2,r/0.45) : mix(0.2,0.0,min(1.0,(r-0.45)/0.55)); vec2 e = min(gl_FragCoord.xy, screen-gl_FragCoord.xy)/screen; a *= smoothstep(0.0,0.16,e.x)*smoothstep(0.0,0.12,e.y); o = vec4(0.0,0.0,0.0,a); } }"""
