package dev.homebot.app.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.homebot.app.home.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

val LocalHome = staticCompositionLocalOf<HomeStore> { error("no home") }

/** Shows the report as last seen at once, keeps it fresh while on screen, and keeps the old one up while the next is on its way. */
@Composable
fun <R : Any> Loading(id: String, source: Source<R>, every: Long = 60_000, room: Dp = 220.dp, failed: String = "The history didn’t load. Trying again.", content: @Composable (R) -> Unit) {
    val home = LocalHome.current; val owner = LocalLifecycleOwner.current
    var report by remember { mutableStateOf<R?>(null) }; var shown by remember { mutableStateOf("") }; var problem by remember { mutableStateOf<String?>(null) }
    // What was kept of this very report shows from the first frame.
    val kept = remember(id, shown == id) { if (shown == id) null else home.known(source) }
    val right = shown == id || kept != null; val r = kept ?: report
    val alpha by animateFloatAsState(if (right) 1f else 0.45f, tween(150), label = "old")
    if (r != null) { SideEffect { Speed.done(Speed.Wait.Page) }; Box(Modifier.graphicsLayer { this.alpha = alpha }) { content(r) } }
    else Box(Modifier.fillMaxWidth().height(room).padding(30.dp), Alignment.Center) { problem?.let { T(it, 16, color = pal.muted, align = TextAlign.Center) } ?: Waiting() }
    LaunchedEffect(id, home.canLoad, home.demo) {
        if (!home.canLoad) return@LaunchedEffect
        owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                val got = attempt { home.fetch(source) }
                got.onSuccess { report = it; shown = id; problem = null }.onFailure {
                    if (shown != id) report = null // never show one period under another's name
                    problem = if (got.lost(404)) "HomeBot needs its update before it can show this." else failed
                }
                delay(if (got.isSuccess) every else 8000) // by what happened, not by what is on screen
            }
        }
    }
}

/** Lets a finger read a chart: a tap shows a value for two seconds, a sideways drag follows the finger. */
fun Modifier.scrub(set: (Float?) -> Unit): Modifier = composed {
    val scope = rememberCoroutineScope(); val tell by rememberUpdatedState(set); var turn by remember { mutableIntStateOf(0) }
    pointerInput(Unit) { detectTapGestures { o -> val t = ++turn; tell((o.x / size.width).coerceIn(0f, 0.9999f)); scope.launch { delay(2000); if (turn == t) tell(null) } } }
        .pointerInput(Unit) { detectHorizontalDragGestures({ turn++ }, { tell(null) }, { tell(null) }) { c, _ -> c.consume(); tell((c.position.x / size.width).coerceIn(0f, 0.9999f)) } }
}

/** A smooth line that breaks where nothing was recorded. */
fun gapLine(values: List<Double?>, low: Double, high: Double, w: Float, h: Float, fill: Boolean = false): Path {
    val p = Path(); val run = ArrayList<Offset>()
    fun close() {
        if (run.isEmpty()) return
        val first = run.first(); val last = run.last(); p.moveTo(first.x, first.y)
        if (run.size == 1) p.lineTo(first.x + 1, first.y)
        for (i in 1 until run.size) { val a = run[i - 1]; val b = run[i]; val m = (a.x + b.x) / 2; p.cubicTo(m, a.y, m, b.y, b.x, b.y) }
        if (fill) { p.lineTo(last.x, h); p.lineTo(first.x, h); p.close() }
        run.clear()
    }
    values.forEachIndexed { i, v -> if (v == null) close() else run += Offset(w * i / maxOf(1, values.size - 1), h * (1 - ((v - low) / (high - low)).coerceIn(0.0, 1.0)).toFloat()) }
    close()
    return p
}
/** A bar standing on the floor, round at the top. */
fun bar(x: Float, w: Float, h: Float, floor: Float, r: Float, foot: Float = r / 2): Path = Path().apply { val t = CornerRadius(minOf(r, w / 2, h)); val b = CornerRadius(minOf(foot, w / 2, h / 2)); addRoundRect(RoundRect(Rect(x, floor - h, x + w, floor), t, t, b, b)) }

fun hourText(at: java.time.Instant): String = at.local().say(if (clock24) "HH:mm" else "h a")
