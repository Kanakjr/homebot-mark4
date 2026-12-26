package dev.homebot.app.ui

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import dev.homebot.app.home.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

fun svg(d: String): Path = PathParser().parsePathString(d).toPath()
private val lines = ConcurrentHashMap<String, Path>()
private fun line(d: String) = lines.getOrPut(d) { svg(d) }

/** The kitchen's pictures: food, fish and groceries, made by apple/art/kitchen_art.py. Read and shaped away from the main thread, once. */
object Art {
    class Shape(val path: Path, val fill: Color?, val line: Color?, val style: Stroke, val opacity: Float)
    private var raw: Map<String, List<String>>? = null
    private val ready = ConcurrentHashMap<String, List<Shape>>()
    fun known(name: String) = ready[name]
    @Synchronized private fun all(c: Context) = raw ?: plainJson.read(MapSerializer(String.serializer(), ListSerializer(String.serializer())), c.assets.open("kitchen-art.json").readBytes()).also { raw = it }
    fun shapes(c: Context, name: String): List<Shape> = ready[name] ?: all(c)[name].orEmpty().map(::shape).also { ready[name] = it }
    private fun numbers(s: String) = s.split(" ").mapNotNull { it.toFloatOrNull() }
    /** "fill|line|width|opacity|dash|matrix|path" */
    private fun shape(row: String): Shape {
        val f = row.split("|", limit = 7); val m = numbers(f[5]); val p = svg(f[6]); var k = 1f
        if (m.size == 6) { p.transform(Matrix().apply { this[0, 0] = m[0]; this[0, 1] = m[1]; this[1, 0] = m[2]; this[1, 1] = m[3]; this[3, 0] = m[4]; this[3, 1] = m[5] }); k = sqrt(abs(m[0] * m[3] - m[1] * m[2])) }
        val dash = numbers(f[4]).map { it * k }.let { if (it.size == 1) it + it else it }
        return Shape(p, f[0].toLongOrNull(16)?.let { hex(it) }, f[1].toLongOrNull(16)?.let { hex(it) }, Stroke((f[2].toFloatOrNull() ?: 1f) * k, cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = if (dash.size > 1) PathEffect.dashPathEffect(dash.toFloatArray()) else null), f[3].toFloatOrNull() ?: 1f)
    }
}
@Composable
private fun shapes(name: String): List<Art.Shape>? { val c = LocalContext.current; return produceState(Art.known(name), name) { value = Art.known(name) ?: withContext(Dispatchers.Default) { Art.shapes(c, name) } }.value }
private fun DrawScope.art(s: List<Art.Shape>?) { for (x in s.orEmpty()) { x.fill?.let { drawPath(x.path, it, x.opacity) }; x.line?.let { drawPath(x.path, it, x.opacity, x.style) } } }

@Composable
fun Drawing(name: String, w: Float, h: Float, modifier: Modifier) { val s = shapes(name); Canvas(if (w == h) modifier else modifier.aspectRatio(w / h)) { scale(size.width / w, Offset.Zero) { art(s) } } }
@Composable fun Plate(r: Recipe, size: Dp, modifier: Modifier = Modifier) = Drawing("dish/${r.id}", 200f, 200f, modifier.size(size))
@Composable fun FoodIcon(item: String, size: Dp, modifier: Modifier = Modifier) = Drawing("item/$item", 64f, 64f, modifier.size(size))
@Composable fun FishDrawing(id: String, width: Dp) = Drawing("fish/$id", 200f, 90f, Modifier.width(width))

