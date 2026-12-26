package dev.homebot.app.home

import android.graphics.BitmapFactory
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import dev.homebot.app.printer.PrintShape
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

typealias Picture = ImageBitmap
fun decodePicture(d: ByteArray): Picture? = BitmapFactory.decodeByteArray(d, 0, d.size)?.asImageBitmap()?.also { it.prepareToDraw() }

@Serializable data class PrintsReply(val current: String? = null, val prints: List<PastPrint>)

/** A job the printer has done, or is doing. */
@Immutable @Serializable
data class PastPrint(val id: String, val title: String, val plate: Int = 1, val started: Double, val minutes: Int? = null, val grams: Double? = null, val picture: Boolean = false, val model: Boolean? = null) {
    fun day(short: Boolean = false) = dayName(instant(started), short)
    val length: String? get() = minutes?.let { if (it < 60) "$it min" else if (it % 60 == 0) "${it / 60} h" else "${it / 60} h ${it % 60} min" }
    val weight: String? get() = grams?.let { if (it < 10) "${it.short()} g" else "${it.whole()} g" }
    val facts: String get() = listOfNotNull(length, weight).joinToString(", ")
}

/** The print on the plate now, or the last one. */
val HomeStore.shownPrint: PastPrint? get() = if (printer.isPrinting) prints.firstOrNull { it.id == printNow } else prints.firstOrNull()

/** Reads the list, then any picture this phone does not have yet. */
suspend fun HomeStore.loadPrints(shape: Boolean = true) {
    val c = client
    if (demo || frozen || c == null) return
    val r = attempt { get(Asks.prints) }.getOrNull() ?: return
    if (prints != r.prints) prints = r.prints
    if (printNow != r.current) printNow = r.current
    if (shape) loadShape(c)
    for (p in r.prints) if (p.picture && p.id !in printArt) {
        if (demo) return
        attempt { get(Asks.picture(p.id)) }.getOrNull()?.let { if (client?.server == c.server) printArt[p.id] = it }
    }
}
private suspend fun HomeStore.loadShape(c: HomeClient) {
    val p = shownPrint ?: return
    if (p.model != true || printShape?.first == p.id) return
    val d = attempt { c.get("/api/printer/prints/${p.id}/model", seconds = 60) }.getOrNull() ?: return
    // Building it takes a moment, so not on the main thread.
    val s = withContext(Dispatchers.Default) { runCatching { PrintShape.read(d) }.getOrNull() } ?: return
    if (!demo && shownPrint?.id == p.id) printShape = p.id to s
}
