package dev.homebot.app.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.asDrawable
import coil3.compose.AsyncImage
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.request.crossfade
import coil3.toBitmap
import dev.homebot.app.home.http
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okio.Path.Companion.toOkioPath
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

private lateinit var app: Context
fun startPictures(c: Context) {
    app = c.applicationContext
    SingletonImageLoader.setSafe {
        ImageLoader.Builder(it).components { add(OkHttpNetworkFetcherFactory({ http })) }.crossfade(220).memoryCache { MemoryCache.Builder().maxSizePercent(it, 0.2).build() }
            .diskCache { DiskCache.Builder().directory(app.cacheDir.resolve("pictures").toOkioPath()).maxSizeBytes(96L shl 20).build() }.build()
    }
}
/** Has a picture ready before anyone asks for it. */
suspend fun warmPicture(url: String) { SingletonImageLoader.get(app).execute(ImageRequest.Builder(app).data(url).size(700).build()) }

@Composable
fun WebPicture(url: String?, modifier: Modifier = Modifier, scale: ContentScale = ContentScale.Crop, align: Alignment = Alignment.Center, failed: (() -> Unit)? = null) {
    if (url != null) AsyncImage(url, null, modifier, contentScale = scale, alignment = align, onError = { failed?.invoke() })
}
/** A cover, or a note on a bright square until there is one. */
@Composable
fun Artwork(url: String?, modifier: Modifier = Modifier) = BoxWithConstraints(modifier.background(diagonal(0xFF8A5C, 0xE0428F, 0x6A40F0)), Alignment.Center) {
    Sym("music.note", maxWidth.value * 0.4f, Color.White.copy(alpha = 0.92f)); WebPicture(url, Modifier.fillMaxSize())
}

/** A picture from the app, read once at the size of the screen. */
private val rooms = HashMap<Int, ImageBitmap>()
@Composable
fun rememberPicture(id: Int, width: Int = 1100): ImageBitmap? {
    val c = LocalContext.current
    return produceState(rooms[id], id) {
        if (value == null) value = withContext(Dispatchers.IO) {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }; BitmapFactory.decodeResource(c.resources, id, o)
            val d = BitmapFactory.Options().apply { if (o.outWidth > width) { inScaled = true; inDensity = o.outWidth; inTargetDensity = width } else inScaled = false }
            BitmapFactory.decodeResource(c.resources, id, d).asImageBitmap().also { it.prepareToDraw() }
        }.also { rooms[id] = it }
    }.value
}

/** Three colours taken from a cover, dark enough for white words. */
@Immutable
data class CoverColours(val stops: List<Color>) {
    val wash get() = Brush.linearGradient(stops, androidx.compose.ui.geometry.Offset.Zero, androidx.compose.ui.geometry.Offset.Infinite)
    companion object {
        fun plain(dark: Boolean) = CoverColours((if (dark) listOf(0x3B2C66L, 0x2E1F52L, 0x191234L) else listOf(0x7A5CFFL, 0x8A3FC0L, 0x3B1D5EL)).map { hex(it) })
        private fun whiteContrast(c: Color): Double {
            fun f(x: Float) = if (x <= 0.04045f) x / 12.92 else ((x + 0.055) / 1.055).pow(2.4)
            return 1.05 / (0.2126 * f(c.red) + 0.7152 * f(c.green) + 0.0722 * f(c.blue) + 0.05)
        }
        fun from(b: Bitmap, dark: Boolean): CoverColours {
            val n = 24; val s = Bitmap.createScaledBitmap(b, n, n, true); val px = IntArray(n * n); s.getPixels(px, 0, n, 0, 0, n, n)
            val weight = DoubleArray(24); val rich = DoubleArray(24); val v = FloatArray(3)
            for (c in px) { android.graphics.Color.colorToHSV(c, v); val w = (v[1] * v[2]).toDouble(); val k = min(23, (v[0] / 360 * 24).toInt()); weight[k] += w; rich[k] += w * v[1] }
            val top = weight.indices.maxBy { weight[it] }
            if (weight[top] <= 4) return CoverColours((if (dark) listOf(0x3A4358L, 0x2A3145L, 0x171B2AL) else listOf(0x6C7A96L, 0x46516CL, 0x23293CL)).map { hex(it) }) // black and white
            // The second colour is the next strongest one that is clearly different, or a neighbour of the first.
            val far = weight.indices.filter { val d = abs(it - top); min(d, 24 - d) > 2 }.maxBy { weight[it] }
            val other = if (weight[far] > weight[top] * 0.3) far else (top + 23) % 24
            val sat = min(0.78, max(0.45, rich[top] / weight[top])).toFloat()
            fun shade(k: Int, sa: Float, br: Float): Color {
                var x = if (dark) br * 0.6f else br; val hue = (k + 0.5f) / 24 * 360
                while (x > 0.2f && whiteContrast(Color.hsv(hue, sa, x)) < 3.6) x -= 0.03f
                return Color.hsv(hue, sa, x)
            }
            return CoverColours(listOf(shade(top, sat, 0.78f), shade(other, min(0.8f, sat + 0.1f), 0.6f), shade(other, 0.6f, 0.27f)))
        }
    }
}
private val covers = HashMap<Pair<String, Boolean>, CoverColours>()
@Composable
fun rememberCover(url: String?): CoverColours {
    val dark = pal.dark; val c = LocalContext.current
    val known = url?.let { covers[it to dark] }
    return produceState(known ?: CoverColours.plain(dark), url, dark) {
        if (url == null) { value = CoverColours.plain(dark); return@produceState }
        covers[url to dark]?.let { value = it; return@produceState }
        val r = SingletonImageLoader.get(c).execute(ImageRequest.Builder(c).data(url).size(96).allowHardware(false).memoryCacheKey("tiny$url").build())
        if (r is SuccessResult) value = withContext(Dispatchers.Default) { CoverColours.from(r.image.toBitmap(), dark) }.also { covers[url to dark] = it }
    }.value
}