private fun DrawScope.fill(d: String, c: Long, a: Float = 1f) = drawPath(line(d), hex(c), a)
private fun DrawScope.stroke(d: String, c: Long, w: Float, a: Float = 1f) = drawPath(line(d), hex(c), a, Stroke(w, cap = StrokeCap.Round, join = StrokeJoin.Round))
private fun DrawScope.dot(x: Float, y: Float, r: Float, c: Long, a: Float = 1f) = drawCircle(hex(c), r, Offset(x, y), a)
private fun DrawScope.box(x: Float, y: Float, w: Float, h: Float, r: Float, c: Long, a: Float = 1f) = drawRoundRect(hex(c), Offset(x, y), Size(w, h), CornerRadius(r), alpha = a)
private fun DrawScope.box(x: Float, y: Float, w: Float, h: Float, r: Float, stops: List<Pair<Float, Long>>) = drawRoundRect(Brush.verticalGradient(*stops.map { it.first to hex(it.second) }.toTypedArray(), startY = y, endY = y + h), Offset(x, y), Size(w, h), CornerRadius(r))
private fun DrawScope.at(x: Float, y: Float, turn: Float = 0f, draw: DrawScope.() -> Unit) = withTransform({ translate(x, y); rotate(turn, Offset.Zero) }) { draw() }

/** Seconds that run while something moves on screen. */
@Composable
private fun seconds(on: Boolean): State<Double> = produceState(1.0, on) { if (on) { var last = 0L; while (true) withFrameNanos { if (it - last > 38_000_000) { last = it; value = it / 1e9 } } } }

