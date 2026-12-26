package dev.homebot.app.pages

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.pointer.*
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.homebot.app.home.*
import dev.homebot.app.printer.ModelView
import dev.homebot.app.printer.PrintShape
import dev.homebot.app.ui.*
import kotlinx.coroutines.delay
import java.time.Instant
import kotlin.math.abs

/** What is on the plate, both cameras, and the controls. */
@Composable
fun PrinterPage() {
    val home = LocalHome.current; val nav = LocalNav.current; val r = home.printer; val open = { nav.sheet = { RecentPrints() } }
    if (home.canLoad) Every(0, home.link, r.job, r.isPrinting) { home.loadPrints()
        // The picture of a new job arrives a little after the job does, and its 3D shape takes a minute more.
        val on = home.printer.isPrinting; delay(if (on && home.shownPrint?.let { home.printArt[it.id] } == null) 8000 else if (on && home.printShape?.first != home.printNow) 15_000 else 60_000) }
    Sheet("Printer") {
        Hero(open)
        Cards {
            if (r.isPrinting) Controls()
            Spools()
            if (r.isPrinting) Heat()
            if (home.layout.printerCamera != null) PrinterCamera(); RoomCamera()
            if (home.prints.isNotEmpty()) Recent(open)
        }
    }
}

@Composable
private fun Hero(recent: () -> Unit) {
    val home = LocalHome.current; val r = home.printer; val x = home.shownPrint; val s = home.printShape; val p = pal
    Card(fill = if (p.dark) diagonal(0x14514F, 0x173A5E, 0x1E2A5C) else diagonal(0x12A88F, 0x118A9C, 0x2B66D0), ink = Color.White, pad = 20.dp) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f).semantics(true) {}, Arrangement.spacedBy(2.dp)) {
                T(if (r.isPrinting) x?.title ?: r.job.replace("_", " ").ifEmpty { "Unnamed print" } else if (r.isOffline) "The printer is off" else if (r.state == "failed") "The last print stopped" else if (r.state == "finish") "The print is done" else "Ready to print", 21, 700, lines = 2)
                T(home.printerBusy ?: if (r.isPrinting) if (r.layer > 0 && r.layers > 0) "Layer ${r.layer} of ${r.layers}" else "Getting ready" else if (r.state == "failed" || r.state == "finish") "Clear the plate before you start another" else x?.let { "Last print: ${it.title}, ${it.day().let { d -> if (d == "Today" || d == "Yesterday") d.lowercase() else d }}" } ?: if (r.isOffline) "Turn it on and it shows up here by itself" else "Send it a print and you can follow it here", 15, 600, digits = true)
            }
            if (home.prints.isNotEmpty()) RoundButton("square.grid.2x2.fill", "Recent prints", fill = SolidColor(Color.White.copy(alpha = 0.2f)), always = true, act = recent)
        }
        Box(Modifier.fillMaxWidth().height(330.dp), Alignment.Center) {
            val art = x?.let { home.printArt[it.id] }
            if (x != null && s != null && s.first == x.id) key(s.first) { Model(s.second, if (r.isPrinting) s.second.height(r.layer, r.built) else s.second.size[2], r.isPrinting && !r.isPaused) }
            else if (art != null) BuildUp(art, if (r.isPrinting) r.built.toFloat() else 1f, r.isPrinting && !r.isPaused) else Sym("cube.transparent", 130, Color.White.copy(alpha = 0.8f))
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
            if (r.isPrinting) { T("${r.percent}", 72, 700, digits = true, tight = -0.04f, modifier = Modifier.alignByBaseline()); T("%", 32, 700, modifier = Modifier.alignByBaseline().weight(1f)); val now by rememberNow(20_000)
                Column(Modifier.padding(bottom = 10.dp), horizontalAlignment = Alignment.End) { T(if (r.isPaused) "Paused" else if (r.minutesLeft > 0) "${r.timeLeft} left" else "Working out the time", 19, 700, digits = true); if (r.minutesLeft > 0) T(if (r.isPaused) "${r.timeLeft} left" else "Done at ${clockText(Instant.ofEpochMilli(now + r.minutesLeft * 60_000L))}", 15, 600, digits = true) } }
            else { Column(Modifier.weight(1f)) { (x?.length ?: x?.weight)?.let { T(it, 30, 700) }; if (x?.length != null) x.weight?.let { T("$it of filament", 15, 600) } }; if (!r.isOffline) LightButton(Modifier.width(124.dp), true) }
        }
    }
}
/** Drag sideways to turn it, pinch to come closer, double tap to start over. A drag that starts up or down scrolls the page. */
@Composable
private fun Model(s: PrintShape, built: Float, working: Boolean) {
    val dark = pal.dark; val still = remember { android.animation.ValueAnimator.areAnimatorsEnabled().not() }; val at = remember { arrayOfNulls<ModelView>(1) }
    Box(Modifier.fillMaxSize().semantics { contentDescription = "3D model of the print" }.pointerInput(s) { detectTapGestures(onDoubleTap = { at[0]?.again() }) }.pointerInput(s) {
        val d = density
        awaitEachGesture {
            val first = awaitFirstDown(false); val speed = VelocityTracker(); var mine = false; var sum = Offset.Zero
            while (true) {
                val e = awaitPointerEvent(); val on = e.changes.filter { it.pressed }; if (on.isEmpty()) break
                val pan = e.calculatePan()
                if (on.size > 1) { mine = true; at[0]?.zoom(e.calculateZoom(), pan.x / d, pan.y / d); speed.resetTracking() }
                else { sum += pan; if (!mine) { if (e.changes.any { it.isConsumed }) break; if (abs(sum.x) > viewConfiguration.touchSlop && abs(sum.x) > abs(sum.y)) mine = true else if (abs(sum.y) > viewConfiguration.touchSlop) break } else { at[0]?.turn(pan.x / d, pan.y / d); speed.addPosition(on[0].uptimeMillis, on[0].position) } }
                if (mine) e.changes.forEach { if (it.positionChanged()) it.consume() }
            }
            if (mine) at[0]?.fling(speed.calculateVelocity().x / d)
        }
    }) { AndroidView({ ModelView(it, s).also { v -> at[0] = v } }, Modifier.fillMaxSize()) { it.show(built, built >= s.size[2] - 0.01f, working, dark, still) } }
}
/** The model fills from the plate up; what is still to come is a pale ghost. */
@Composable
private fun BuildUp(art: Picture, done: Float, moving: Boolean) {
    val v by animateFloatAsState(done, tween(800), label = "built"); val x by if (moving) rememberInfiniteTransition(label = "head").animateFloat(0.1f, 0.9f, infiniteRepeatable(tween(2400, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "head") else remember { mutableStateOf(0.5f) }
    Box(Modifier.padding(horizontal = 24.dp, vertical = 16.dp).aspectRatio(art.width / art.height.toFloat())) {
        Image(art, null, Modifier.fillMaxSize(), colorFilter = ColorFilter.tint(Color.White.copy(alpha = 0.28f)))
        Image(art, null, Modifier.fillMaxSize().drawWithContent { clipRect(top = size.height * (1 - v)) { this@drawWithContent.drawContent() } })
        if (v < 1) Canvas(Modifier.fillMaxSize()) { val y = size.height * (1 - v); drawRoundRect(Color.White, Offset(-20.dp.toPx(), y - 1.5f.dp.toPx()), Size(size.width + 40.dp.toPx(), 3.dp.toPx()), CornerRadius(2.dp.toPx())); drawCircle(hex(0xFFE08A, 0.5f), 13.dp.toPx(), Offset(size.width * x, y)); drawCircle(Color.White, 7.dp.toPx(), Offset(size.width * x, y)) }
    }
}

@Composable
private fun PrinterCamera() {
    val home = LocalHome.current; val camera = home.layout.printerCamera ?: return; val on = home.entities[camera.entity]?.attributes?.get("has_frame").bool == true
    Box(Modifier.fillMaxWidth().aspectRatio(if (on) 16 / 9f else 3.4f).clip(cardShape).background(down(0x46506E, 0x16203F)), Alignment.Center) {
        if (on) CameraStills(camera.entity, 1000, null, Modifier.fillMaxSize()) else Row(horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) { Sym("video.slash", 22, Color.White); T("No picture right now", 15, 600, Color.White) }
        CameraTag("Printer Cam", modifier = Modifier.align(Alignment.BottomStart).padding(12.dp))
    }
}
@Composable
private fun Spools() = Card(gap = 12.dp) {
    val r = LocalHome.current.printer; val p = pal; T("Filament", 17, 700)
    if (r.trays.isEmpty()) T(if (r.isOffline) "The spools show when the printer is on." else "The printer hasn’t reported its spools.", 15, color = p.muted)
    Row { for (t in r.trays.take(4)) Column(Modifier.weight(1f).semantics(true) {}, Arrangement.spacedBy(3.dp), Alignment.CenterHorizontally) {
        Canvas(Modifier.size(66.dp)) { val c = this.size.width / 2; val o = Offset(c, c); val k = 29.dp.toPx(); val light = hex(t.colour).luminance() > 0.25f
            if (t.empty) drawCircle(p.muted.copy(alpha = 0.5f), k, o, style = Stroke(1.5f.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())))) else {
                drawCircle(hex(t.colour), k, o); drawCircle(p.muted.copy(alpha = 0.35f), k, o, style = Stroke(1.dp.toPx())); for (i in 1..3) drawCircle(if (light) Color.Black.copy(alpha = 0.08f) else Color.White.copy(alpha = 0.16f), k - i * 5.dp.toPx(), o, style = Stroke(1.dp.toPx())); drawCircle(if (p.dark) hex(0x1D2C56) else Color.White, 9.5f.dp.toPx(), o) }
            if (t.active) drawCircle(p.accent, c - 1.5f.dp.toPx(), o, style = Stroke(3.dp.toPx())) }
        T(if (t.empty) "Empty" else t.type, 15, 600, lines = 1, shrink = 0.8f); T(if (t.empty) " " else if (t.active) "In use" else colourName(t.colour), 13, 500, if (t.active) p.accent else p.muted, lines = 1) } }
}
/** A plain word for a spool's colour. */
fun colourName(c: Long): String {
    val v = floatArrayOf((c shr 16 and 255) / 255f, (c shr 8 and 255) / 255f, (c and 255) / 255f); val b = v.max(); val d = b - v.min(); val s = if (b > 0) d / b else 0f
    val h = 60 * (if (d == 0f) 0f else if (b == v[0]) ((v[1] - v[2]) / d).mod(6f) else if (b == v[1]) (v[2] - v[0]) / d + 2 else (v[0] - v[1]) / d + 4)
    if (b < 0.2f || b < 0.3f && s < 0.4f) return "Black"; if (s < 0.12f) return if (b > 0.9f) "White" else "Grey"
    return if (h < 14 || h >= 345) if (s < 0.5f && b > 0.7f) "Pink" else "Red" else if (h < 42) if (b < 0.65f) "Brown" else "Orange" else if (h < 70) "Yellow" else if (h < 165) "Green" else if (h < 195) "Teal" else if (h < 255) "Blue" else if (h < 290) "Purple" else "Pink"
}
@Composable
private fun Heat() = Card(gap = 8.dp) { val r = LocalHome.current.printer; T("Heat", 17, 700); Row { Ring("Nozzle", r.nozzle, r.nozzleTarget, 300.0, Modifier.weight(1f)); Ring("Bed", r.bed, r.bedTarget, 110.0, Modifier.weight(1f)) } }
@Composable
private fun Ring(n: String, v: Double, target: Double, top: Double, modifier: Modifier) = Column(modifier.semantics(true) {}, Arrangement.spacedBy(4.dp), Alignment.CenterHorizontally) {
    val p = pal; val a by animateFloatAsState((v / top).toFloat().coerceIn(0.01f, 1f), label = "heat")
    Box(Modifier.size(96.dp), Alignment.Center) { Canvas(Modifier.fillMaxSize().padding(5.dp)) { val s = Stroke(10.dp.toPx(), cap = StrokeCap.Round); drawArc(p.track, 135f, 270f, false, style = s); drawArc(p.barNow, 135f, 270 * a, false, style = s) }; T("${v.whole()}°", 22, 700, digits = true) }
    T(if (target > 0 && abs(target - v) > 3) "$n to ${target.whole()}°" else n, 14, 600, p.muted, lines = 1)
}
@Composable
private fun LightButton(modifier: Modifier, onColour: Boolean) {
    val home = LocalHome.current; val on = home.chamberLight; val c = if (on) hex(0x6A3200) else if (onColour) Color.White else pal.ink
    Row(modifier.tap("Printer light", on, enabled = home.printerBusy == null) { home.print(if (on) "turn_off" else "turn_on", label = "Changing light…", entity = "switch.printer_chamber_light") }.background(if (on) hex(0xFFDFA0) else if (onColour) Color.White.copy(alpha = 0.2f) else pal.track, RoundedCornerShape(16.dp)).height(52.dp), Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) { Sym(if (on) "lightbulb.fill" else "lightbulb", 21, c); T("Light", 15, 700, c) }
}
@Composable
private fun Controls() = Card(gap = 12.dp) {
    val home = LocalHome.current; val r = home.printer; val p = pal; var sure by remember { mutableStateOf(false) }; LaunchedEffect(sure) { if (sure) { delay(4000); sure = false } }; val free = home.printerBusy == null
    T("Speed", 17, 700); Segments(listOf("1" to "Quiet", "2" to "Normal", "3" to "Sport", "4" to "Max"), "${r.speed}") { if (free) home.print("set_speed", "Changing speed…", params = arrayOf("speed_level" to it.toInt())) }
    @Composable fun Key(t: String, fill: Color, ink: Color, m: Modifier, act: () -> Unit) = Box(m.tap(if (t == "Sure?") "Stop the print, are you sure?" else t, enabled = free, act = act).background(fill, RoundedCornerShape(16.dp)).height(52.dp), Alignment.Center) { T(t, 15, 700, ink) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { LightButton(Modifier.weight(1f), false); Key(if (r.isPaused) "Resume" else "Pause", p.track, p.ink, Modifier.weight(1f)) { home.print(if (r.isPaused) "resume" else "pause", label = if (r.isPaused) "Resuming…" else "Pausing…") }
        Key(if (sure) "Sure?" else "Stop", if (sure) hex(0xC2321F) else p.track, if (sure) Color.White else p.ink, Modifier.weight(1f)) { if (sure) { sure = false; home.print("stop", label = "Stopping…") } else sure = true } }
}

@Composable
private fun PrintPicture(x: PastPrint, modifier: Modifier) = Box(modifier.background(pal.track, RoundedCornerShape(18.dp)), Alignment.Center) { val a = LocalHome.current.printArt[x.id]; if (a != null) Image(a, null, Modifier.fillMaxSize().padding(10.dp)) else Sym("cube.transparent", 30, pal.muted) }
@Composable
private fun Recent(open: () -> Unit) = Card(gap = 12.dp) {
    CardTitle("Recent prints", open)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { val l = LocalHome.current.prints.take(3); for (x in l) Column(Modifier.weight(1f), Arrangement.spacedBy(5.dp)) { PrintPicture(x, Modifier.fillMaxWidth().aspectRatio(0.9f)); T(x.title, 14, 600, lines = 2); T(x.day(true), 13, color = pal.muted, lines = 1) }; repeat(3 - l.size) { Spacer(Modifier.weight(1f)) } }
}
/** Everything the printer remembers, with pictures. */
@Composable
private fun RecentPrints() {
    val home = LocalHome.current; val p = pal
    SheetBody("Recent prints") { for (row in home.prints.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { for (x in row) Column(Modifier.weight(1f).padding(bottom = 8.dp).semantics(true) {}, Arrangement.spacedBy(2.dp)) { PrintPicture(x, Modifier.fillMaxWidth().height(140.dp)); T(x.title, 15, 700, lines = 1, modifier = Modifier.padding(top = 6.dp)); val now = home.printer.isPrinting && x.id == home.printNow; T("${if (now) "Printing now" else x.day()}, plate ${x.plate}", 14, 500, if (now) p.accent else p.muted, lines = 1); if (x.facts.isNotEmpty()) T(x.facts, 14, color = p.muted, lines = 1) }; if (row.size == 1) Spacer(Modifier.weight(1f)) } }
}
