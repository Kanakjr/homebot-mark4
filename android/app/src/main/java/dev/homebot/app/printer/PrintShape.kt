package dev.homebot.app.printer

import dev.homebot.app.home.plainJson
import dev.homebot.app.home.read
import kotlinx.serialization.Serializable
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * A print in 3D: the outside lines of every layer, as HomeBot packs them (plugins/lan_bambu/shape.py).
 * `vertices` holds, for each corner, its place (3 floats, mm, z up), its normal (3) and its colour (3). `index` lists triangles.
 */
class PrintShape(val vertices: ByteBuffer, val index: ByteBuffer, val count: Int, val size: FloatArray, val tops: FloatArray, private val outlines: Map<Int, FloatArray>) {
    /** Points for the nozzle to follow around the layer at this height: x, y, x, y. */
    fun outline(height: Float): FloatArray {
        val layer = outlines.keys.minByOrNull { abs(tops[it] - height) } ?: return FloatArray(0)
        val line = outlines.getValue(layer); val n = line.size / 2; val step = max(1, n / 40)
        val out = ArrayList<Float>(); var i = 0
        while (i < n) { out += line[2 * i]; out += line[2 * i + 1]; i += step }
        return out.toFloatArray()
    }
    /** How high the print is once this layer is done. */
    fun height(layer: Int, done: Double): Float = if (layer > 0 && tops.isNotEmpty()) tops[min(layer, tops.size) - 1] else size[2] * done.toFloat()

    @Serializable private data class Head(val layers: List<List<Float>>, val colours: List<String>, val size: List<Float>)

    companion object {
        const val STRIDE = 36
        fun read(d: ByteArray): PrintShape? {
            if (d.size < 8 || String(d, 0, 4, Charsets.US_ASCII) != "HBS1") return null
            val b = ByteBuffer.wrap(d).order(ByteOrder.LITTLE_ENDIAN)
            fun u16(i: Int) = b.getShort(i).toInt() and 0xFFFF
            fun mm(i: Int) = b.getShort(i) / 100f
            val start = 8 + b.getInt(4)
            if (start < 8 || start > d.size) return null
            val head = plainJson.read(Head.serializer(), d.copyOfRange(8, start))
            if (head.size.size != 3 || head.layers.any { it.size != 2 }) return null
            val colours = head.colours.map { h ->
                val c = h.drop(1).take(6).toIntOrNull(16) ?: 0xC8CCD4
                // Pure black would hide every edge, so it is drawn as the dark grey it looks like in a room.
                FloatArray(3) { max((c shr (16 - 8 * it) and 255) / 255f, 0.09f).pow(2.2f) }
            }
            val plain = FloatArray(3) { 0.6f }

            // First count, so the buffers are made once and at the right size.
            var corners = 0; var ends = 0; var at = start
            while (at + 8 <= d.size) {
                val n = u16(at + 4); val flat = d[at + 3].toInt() == 1
                if (at + 8 + n * 4 > d.size || u16(at) >= head.layers.size) return null
                if (n > 1) { corners += n * if (flat) 2 else 4; ends += (n - 1) * if (flat) 6 else 12 }
                at += 8 + n * 4
            }
            if (ends == 0) return null
            val vb = ByteBuffer.allocateDirect(corners * STRIDE).order(ByteOrder.nativeOrder()); val v = vb.asFloatBuffer()
            val ib = ByteBuffer.allocateDirect(ends * 4).order(ByteOrder.nativeOrder()); val ix = ib.asIntBuffer()
            val lines = HashMap<Int, FloatArray>()
            var base = 0
            fun corner(x: Float, y: Float, z: Float, nx: Float, ny: Float, nz: Float, c: FloatArray) {
                val l = kotlin.math.sqrt(nx * nx + ny * ny + nz * nz).coerceAtLeast(1e-6f)
                v.put(x).put(y).put(z).put(nx / l).put(ny / l).put(nz / l).put(c); base++
            }
            at = start
            while (at + 8 <= d.size) {
                val layer = u16(at); val tool = d[at + 2].toInt() and 255; val flat = d[at + 3].toInt() == 1; val n = u16(at + 4); val half = u16(at + 6) / 200f * 1.3f // a little wide, so shallow slopes close up
                at += 8
                val from = at; at += n * 4
                if (n <= 1) continue
                val z = head.layers[layer][0]; val low = z - head.layers[layer][1]; val colour = colours.getOrElse(tool) { plain }
                val p = FloatArray(n * 2) { mm(from + it * 2) }
                if (!flat && n * 2 > (lines[layer]?.size ?: 0)) lines[layer] = p
                val ring = n > 3 && hypot(p[0] - p[2 * n - 2], p[1] - p[2 * n - 1]) < 0.3f
                // The side of every stretch, once.
                val sx = FloatArray(n - 1); val sy = FloatArray(n - 1)
                for (i in 0 until n - 1) { val dx = p[2 * i + 2] - p[2 * i]; val dy = p[2 * i + 3] - p[2 * i + 1]; val l = hypot(dx, dy); if (l > 0.0001f) { sx[i] = -dy / l; sy[i] = dx / l } }
                for (i in 0 until n) {
                    val bi = if (i > 0) i - 1 else if (ring) n - 2 else -1; val ai = if (i < n - 1) i else if (ring) 0 else -1
                    val bx = if (bi >= 0) sx[bi] else 0f; val by = if (bi >= 0) sy[bi] else 0f; val ax = if (ai >= 0) sx[ai] else 0f; val ay = if (ai >= 0) sy[ai] else 0f
                    var nx = bx + ax; var ny = by + ay; val l = hypot(nx, ny); val hasB = bx != 0f || by != 0f; val hasA = ax != 0f || ay != 0f
                    if (l > 0.3f) { nx /= l; ny /= l } else if (hasA) { nx = ax; ny = ay } else { nx = bx; ny = by }
                    val r = half / max(0.6f, if (l > 0 && hasB && hasA) l / 2 else 1f); val rx = nx * r; val ry = ny * r; val x = p[2 * i]; val y = p[2 * i + 1]; val k = base
                    if (flat) {
                        corner(x + rx, y + ry, z, 0f, 0f, 1f, colour); corner(x - rx, y - ry, z, 0f, 0f, 1f, colour)
                        if (i > 0) ix.put(k - 2).put(k - 1).put(k).put(k).put(k - 1).put(k + 1)
                    } else {
                        // Two slopes meeting on top, which reads as a round bead and leaves no gap to the next layer.
                        corner(x + rx, y + ry, low, nx, ny, 0.25f, colour); corner(x, y, z, nx * 0.75f, ny * 0.75f, 0.75f, colour)
                        corner(x, y, z, -nx * 0.75f, -ny * 0.75f, 0.75f, colour); corner(x - rx, y - ry, low, -nx, -ny, 0.25f, colour)
                        if (i > 0) { ix.put(k - 4).put(k - 3).put(k).put(k).put(k - 3).put(k + 1); ix.put(k - 2).put(k - 1).put(k + 2).put(k + 2).put(k - 1).put(k + 3) }
                    }
                }
            }
            return PrintShape(vb, ib, ends, head.size.toFloatArray(), FloatArray(head.layers.size) { head.layers[it][0] }, lines)
        }
    }
}