enum class Phase { Off, Steam, Cook }
/** The Ninja Combi, see-through, with what belongs on each level. Drawn after the real one: glass left, panel right, switch on top. */
@Composable
fun CombiView(c: Recipe.Cooker, modifier: Modifier, minutes: Int? = null, clock: String? = null, phase: Phase = Phase.Off, level1: Boolean = true, level2: Boolean = true, labels: Boolean = true, done: Boolean = false) {
    val temp = c.temp?.let { "$it°" } ?: "Auto"; val time = clock ?: (minutes ?: c.minutes)?.let { "$it:00" } ?: "Auto"; val one = if (level1) c.level1 else ""; val two = if (level2) c.level2 else ""; val hot = phase == Phase.Cook
    val top = if (two.isEmpty()) null else shapes("level2/$two"); val low = if (one.isEmpty()) null else shapes("level1/$one${if (hot || done) "/done" else ""}"); val m = rememberTextMeasurer(64); val t = seconds(phase != Phase.Off)
    val words = "Combi cooker: switch ${if (c.up) "up" else "down"}, ${c.function}, $temp, $time. ${if (two.isEmpty()) "Level 2 empty" else "$two on Level 2"}, ${if (one.isEmpty()) "Level 1 empty" else "$one on Level 1"}"
    Box(modifier.aspectRatio(520f / 420f).semantics { contentDescription = words }) {
        Canvas(Modifier.fillMaxSize()) { withTransform({ scale(size.width / 520f, size.width / 520f, Offset.Zero); translate(0f, 20f) }) { cooker(c, temp, time, phase, two.isNotEmpty(), top, low, labels, m) } }
        if (phase != Phase.Off) Canvas(Modifier.fillMaxSize()) { val now = t.value; withTransform({ scale(size.width / 520f, size.width / 520f, Offset.Zero); translate(0f, 20f) }) { move(now, hot) } }
    }
}
private const val COIL = "M58 104h20q8 0 8 7t8 7h12q8 0 8-7t8-7h24q8 0 8 7t8 7h12q8 0 8-7t8-7h24q8 0 8 7t8 7h12q8 0 8-7t8-7h40"
private fun DrawScope.word(m: TextMeasurer, s: String, x: Float, y: Float, px: Float, c: Long, bold: Boolean = true, mono: Boolean = false, left: Boolean = false) {
    // Drawn in the picture's own units, so it grows with the picture and not with the phone's text size.
    val q = m.measure(s, TextStyle(hex(c), (px / density / fontScale).sp, FontWeight(if (bold) 700 else 500), fontFamily = if (mono) FontFamily.Monospace else sans), softWrap = false)
    drawText(q, topLeft = Offset(if (left) x else x - q.size.width / 2f, y - q.size.height / 2f))
}
private fun DrawScope.cooker(c: Recipe.Cooker, temp: String, time: String, phase: Phase, tray: Boolean, top: List<Art.Shape>?, low: List<Art.Shape>?, labels: Boolean, m: TextMeasurer) {
    val hot = phase == Phase.Cook; val steam = phase == Phase.Steam; val up = c.up
    drawOval(Color.Black, Offset(24f, 378f), Size(472f, 20f), 0.22f); box(44f, 374f, 46f, 13f, 5f, 0x1B2029); box(430f, 374f, 46f, 13f, 5f, 0x1B2029)
    withTransform({ rotate(if (up) -34f else 0f, Offset(376f, 52f)) }) { box(372f, 43f, 104f, 17f, 8.5f, 0x39424F); box(440f, 45f, 33f, 13f, 6.5f, if (up) 0x4FB3E8 else 0xF2994A) }
    dot(380f, 52f, 15f, 0x2A313C); dot(380f, 52f, 6f, 0x8D99A8)
    val steel = listOf<Pair<Float, Long>>(0f to 0xF4F6F9, 0.18f to 0xC9D0D9, 0.55f to 0xE4E8ED, 1f to 0xA3ACB8)
    box(58f, 24f, 270f, 30f, 15f, steel); box(74f, 44f, 238f, 18f, 0f, 0x2A313C); box(12f, 56f, 496f, 322f, 30f, steel); box(32f, 80f, 322f, 280f, 20f, 0x20262F)
    box(42f, 90f, 302f, 260f, 13f, if (hot) listOf(0f to 0x7A2D12, 0.6f to 0x3B1A12, 1f to 0x5A2411) else if (steam) listOf(0f to 0x29425F, 0.6f to 0x1D3049, 1f to 0x1B2A40) else listOf(0f to 0x2B3140, 0.6f to 0x1C212D, 1f to 0x1A1E29))
    drawCircle(hex(0xC8D2E0), 31f, Offset(193f, 158f), 0.34f, Stroke(2f)); stroke("M193 158c0-14 9-22 18-22M193 158c14 0 22 9 22 18M193 158c0 14-9 22-18 22M193 158c-14 0-22-9-22-18", 0xC8D2E0, 2f, 0.34f)
    stroke(COIL, 0x5D6675, 6f); box(58f, 337f, 270f, 7f, 3.5f, 0x5D6675)
    if (tray) { art(top); fill("M50 219h9v10h268v-10h9v13q0 5-5 5H55q-5 0-5-5z", 0x8E9AAA); box(54f, 229f, 278f, 4f, 0f, 0xB9C3D0) }
    drawPath(line("M54 268h278l-7 58q-1 8-9 8H70q-8 0-9-8z"), Brush.verticalGradient(listOf(hex(0x6E7B8C, 0.94f), hex(0x465161, 0.94f)), 268f, 334f)); box(46f, 262f, 294f, 9f, 4.5f, 0x97A3B3)
    art(low); fill("M60 100L128 100L74 340L60 340z", 0xFFFFFF, 0.07f); box(96f, 70f, 194f, 9f, 4.5f, 0x5D6675)
    if (labels) for ((n, y) in listOf("Level 2" to 170.5f, "Level 1" to 249.5f)) { box(262f, y - 11, 72f, 22f, 11f, 0x000000, 0.5f); word(m, n, 298f, y, 15f, 0xFFFFFF) }
    box(368f, 80f, 124f, 280f, 20f, 0x12161D); box(380f, 94f, 100f, 62f, 10f, 0x05070B); val lit: Long = if (steam) 0x9FDCFF else 0xFFF3DF
    word(m, temp, 430f, 113f, 24f, lit, mono = true); word(m, time, 430f, 140f, if (time.length < 7) 17f else 13f, lit, mono = true)
    box(380f, 166f, 47f, 17f, 8.5f, if (up) 0x4FB3E8 else 0x2A313C); box(433f, 166f, 47f, 17f, 8.5f, if (up) 0x2A313C else 0xF2994A); word(m, "Combi", 403.5f, 174.5f, 10.5f, if (up) 0x06202F else 0x8D99A8); word(m, "Hob/Fry", 456.5f, 174.5f, 10.5f, if (up) 0x8D99A8 else 0x331700)
    val all = if (up) listOf("Combi Meals", "Combi Crisp", "Combi Bake", "Rice/Pasta", "Steam", "Prove") else listOf("Grill", "Air Fry", "Bake", "Reheat", "Slow Cook", "Sear/Sauté", "Pizza", "Toast"); val gap = minOf(17f, 102f / (all.size - 1))
    all.forEachIndexed { i, f -> val y = 199.5f + i * gap; val on = f == c.function; box(382f, y - 2.5f, 10f, 5f, 2.5f, if (on) 0xFFFFFF else 0x3B4452); word(m, f, 397f, y, if (on) 13.5f else 12.5f, if (on) 0xFFFFFF else 0x8D99A8, on, left = true) }
    dot(402f, 327f, 15f, 0x262D38); stroke("M402 320v7M397 323a7 7 0 1 0 10 0", 0x8D99A8, 2f); dot(455f, 327f, 18f, if (phase == Phase.Off) 0xEDF1F6 else 0xFF7A3D)
    if (phase == Phase.Off) fill("M450 319l12 8-12 8z", 0x12161D) else fill("M449 321h4v12h-4zM457 321h4v12h-4z", 0xFFFFFF)
}
/** Glowing elements, warm air coming down, steam going up. */
private fun DrawScope.move(t: Double, hot: Boolean) {
    val glow = (0.82 + 0.18 * cos(t * 3.9)).toFloat(); stroke("M61.5 340.5h263", 0xFF8A3C, 7f, glow)
    if (hot) { stroke(COIL, 0xFF8A3C, 6f, glow); for (i in 0..5) { val f = ((t / 1.9 + i * 0.13) % 1).toFloat(); at(88f + i * 42, 120 + 18 * f) { stroke("M0 0q7 8 0 16t0 16", 0xFFB36B, 3.5f, 0.7f * sin(f * PI).toFloat()) } } }
    else for (i in 0..5) { val f = ((t / 2.6 + i * 0.14) % 1).toFloat(); at(84f + i * 44, 272 - 26 * f) { stroke("M0 0c-10 -12 10 -20 0 -32s10 -20 0 -32", 0xDDF1FF, 5f, 0.75f * sin(f * PI).toFloat()) } }
}
private val bubbles = listOf(Triple(100f, 140f, 6f), Triple(118f, 196f, 5f), Triple(316f, 160f, 6f), Triple(300f, 204f, 4f), Triple(250f, 242f, 5f), Triple(170f, 64f, 5f), Triple(246f, 66f, 6f), Triple(96f, 158f, 3f))
@Composable
fun PanView(r: Recipe, modifier: Modifier, hot: Boolean = false, full: Boolean = true) {
    val s = shapes("pan/${r.id}${if (full) "" else "/base"}"); val t = seconds(hot)
    Canvas(modifier.aspectRatio(500f / 340f).semantics { contentDescription = "${r.title} in a pan" }) { scale(size.width / 500f, Offset.Zero) {
        art(s)
        if (hot) { val now = t.value; bubbles.forEachIndexed { i, b -> dot(b.first, b.second, b.third, 0xFFE3A0, (0.5 + 0.4 * sin(now * 4 + i * 1.3)).toFloat()) }; for (i in 0..2) { val f = ((now / 2.6 + i * 0.3) % 1).toFloat(); at(168f + i * 42, 60 - 22 * f) { stroke("M0 0c-10 -12 10 -20 0 -34", 0xFFFFFF, 5f, 0.5f * sin(f * PI).toFloat()) } } }
    } }
}
